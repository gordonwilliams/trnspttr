import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import { compressImage } from '../lib/image';
import {
  compressVideo,
  MAX_INPUT_BYTES,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_SECONDS,
} from '../lib/video';
import { readPhotoExif, readVideoCreationTime } from '../lib/exif';
import type { Profile, Sighting } from '../lib/types';
import MapView from './MapView';

interface Props {
  me: Profile;
  /** When set, the form edits this sighting instead of creating one. */
  editing?: Sighting | null;
  onDone: (sightingId: string) => void;
  onCancel?: () => void;
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function SightingForm({ me, editing, onDone, onCancel }: Props) {
  const [title, setTitle] = useState(editing?.title ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [loco, setLoco] = useState(editing?.loco ?? '');
  const [category, setCategory] = useState(editing?.category ?? 'passenger');
  const [locationName, setLocationName] = useState(editing?.location_name ?? '');
  const [spottedAt, setSpottedAt] = useState(
    toLocalInput(editing?.spotted_at ?? new Date().toISOString()),
  );
  const [lat, setLat] = useState<number | null>(editing?.latitude ?? null);
  const [lng, setLng] = useState<number | null>(editing?.longitude ?? null);
  const [approximate, setApproximate] = useState(editing?.is_approximate ?? false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [videoStatus, setVideoStatus] = useState<string | null>(null);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const lastGeocodedRef = useRef(editing?.location_name ?? '');
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  const previewUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // Typing a location name moves the map pin there (OpenStreetMap search).
  useEffect(() => {
    const query = locationName.trim();
    if (query.length < 3 || query === lastGeocodedRef.current) return;
    const timer = window.setTimeout(async () => {
      lastGeocodedRef.current = query;
      setGeoStatus('Finding that place on the map…');
      try {
        const url =
          'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1' +
          '&countrycodes=au&accept-language=en-AU&q=' +
          encodeURIComponent(query);
        const res = await fetch(url);
        if (!res.ok) throw new Error('geocode failed');
        const results = (await res.json()) as { lat: string; lon: string; display_name: string }[];
        if (lastGeocodedRef.current !== query) return;
        if (results.length === 0) {
          setGeoStatus('Could not find that place — tap the map to place the pin instead.');
          return;
        }
        setLat(Number(results[0].lat));
        setLng(Number(results[0].lon));
        setGeoStatus(`Pin moved to ${results[0].display_name.split(',').slice(0, 3).join(',')}. Drag it or tap the map to fine-tune.`);
      } catch {
        if (lastGeocodedRef.current === query) {
          setGeoStatus('Could not look up that place — tap the map to place the pin instead.');
        }
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [locationName]);

  function useMyLocation() {
    if (!navigator.geolocation) {
      setError('This browser does not support location. Tap the map to place your pin instead.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLat(pos.coords.latitude); setLng(pos.coords.longitude); },
      () => setError('Could not get your location. Tap the map to place your pin instead.'),
      { timeout: 10000 },
    );
  }

  function chooseFile(file: File | null) {
    setPreviewFailed(false);
    setError(null);
    setVideoStatus(null);
    setVideoProgress(null);
    setPhoto(file);
    setThumbUrl(null);
    if (file && (file.type.startsWith('image/') || !file.type)) {
      // Build a small preview thumbnail (camera photos can be huge).
      void (async () => {
        try {
          const bitmap = await createImageBitmap(file);
          const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          setThumbUrl(canvas.toDataURL('image/jpeg', 0.8));
        } catch { /* fall back to object URL preview */ }
      })();
    }
    if (file && file.type.startsWith('image/')) {
      // Gallery photo: EXIF gives both the camera location (pin) and the
      // taken time (spotted date/time) — an old photo posts with its real
      // time, not form-open time. In-app camera snaps have no EXIF, so the
      // snap stamp set in snapPhoto() is untouched. Replacing the photo
      // while editing updates both, like a camera retake.
      void readPhotoExif(file).then(({ gps, takenAt }) => {
        if (takenAt) setSpottedAt(toLocalInput(takenAt.toISOString()));
        if (gps) {
          setLat(gps.lat);
          setLng(gps.lng);
          setGeoStatus(
            takenAt
              ? '📍 Pin dropped on the camera location from your photo, and date/time set to when it was taken. Drag the pin or tap the map to fine-tune, or tick approximate below.'
              : '📍 Pin dropped on the camera location from your photo. Drag it or tap the map to fine-tune, or tick approximate below.',
          );
        } else if (takenAt) {
          setGeoStatus('🕐 Date/time set to when the photo was taken. Tap the map to place the pin.');
        }
      });
    }
    if (file && file.type.startsWith('video/')) {
      void readVideoCreationTime(file).then((createdAt) => {
        if (createdAt) {
          setSpottedAt(toLocalInput(createdAt.toISOString()));
          setGeoStatus('🕐 Date/time set to when the video was recorded. Tap the map to place the pin.');
        }
      });
    }
  }

  // Phone-camera fallback (getUserMedia unavailable): a just-taken photo
  // stamps the sighting time too; an old file picked instead does not.
  function chooseCameraFile(file: File | null) {
    if (file && Date.now() - file.lastModified < 5 * 60 * 1000) {
      setSpottedAt(toLocalInput(new Date(file.lastModified).toISOString()));
    }
    chooseFile(file);
  }

  async function openCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 50);
    } catch {
      // Fall back to the phone camera app.
      cameraInputRef.current?.click();
    }
  }
  function closeCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOpen(false);
  }
  function snapPhoto() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    // Stamp the sighting time at the snap moment, like the GPS pin —
    // the form may have been open lineside for a while.
    const snappedAt = new Date();
    setSpottedAt(toLocalInput(snappedAt.toISOString()));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      chooseFile(new File([blob], `trnspttr-${snappedAt.getTime()}.jpg`, { type: 'image/jpeg' }));
      // Pin on current GPS (camera location).
      navigator.geolocation?.getCurrentPosition(
        (pos) => {
          setLat(pos.coords.latitude);
          setLng(pos.coords.longitude);
          setGeoStatus('📍 Pin dropped on your camera location. Drag it or tap the map to fine-tune, or tick approximate below.');
        },
        () => undefined,
        { timeout: 10000 },
      );
      closeCamera();
    }, 'image/jpeg', 0.92);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (lat == null || lng == null) {
      setError('Tap the map to place a pin where you spotted the train.');
      return;
    }
    if (!editing && !photo) {
      setError('Please choose a train photo or short video.');
      return;
    }
    setBusy(true);
    setError(null);
    const supabase = db();
    // Approximate pins are rounded to ~1 km before they ever leave the phone.
    const finalLat = approximate ? Math.round(lat * 100) / 100 : Math.round(lat * 1e6) / 1e6;
    const finalLng = approximate ? Math.round(lng * 100) / 100 : Math.round(lng * 1e6) / 1e6;
    let uploadedPath: string | null = null;
    try {
      let photoPath = editing?.photo_path ?? '';
      let mediaType: 'photo' | 'video' = editing?.media_type ?? 'photo';
      if (photo) {
        if (photo.type.startsWith('video/')) {
          if (photo.size > MAX_INPUT_BYTES) {
            throw new Error(
              'That video is over 150 MB. Please choose a shorter clip (up to 60 seconds).',
            );
          }
          const duration = await videoDuration(photo);
          if (Number.isFinite(duration) && duration > MAX_VIDEO_SECONDS) {
            throw new Error('Videos must be 60 seconds or shorter.');
          }
          let uploadBlob: Blob = photo;
          let contentType = photo.type;
          let ext =
            photo.type === 'video/webm' ? 'webm'
            : photo.type === 'video/quicktime' ? 'mov'
            : 'mp4';
          if (photo.size > MAX_UPLOAD_BYTES) {
            // Re-encode on the phone so no single clip lands over 25 MB.
            // This plays the clip through in real time, so say so.
            setVideoProgress(0);
            setVideoStatus(
              'Compressing your video on your phone to at most 25 MB — ' +
                'this takes about as long as the clip. Keep the app open… 0%',
            );
            uploadBlob = await compressVideo(photo, (p) => {
              const pct = Math.round(p * 100);
              setVideoProgress(p);
              setVideoStatus(
                'Compressing your video on your phone to at most 25 MB — ' +
                  `this takes about as long as the clip. Keep the app open… ${pct}%`,
              );
            });
            if (uploadBlob.size > MAX_UPLOAD_BYTES) {
              throw new Error(
                'That video is still over 25 MB after compression. ' +
                  'Please trim it shorter and try again.',
              );
            }
            contentType = uploadBlob.type || 'video/mp4';
            ext = contentType.includes('webm') ? 'webm' : 'mp4';
            setVideoProgress(null);
            setVideoStatus(
              `Compressed to ${formatFileSize(uploadBlob.size)} — uploading…`,
            );
          }
          photoPath = `${me.id}/${crypto.randomUUID()}.${ext}`;
          const { error: upErr } = await supabase.storage
            .from('sighting-photos')
            .upload(photoPath, uploadBlob, { contentType, upsert: false });
          if (upErr) throw upErr;
          mediaType = 'video';
        } else {
          const blob = await compressImage(photo);
          photoPath = `${me.id}/${crypto.randomUUID()}.jpg`;
          const { error: upErr } = await supabase.storage
            .from('sighting-photos')
            .upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
          if (upErr) throw upErr;
          mediaType = 'photo';
        }
        uploadedPath = photoPath;
      }
      const row = {
        title: title.trim(),
        description: description.trim(),
        loco: loco.trim(),
        location_name: locationName.trim(),
        latitude: finalLat,
        longitude: finalLng,
        is_approximate: approximate,
        spotted_at: new Date(spottedAt).toISOString(),
        photo_path: photoPath,
        media_type: mediaType,
        category,
      };
      if (editing) {
        const { error: err } = await supabase.from('sightings').update(row).eq('id', editing.id);
        if (err) throw err;
        if (uploadedPath && editing.photo_path !== uploadedPath) {
          await supabase.storage.from('sighting-photos').remove([editing.photo_path]);
        }
        onDone(editing.id);
      } else {
        const { data, error: err } = await supabase
          .from('sightings')
          .insert({ ...row, user_id: me.id })
          .select('id')
          .single();
        if (err) throw err;
        const newId = (data as { id: string }).id;
        // Fire-and-forget: email members who opted in to notifications.
        void (async () => {
          const { data: sess } = await supabase.auth.getSession();
          const token = sess.session?.access_token;
          if (!token) return;
          await fetch('/api/notify-sighting', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({ sightingId: newId }),
          }).catch(() => undefined);
        })();
        onDone(newId);
      }
    } catch (err) {
      if (uploadedPath) {
        await supabase.storage.from('sighting-photos').remove([uploadedPath]).catch(() => undefined);
      }
      setError(err instanceof Error ? err.message : (err as { message?: string })?.message ?? 'Could not save that sighting. Please try again.');
    } finally {
      setBusy(false);
      setVideoStatus(null);
      setVideoProgress(null);
    }
  }

  return (
    <section className="card" aria-label={editing ? 'Edit sighting' : 'Upload a sighting'}>
      <h2>{editing ? '✏️ Edit sighting' : '📸 Upload a sighting'}</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <form onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="sighting-photo">
            Train photo or short video{editing ? ' (leave blank to keep the current media)' : ''}
          </label>
          <span className="hint">Photos are compressed and GPS/EXIF stripped. Videos up to 60 seconds; large clips are compressed on your phone to at most 25 MB before upload (input up to 150 MB).</span>
          <input
            id="sighting-photo"
            type="file"
            accept="image/*,video/mp4,video/webm,video/quicktime"
            onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            className="camera-button"
            aria-label="Take a photo with your camera"
            onClick={() => void openCamera()}
          >
            <span aria-hidden="true">📷</span> Take photo
          </button>
          <input
            ref={cameraInputRef}
            id="sighting-camera"
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => chooseCameraFile(e.target.files?.[0] ?? null)}
          />
        </div>
        {photo && (
          <p className="muted small" role="status">
            Selected: {photo.name} ({formatFileSize(photo.size)})
            {previewFailed
              ? ' — this browser cannot preview that format. If posting fails, choose a JPG or PNG copy of the photo.'
              : ' — add a title and map pin, then tap Post sighting to upload it.'}
          </p>
        )}
        {previewUrl && !previewFailed && photo?.type.startsWith('video/') && (
          <video className="photo-preview" src={previewUrl} controls playsInline />
        )}
        {(thumbUrl || previewUrl) && !previewFailed && !photo?.type.startsWith('video/') && (
          <img
            className="photo-preview"
            src={thumbUrl ?? previewUrl ?? undefined}
            alt="Your train photo preview"
            onError={() => setPreviewFailed(true)}
          />
        )}
        {!previewUrl && editing?.photoUrl && editing.media_type === 'video' && (
          <video className="photo-preview" src={editing.photoUrl} controls playsInline />
        )}
        {!previewUrl && editing?.photoUrl && editing.media_type !== 'video' && (
          <img className="photo-preview" src={editing.photoUrl} alt="Current sighting photo" />
        )}
        <label className="field">
          Title
          <input type="text" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. NR class on the down freight" />
        </label>
        <label className="field">
          Description
          <textarea maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What did you see? Consist, direction, anything unusual…" />
        </label>
        <label className="field">
          Loco class / number
          <input type="text" maxLength={80} value={loco} onChange={(e) => setLoco(e.target.value)} placeholder="e.g. NR52, VLocity, XPT" />
        </label>
        <label className="field">
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            <option value="passenger">🚆 Passenger</option>
            <option value="freight">Freight train</option>
            <option value="heritage">🚂 Heritage / steam</option>
            <option value="other">Other</option>
          </select>
          {category === 'freight' && (
            <span className="hint">Members with Freight alerts on will be notified straight away.</span>
          )}
        </label>
        <label className="field">
          Location name
          <input type="text" maxLength={120} value={locationName} onChange={(e) => setLocationName(e.target.value)} placeholder="e.g. Waverley station" />
          <span className="hint">Typing a place name moves the map pin there automatically.</span>
          {geoStatus && <span className="hint" role="status">{geoStatus}</span>}
        </label>
        <label className="field">
          Date &amp; time spotted
          <input type="datetime-local" required value={spottedAt} onChange={(e) => setSpottedAt(e.target.value)} />
        </label>

        <div className="field" style={{ fontWeight: 600 }}>
          Map pin
          <span className="hint" style={{ display: 'block', fontWeight: 400, color: 'var(--muted)', fontSize: '0.82rem' }}>
            Tap the map (or drag the pin) to place it. Spot from public places only — never trespass for a photo.
          </span>
        </div>
        <MapView
          sightings={[]}
          className="map map-picker"
          picker={{ lat, lng, onPick: (a, b) => { setLat(a); setLng(b); } }}
        />
        <div className="row" style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-small" onClick={useMyLocation}>📍 Use my location</button>
          <span className="muted small">
            {lat != null && lng != null
              ? `Pin: ${lat.toFixed(approximate ? 2 : 5)}, ${lng.toFixed(approximate ? 2 : 5)}${approximate ? ' (approximate)' : ''}`
              : 'No pin placed yet.'}
          </span>
        </div>
        <div className="toggle-row" role="group" aria-label="Pin precision">
          <button type="button" className="btn" aria-pressed={!approximate} onClick={() => setApproximate(false)}>
            Precise pin
          </button>
          <button type="button" className="btn" aria-pressed={approximate} onClick={() => setApproximate(true)}>
            Approximate pin (~1 km)
          </button>
        </div>

        {videoStatus && (
          <div role="status">
            <p className="muted small">{videoStatus}</p>
            {videoProgress !== null && (
              <progress
                className="video-progress"
                max={1}
                value={videoProgress}
                aria-label="Video compression progress"
              />
            )}
          </div>
        )}
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Post sighting'}
          </button>
          {onCancel && (
            <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          )}
        </div>
      </form>
      {cameraOpen && (
        <div className="camera-modal" role="dialog" aria-label="Camera">
          <video ref={videoRef} playsInline muted className="camera-video" />
          <div className="camera-controls">
            <button type="button" className="btn btn-ghost" onClick={closeCamera}>Cancel</button>
            <button type="button" className="camera-snap" onClick={snapPhoto} aria-label="Take photo">📸</button>
            <span style={{ width: 76 }} />
          </div>
        </div>
      )}
    </section>
  );
}

function formatFileSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(video.duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That video could not be read. Try an MP4 clip.'));
    };
    video.src = url;
  });
}
