import L from 'leaflet';

export interface Railcam {
  /** Unique cam id (several cams can share one YouTube channel). */
  id?: string;
  name: string;
  location: string;
  state: string;
  /** Country for the Railcams tree menu; absent = Australia (original cams). */
  country?: string;
  lines: string;
  streamer: string;
  channelId: string;
  channelUrl: string;
  videoId: string;
  audio: boolean;
  notes: string;
  /** Marker position: station or camera viewpoint (see coordNote). */
  lat?: number;
  lng?: number;
  coordNote?: string;
  /** UK station CRS code for the Next train board. */
  crs?: string;
}

export interface RailcamsData {
  updated: string;
  cams: Railcam[];
}

let cache: Promise<RailcamsData> | null = null;

/** Fetch the railcam list once per session (shared by tab + map markers). */
export function loadRailcams(): Promise<RailcamsData> {
  if (!cache) {
    cache = fetch(`/railcams.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}

function railcamIcon(): L.DivIcon {
  return L.divIcon({
    className: 'trn-pin-wrap',
    html: '<div class="railcam-marker" aria-hidden="true">📹</div>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
  });
}

/**
 * Add a 📹 marker for every railcam with coordinates to a Leaflet map.
 * Returns the layer group (caller owns removal with the map). Markers are
 * purely decorative/navigation: they never join train or sighting lists.
 */
export function railcamCountry(cam: Railcam): string {
  return cam.country ?? 'Australia';
}

/** Unique key for selection/focus: id if present, else channelId. */
export function railcamKey(cam: Railcam): string {
  return cam.id ?? cam.channelId;
}

export function addRailcamMarkers(
  map: L.Map,
  onWatch: (camKey: string) => void,
  opts?: { countries?: string[] },
): L.LayerGroup {
  const group = L.layerGroup().addTo(map);
  loadRailcams()
    .then((data) => {
      for (const cam of data.cams) {
        if (opts?.countries && !opts.countries.includes(railcamCountry(cam))) continue;
        if (typeof cam.lat !== 'number' || typeof cam.lng !== 'number') continue;
        // Tap jumps straight to this cam playing in the Railcams tab
        // (Gordon's direction) — no popup/second tap. Tooltip names it.
        L.marker([cam.lat, cam.lng], {
          icon: railcamIcon(),
          title: `${cam.name} railcam — tap to watch live`,
          zIndexOffset: 500,
        })
          .addTo(group)
          .bindTooltip(`📹 ${cam.name} — tap to watch`, {
            direction: 'top',
            offset: [0, -18],
          })
          .on('click', () => onWatch(railcamKey(cam)));
      }
    })
    .catch(() => {
      // No markers if the list cannot load; maps work as before.
    });
  return group;
}
