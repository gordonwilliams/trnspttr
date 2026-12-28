import { useEffect, useRef, useState } from 'react';

interface Props {
  src: string;
  alt: string;
  caption?: string;
  onClose: () => void;
}

interface View { scale: number; x: number; y: number }

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;

/**
 * Fullscreen photo viewer: pinch to zoom (1x–5x), drag to pan when zoomed,
 * double-tap to toggle zoom, swipe down / tap backdrop / ✕ / Esc to close.
 * Hand-rolled pointer events — works on Android Chrome and iOS Safari.
 * Page pinch-zoom is disabled app-wide, so this is the photo zoom path.
 */
export default function PhotoViewer({ src, alt, caption, onClose }: Props) {
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const [dragY, setDragY] = useState(0); // swipe-down-to-close offset at 1x
  const imgRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startView: View;
    startMid: { x: number; y: number };
    startDist: number;
    moved: boolean;
    downAt: number;
    downPos: { x: number; y: number };
    downOnImage: boolean;
  } | null>(null);
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);
  const tapTimer = useRef<number | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Lock background scroll + Esc to close while open.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
    };
  }, [onClose]);

  function clamp(v: View): View {
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale));
    const img = imgRef.current;
    if (!img || scale <= 1) return { scale, x: 0, y: 0 };
    const maxX = ((scale - 1) * img.clientWidth) / 2;
    const maxY = ((scale - 1) * img.clientHeight) / 2;
    return {
      scale,
      x: Math.min(maxX, Math.max(-maxX, v.x)),
      y: Math.min(maxY, Math.max(-maxY, v.y)),
    };
  }

  /** Zoom to newScale keeping the image point under (px, py) — viewport coords — fixed. */
  function zoomAt(from: View, newScale: number, px: number, py: number): View {
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, newScale));
    const ratio = scale / from.scale;
    return clamp({
      scale,
      x: px - cx - ratio * (px - cx - from.x),
      y: py - cy - ratio * (py - cy - from.y),
    });
  }

  function midAndDist() {
    const pts = [...pointers.current.values()];
    if (pts.length === 1) return { mid: pts[0], dist: 0 };
    const [a, b] = pts;
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }

  function onPointerDown(e: React.PointerEvent) {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setAnimate(false);
    const { mid, dist } = midAndDist();
    gesture.current = {
      startView: viewRef.current,
      startMid: mid,
      startDist: dist,
      moved: pointers.current.size > 1,
      downAt: Date.now(),
      downPos: { x: e.clientX, y: e.clientY },
      downOnImage: e.target === imgRef.current,
    };
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const { mid, dist } = midAndDist();
    if (Math.hypot(e.clientX - g.downPos.x, e.clientY - g.downPos.y) > 8) g.moved = true;
    if (!g.moved) return;

    if (pointers.current.size >= 2 && g.startDist > 0) {
      // Pinch: scale about the moving midpoint, pan with it.
      const zoomed = zoomAt(g.startView, g.startView.scale * (dist / g.startDist), g.startMid.x, g.startMid.y);
      setView(clamp({
        ...zoomed,
        x: zoomed.x + (mid.x - g.startMid.x),
        y: zoomed.y + (mid.y - g.startMid.y),
      }));
      setDragY(0);
    } else if (g.startView.scale > 1) {
      // Pan when zoomed.
      setView(clamp({
        ...g.startView,
        x: g.startView.x + (mid.x - g.startMid.x),
        y: g.startView.y + (mid.y - g.startMid.y),
      }));
    } else {
      // At 1x: follow a downward swipe for swipe-to-close.
      setDragY(Math.max(0, mid.y - g.startMid.y));
    }
  }

  function onPointerUp(e: React.PointerEvent) {
    const wasPinching = pointers.current.size >= 2;
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) {
      // One finger lifted mid-pinch: rebase so the remaining finger pans smoothly.
      const { mid, dist } = midAndDist();
      if (g) {
        g.startView = viewRef.current;
        g.startMid = mid;
        g.startDist = dist;
        g.moved = true;
      }
      return;
    }
    gesture.current = null;
    if (!g || wasPinching) { setDragY(0); return; }

    if (g.moved) {
      // Swipe down at 1x closes; otherwise settle back.
      if (viewRef.current.scale <= 1 && dragY > 90) { onClose(); return; }
      setAnimate(true);
      setDragY(0);
      if (viewRef.current.scale < 1.05 && viewRef.current.scale !== 1) {
        setView({ scale: 1, x: 0, y: 0 });
      }
      return;
    }

    // A tap. Double-tap toggles zoom; single tap on backdrop closes.
    const now = Date.now();
    const last = lastTap.current;
    if (last && now - last.at < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 48) {
      lastTap.current = null;
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      setAnimate(true);
      setView(viewRef.current.scale > 1
        ? { scale: 1, x: 0, y: 0 }
        : zoomAt(viewRef.current, DOUBLE_TAP_SCALE, e.clientX, e.clientY));
      return;
    }
    lastTap.current = { at: now, x: e.clientX, y: e.clientY };
    if (!g.downOnImage) {
      // Wait briefly so a double-tap on the backdrop zooms instead of closing.
      tapTimer.current = window.setTimeout(() => onClose(), 320);
    }
  }

  function onWheel(e: React.WheelEvent) {
    setAnimate(false);
    setView(zoomAt(viewRef.current, viewRef.current.scale * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY));
  }

  const fade = dragY > 0 ? Math.max(0.35, 1 - dragY / 320) : 1;

  return (
    <div
      className="photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      style={{ background: `rgba(2, 8, 16, ${0.96 * fade})` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        style={{
          transform: `translate(${view.x}px, ${view.y + dragY}px) scale(${view.scale})`,
          transition: animate ? 'transform 0.25s ease' : 'none',
          opacity: fade,
        }}
      />
      <button
        type="button"
        className="photo-viewer-close"
        aria-label="Close photo"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onClose}
      >
        ✕
      </button>
      {caption && <div className="photo-viewer-caption">{caption}</div>}
      <div className="photo-viewer-hint">Pinch or double-tap to zoom</div>
    </div>
  );
}
