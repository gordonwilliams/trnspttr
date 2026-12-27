// Cloudflare Pages Function: GET /api/storage-usage
// Aggregate-only storage usage for the daily storage check: exact total
// bytes against the 1 GB free-tier allowance, split into
// photos/videos/other. No member data, file names or paths are ever
// returned or logged.
//
// Primary path: the public.storage_usage_service() RPC (migration
// 20261228000000_storage_usage.sql), executable by service_role only.
// Only if that function does not exist yet (404 / PGRST202 -- migration
// not applied) does this fall back to listing the sighting-photos bucket
// via the Storage API and summing object metadata. Auth/permission
// failures (401/403/42501) never fall back: they surface as 502, so a
// broken key or grant cannot be masked by the list path.
//
// Secrets (Cloudflare environment variables, never in the repo):
//   SUPABASE_SERVICE_ROLE_KEY
//
// Caching: the payload is a single aggregate, but computing it costs a
// database/storage scan, so it is cached for an hour under a fixed Cache
// API key (query string ignored, so ?fresh=1-style cache busting does not
// work) plus s-maxage=3600 for the CDN. Browsers revalidate (max-age=0).
// A once-a-day check is unaffected; worst case it reads an hour-old
// aggregate.

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';
const BUCKET = 'sighting-photos';
const LIMIT_BYTES = 1073741824; // 1 GB free-tier allowance
const PAGE_SIZE = 1000;
const MAX_PREFIXES = 10000;
const MAX_DEPTH = 10;
const MAX_OBJECTS = 200000;
const CACHE_SECONDS = 3600;

function asNumber(value) {
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n : 0;
}

/** Parse a storage metadata size; flag missing/non-numeric as unknown. */
function parseSize(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return { size: value, unknown: false };
  }
  if (typeof value === 'string' && /^[0-9]+(\.[0-9]+)?$/.test(value)) {
    return { size: Number(value), unknown: false };
  }
  return { size: 0, unknown: true };
}

function summarise(raw, source) {
  const usedBytes = asNumber(raw.usedBytes);
  const videoCount = asNumber(raw.videoCount);
  const videoBytes = asNumber(raw.videoBytes);
  return {
    usedBytes,
    limitBytes: LIMIT_BYTES,
    remainingBytes: Math.max(0, LIMIT_BYTES - usedBytes),
    percent: Math.round((usedBytes / LIMIT_BYTES) * 10000) / 100,
    objectCount: asNumber(raw.objectCount),
    unknownSizeCount: asNumber(raw.unknownSizeCount),
    photoBytes: asNumber(raw.photoBytes),
    videoBytes,
    otherBytes: asNumber(raw.otherBytes),
    photoCount: asNumber(raw.photoCount),
    videoCount,
    otherCount: asNumber(raw.otherCount),
    avgVideoBytes:
      raw.avgVideoBytes != null
        ? asNumber(raw.avgVideoBytes)
        : videoCount > 0
          ? Math.round(videoBytes / videoCount)
          : 0,
    maxVideoBytes: asNumber(raw.maxVideoBytes),
    checkedAt: new Date().toISOString(),
    source,
  };
}

/**
 * Returns the usage summary, or null ONLY when the RPC function does not
 * exist yet (the one case where the Storage-list fallback is allowed).
 * Any other failure throws.
 */
async function viaRpc(svc) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/storage_usage_service`, {
    method: 'POST',
    headers: { ...svc, 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    if (res.status === 404 || err?.code === 'PGRST202') return null;
    throw new Error('storage rpc failed');
  }
  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object' || data.usedBytes == null) {
    throw new Error('storage rpc failed');
  }
  return summarise(data, 'rpc');
}

async function listPrefix(svc, prefix, depth, totals, queue) {
  let offset = 0;
  for (;;) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: { ...svc, 'content-type': 'application/json' },
      body: JSON.stringify({
        prefix,
        limit: PAGE_SIZE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      }),
    });
    if (!res.ok) throw new Error('storage list failed');
    const entries = await res.json().catch(() => null);
    if (!Array.isArray(entries)) throw new Error('storage list failed');

    for (const entry of entries) {
      if (!entry || typeof entry.name !== 'string') continue;
      // Supabase's empty-folder marker is not a real object.
      if (entry.name === '.emptyFolderPlaceholder') continue;
      if (entry.id == null) {
        // Folder: recurse into it, within the depth/prefix caps.
        // Names/paths stay internal -- never returned or logged.
        if (
          depth < MAX_DEPTH &&
          queue.length + totals.prefixesSeen < MAX_PREFIXES
        ) {
          queue.push({
            prefix: prefix ? `${prefix}${entry.name}/` : `${entry.name}/`,
            depth: depth + 1,
          });
        }
        continue;
      }
      if (totals.objectCount >= MAX_OBJECTS) return;
      const metadata = entry.metadata || {};
      const { size, unknown } = parseSize(metadata.size);
      const mimetype = typeof metadata.mimetype === 'string' ? metadata.mimetype : '';
      totals.usedBytes += size;
      totals.objectCount += 1;
      if (unknown) totals.unknownSizeCount += 1;
      if (mimetype.startsWith('image/')) {
        totals.photoBytes += size;
        totals.photoCount += 1;
      } else if (mimetype.startsWith('video/')) {
        totals.videoBytes += size;
        totals.videoCount += 1;
        if (size > totals.maxVideoBytes) totals.maxVideoBytes = size;
      } else {
        totals.otherBytes += size;
        totals.otherCount += 1;
      }
    }

    if (entries.length < PAGE_SIZE) return;
    offset += PAGE_SIZE;
  }
}

async function viaStorageList(svc) {
  const totals = {
    usedBytes: 0,
    objectCount: 0,
    unknownSizeCount: 0,
    photoBytes: 0,
    videoBytes: 0,
    otherBytes: 0,
    photoCount: 0,
    videoCount: 0,
    otherCount: 0,
    maxVideoBytes: 0,
    prefixesSeen: 0,
  };
  const queue = [{ prefix: '', depth: 0 }];
  while (queue.length > 0) {
    const { prefix, depth } = queue.shift();
    totals.prefixesSeen += 1;
    await listPrefix(svc, prefix, depth, totals, queue);
    if (totals.objectCount >= MAX_OBJECTS) break;
  }
  return summarise(totals, 'storage-list');
}

export async function onRequestGet(context) {
  const jsonText = (text, status = 200, cacheable = false) =>
    new Response(text, {
      status,
      headers: {
        'content-type': 'application/json',
        'cache-control': cacheable
          ? `public, max-age=0, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS}`
          : 'no-store',
      },
    });
  const json = (body, status = 200, cacheable = false) =>
    jsonText(JSON.stringify(body), status, cacheable);

  // Fixed cache key: same for every query string, so the aggregate can
  // be computed at most once an hour per colo no matter what is asked.
  const cache =
    typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const cacheKey = new Request(
    new URL('/api/storage-usage', context.request.url).toString(),
  );
  if (cache) {
    const hit = await cache.match(cacheKey).catch(() => null);
    if (hit) {
      const text = await hit.text().catch(() => null);
      if (text) return jsonText(text, 200, true);
    }
  }

  const serviceKey = context.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return json({ error: 'Storage usage is not configured yet.' }, 503);
  }
  // Both headers, as in the notify functions: PostgREST takes the role
  // from Authorization, and the gateway translates a matching sb_secret_
  // key there into the service_role role.
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };

  try {
    const usage = (await viaRpc(svc)) || (await viaStorageList(svc));
    const text = JSON.stringify(usage);
    if (cache) {
      // Store a copy whose max-age the Cache API will honour for the
      // hour; clients still get max-age=0 + s-maxage on the response.
      const stored = new Response(text, {
        headers: {
          'content-type': 'application/json',
          'cache-control': `public, max-age=${CACHE_SECONDS}`,
        },
      });
      const put = cache.put(cacheKey, stored).catch(() => undefined);
      if (typeof context.waitUntil === 'function') context.waitUntil(put);
      else await put;
    }
    return jsonText(text, 200, true);
  } catch {
    return json({ error: 'Storage usage unavailable.' }, 502);
  }
}
