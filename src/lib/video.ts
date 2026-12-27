/**
 * On-phone video guardrail.
 *
 * Members can pick a clip up to 150 MB / 60 seconds. Anything over the
 * 25 MB upload cap is re-encoded in the browser (canvas + MediaRecorder,
 * max 1280px on the long side, bitrate budgeted to land under 25 MB with
 * headroom) before it is uploaded, so one big phone video cannot eat the
 * free-tier storage allowance. Clips already at or under 25 MB are
 * uploaded untouched.
 *
 * Compression plays the clip through in real time (that is how
 * captureStream works), so a 60-second clip takes about a minute and the
 * member needs to keep the app open. Audio is preserved by routing the
 * element through WebAudio into the recording stream (which also keeps
 * playback silent); if that is unavailable we fall back to the element's
 * own captureStream audio tracks, and failing that record video-only
 * rather than refusing the upload.
 */

export const MAX_VIDEO_SECONDS = 60;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_INPUT_BYTES = 150 * 1024 * 1024;
export const MAX_VIDEO_DIMENSION = 1280;

/**
 * Bitrate budget target: aim for 22 MB so encoder overshoot still lands
 * under the 25 MB upload cap (which is also hard-checked afterwards).
 */
export const TARGET_COMPRESSED_BYTES = 22 * 1024 * 1024;
const AUDIO_BITS_PER_SECOND = 96_000;
const MIN_VIDEO_BITS_PER_SECOND = 250_000;
const MAX_VIDEO_BITS_PER_SECOND = 8_000_000;

export interface VideoCompressionPlan {
  needsCompression: boolean;
  targetWidth: number;
  targetHeight: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  estimatedBytes: number;
  /** Non-null when the clip must be rejected outright. */
  rejectionReason: string | null;
}

function evenAtLeast2(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2);
}

/**
 * Pure planning step (no DOM): decide whether a clip passes as-is, must be
 * compressed (and to what size/bitrate), or must be rejected.
 */
export function planVideoCompression(input: {
  size: number;
  duration: number;
  width: number;
  height: number;
}): VideoCompressionPlan {
  const { size, duration, width, height } = input;
  const rejected = (reason: string): VideoCompressionPlan => ({
    needsCompression: false,
    targetWidth: Math.max(0, Math.round(width) || 0),
    targetHeight: Math.max(0, Math.round(height) || 0),
    videoBitsPerSecond: 0,
    audioBitsPerSecond: 0,
    estimatedBytes: size,
    rejectionReason: reason,
  });

  if (!Number.isFinite(size) || size <= 0) {
    return rejected('That video could not be read. Try an MP4 clip.');
  }
  if (size > MAX_INPUT_BYTES) {
    return rejected(
      'That video is over 150 MB. Please choose a shorter clip (up to 60 seconds).',
    );
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    return rejected('That video could not be read. Try an MP4 clip.');
  }
  if (duration > MAX_VIDEO_SECONDS) {
    return rejected('Videos must be 60 seconds or shorter.');
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return rejected('That video could not be read. Try an MP4 clip.');
  }

  const needsCompression = size > MAX_UPLOAD_BYTES;
  if (!needsCompression) {
    return {
      needsCompression: false,
      targetWidth: Math.round(width),
      targetHeight: Math.round(height),
      videoBitsPerSecond: 0,
      audioBitsPerSecond: 0,
      estimatedBytes: size,
      rejectionReason: null,
    };
  }

  const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(width, height));
  const targetWidth = evenAtLeast2(width * scale);
  const targetHeight = evenAtLeast2(height * scale);

  // Budget the whole clip (video + audio) into the 22 MB target.
  const budgetBitsPerSecond = (TARGET_COMPRESSED_BYTES * 8) / duration;
  const audioBitsPerSecond = Math.min(
    AUDIO_BITS_PER_SECOND,
    Math.max(32_000, Math.floor(budgetBitsPerSecond * 0.1)),
  );
  const videoBitsPerSecond = Math.round(
    Math.min(
      MAX_VIDEO_BITS_PER_SECOND,
      Math.max(MIN_VIDEO_BITS_PER_SECOND, budgetBitsPerSecond - audioBitsPerSecond),
    ),
  );
  const estimatedBytes = Math.round(
    ((videoBitsPerSecond + audioBitsPerSecond) * duration) / 8,
  );

  return {
    needsCompression: true,
    targetWidth,
    targetHeight,
    videoBitsPerSecond,
    audioBitsPerSecond,
    estimatedBytes,
    rejectionReason: null,
  };
}

const MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.640028,mp4a.40.2"',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

function pickMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
}

/** Load metadata; some WebM files report Infinity until seeked. */
function probeVideo(video: HTMLVideoElement, url: string): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('That video could not be read. Try an MP4 clip.'));
    }, 20_000);
    const cleanup = () => {
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.ondurationchange = null;
      video.onerror = null;
    };
    const done = () => {
      cleanup();
      resolve({
        duration: video.duration,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    };
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        done();
      } else {
        // WebM quirk: seek far ahead to force a real duration.
        video.ondurationchange = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            video.currentTime = 0;
            done();
          }
        };
        try {
          video.currentTime = Number.MAX_SAFE_INTEGER;
        } catch {
          done();
        }
      }
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('That video could not be read. Try an MP4 clip.'));
    };
    video.src = url;
  });
}

/**
 * Compress a video file to at most MAX_UPLOAD_BYTES. Returns the original
 * file unchanged when it is already small enough. `onProgress` receives
 * 0..1. Throws a member-readable Error when the clip must be rejected or
 * this browser cannot compress video.
 */
export async function compressVideo(
  file: File,
  onProgress?: (progress: number) => void,
  options?: { signal?: AbortSignal },
): Promise<Blob> {
  const unsupported = new Error(
    'This browser cannot compress video. Please trim the clip to under 25 MB, ' +
      'or try again in Chrome.',
  );
  if (typeof MediaRecorder === 'undefined' || typeof document === 'undefined') {
    throw unsupported;
  }
  const mimeType = pickMimeType();
  if (!mimeType) throw unsupported;

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';

  let audioContext: AudioContext | null = null;
  const extraTracks: MediaStreamTrack[] = [];
  let drawTimer: number | null = null;
  let progressTimer: number | null = null;
  let wakeLock: { release: () => Promise<void> } | null = null;

  const cleanup = () => {
    if (drawTimer !== null) window.clearInterval(drawTimer);
    if (progressTimer !== null) window.clearInterval(progressTimer);
    drawTimer = null;
    progressTimer = null;
    try {
      video.pause();
    } catch {
      /* ignore */
    }
    video.removeAttribute('src');
    video.load();
    extraTracks.forEach((t) => t.stop());
    if (wakeLock) void wakeLock.release().catch(() => undefined);
    wakeLock = null;
    if (audioContext) void audioContext.close().catch(() => undefined);
    URL.revokeObjectURL(url);
  };

  try {
    const meta = await probeVideo(video, url);
    const plan = planVideoCompression({
      size: file.size,
      duration: meta.duration,
      width: meta.width,
      height: meta.height,
    });
    if (plan.rejectionReason) throw new Error(plan.rejectionReason);
    if (!plan.needsCompression) {
      onProgress?.(1);
      return file;
    }
    if (options?.signal?.aborted) throw new Error('Video compression was cancelled.');

    // Compression runs in real time; keep the screen awake for it where
    // the browser allows (best-effort -- released in cleanup).
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      wakeLock = null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = plan.targetWidth;
    canvas.height = plan.targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') throw unsupported;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const stream = canvas.captureStream(30);
    stream.getTracks().forEach((t) => extraTracks.push(t));

    // Preserve audio, silently: element -> WebAudio -> recording stream
    // (never connected to the speakers).
    let haveAudio = false;
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtor) {
        audioContext = new AudioCtor();
        const source = audioContext.createMediaElementSource(video);
        const destination = audioContext.createMediaStreamDestination();
        source.connect(destination);
        destination.stream.getAudioTracks().forEach((t) => {
          stream.addTrack(t);
          extraTracks.push(t);
          haveAudio = true;
        });
        await audioContext.resume().catch(() => undefined);
      }
    } catch {
      haveAudio = false;
    }
    if (!haveAudio) {
      // Fallback: the element's own captured audio tracks. This can be
      // audible while compressing, but keeps the sound on the clip.
      try {
        const capture = (
          video as unknown as { captureStream?: () => MediaStream }
        ).captureStream;
        if (capture) {
          capture
            .call(video)
            .getAudioTracks()
            .forEach((t) => {
              stream.addTrack(t);
              extraTracks.push(t);
              haveAudio = true;
            });
        }
      } catch {
        /* video-only rather than refusing the upload */
      }
    }

    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: plan.videoBitsPerSecond,
      audioBitsPerSecond: plan.audioBitsPerSecond,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const recorded = new Promise<Blob>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (!settled) {
          settled = true;
          fn();
        }
      };
      const stopRecorder = () => {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          /* onstop/error below settles */
        }
      };

      let timeout = 0;
      let hiddenTimer: number | null = null;
      function disarm() {
        window.clearTimeout(timeout);
        if (hiddenTimer !== null) window.clearTimeout(hiddenTimer);
        hiddenTimer = null;
        options?.signal?.removeEventListener('abort', onAbort);
        document.removeEventListener('visibilitychange', onVisibility);
      }
      function onAbort() {
        disarm();
        stopRecorder();
        finish(() => reject(new Error('Video compression was cancelled.')));
      }
      // Background tabs throttle timers/decoding and can wedge the
      // recording. A brief switch away is fine; hidden for 15s aborts
      // with a clear message instead of producing a broken clip.
      function onVisibility() {
        if (document.hidden) {
          hiddenTimer = window.setTimeout(() => {
            disarm();
            stopRecorder();
            finish(() =>
              reject(
                new Error(
                  'Video compression stopped because the app was in the ' +
                    'background. Keep TRNSPTTR open on screen while it ' +
                    'compresses, then try again.',
                ),
              ),
            );
          }, 15_000);
        } else if (hiddenTimer !== null) {
          window.clearTimeout(hiddenTimer);
          hiddenTimer = null;
        }
      }

      // Safety net: never spin forever if playback stalls (decoder
      // wedged, ...). Real time plus generous slack.
      timeout = window.setTimeout(
        () => {
          disarm();
          stopRecorder();
          finish(() =>
            reject(
              new Error(
                'Video compression timed out. Keep the app open while it ' +
                  'compresses, or trim the clip shorter and try again.',
              ),
            ),
          );
        },
        meta.duration * 1000 + 30_000,
      );
      options?.signal?.addEventListener('abort', onAbort, { once: true });
      document.addEventListener('visibilitychange', onVisibility);

      recorder.onstop = () => {
        disarm();
        const type = mimeType.split(';')[0];
        const blob = new Blob(chunks, { type });
        if (blob.size === 0) {
          finish(() =>
            reject(
              new Error(
                'Video compression produced an empty file. Please trim the ' +
                  'clip shorter and try again.',
              ),
            ),
          );
        } else {
          finish(() => resolve(blob));
        }
      };
      recorder.onerror = () => {
        disarm();
        finish(() =>
          reject(
            new Error(
              'Video compression failed in this browser. Please trim the ' +
                'clip to under 25 MB, or try again in Chrome.',
            ),
          ),
        );
      };

      video.onended = () => {
        onProgress?.(1);
        stopRecorder();
      };
      video.onerror = () => {
        disarm();
        stopRecorder();
        finish(() =>
          reject(new Error('That video could not be read. Try an MP4 clip.')),
        );
      };
    });

    // Draw frames + report progress on timers (rAF stops in background
    // tabs; an interval at least keeps some frames flowing).
    drawTimer = window.setInterval(() => {
      if (!video.paused && !video.ended) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
    }, 33);
    let lastReported = -1;
    progressTimer = window.setInterval(() => {
      const p = Math.min(1, Math.max(0, video.currentTime / meta.duration));
      if (Math.abs(p - lastReported) >= 0.01) {
        lastReported = p;
        onProgress?.(p);
      }
    }, 200);
    onProgress?.(0);

    video.currentTime = 0;
    recorder.start(250);
    try {
      await video.play();
    } catch {
      // Autoplay policy: muted playback is always allowed. Audio routed
      // through WebAudio may go silent on some browsers, but the clip
      // still compresses instead of failing outright.
      video.muted = true;
      try {
        await video.play();
      } catch {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          /* ignore */
        }
        throw new Error(
          'This browser would not play that video for compression. Please ' +
            'trim the clip to under 25 MB, or try again in Chrome.',
        );
      }
    }

    const blob = await recorded;
    // Hard post-check: the 22 MB bitrate target should land under the
    // cap, but never hand back an over-cap clip if the encoder overshot.
    if (blob.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        'That video is still over 25 MB after compression. ' +
          'Please trim it shorter and try again.',
      );
    }
    onProgress?.(1);
    return blob;
  } finally {
    cleanup();
  }
}
