import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Sighting } from '../lib/types';
import { sightingIconMode, trainIconSvg } from '../lib/trainIcon';
import { addRailcamMarkers, loadRailcams, railcamCountry } from '../lib/railcams';
import { addStoryMarkers, type TrainStory } from '../lib/stories';

interface Props {
  sightings: Sighting[];
  onSelect?: (sighting: Sighting) => void;
  /** When set, the map is a pin picker: tapping places/moves the pin. */
  picker?: {
    lat: number | null;
    lng: number | null;
    onPick: (lat: number, lng: number) => void;
  };
  className?: string;
  /** Show 📹 railcam markers (Map tab); tap jumps to that cam playing. */
  onWatchRailcam?: (channelId: string) => void;
  /**
   * Map tab only: true once the sightings fetch has finished (even if it
   * returned none), so the opening auto-fit knows it has every pin.
   */
  sightingsLoaded?: boolean;
  /** Return-from-sighting: centre on this pin instead of auto-fitting. */
  focusPoint?: { lat: number; lng: number } | null;
  /** Show 📖 curated train-story markers (Map tab toggle). */
  showStories?: boolean;
  /** Map tab toggles; default true. */
  showSightings?: boolean;
  showRailcamPins?: boolean;
  onOpenStory?: (story: TrainStory) => void;
}

const SYDNEY: [number, number] = [-33.8688, 151.2093];

function pinIcon(approx: boolean, sighting?: Sighting): L.DivIcon {
  const mode = sighting ? sightingIconMode(sighting) : 'Metro';
  return L.divIcon({
    className: 'trn-pin-wrap',
    html: `<div class="map-train-icon${approx ? ' map-train-icon--approx' : ''}" aria-hidden="true">${trainIconSvg(mode, 46)}</div>`,
    iconSize: [54, 40],
    iconAnchor: [27, 34],
  });
}

export default function MapView({ sightings, onSelect, picker, className, onWatchRailcam, sightingsLoaded, focusPoint, showStories, onOpenStory, showSightings = true, showRailcamPins = true }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const pickerMarkerRef = useRef<L.Marker | null>(null);
  const storyGroupRef = useRef<L.LayerGroup | null>(null);
  const onOpenStoryRef = useRef(onOpenStory);
  useEffect(() => { onOpenStoryRef.current = onOpenStory; }, [onOpenStory]);
  // Keep latest callbacks without re-creating the map.
  const onSelectRef = useRef(onSelect);
  const onPickRef = useRef(picker?.onPick);
  const onWatchRailcamRef = useRef(onWatchRailcam);
  useEffect(() => { onWatchRailcamRef.current = onWatchRailcam; }, [onWatchRailcam]);
  const showRailcams = Boolean(onWatchRailcam) && !picker;
  const railcamGroupRef = useRef<L.LayerGroup | null>(null);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { onPickRef.current = picker?.onPick; }, [picker?.onPick]);
  const isPicker = Boolean(picker);

  // Opening auto-fit (Map tab, Gordon's direction 2026-12-28): when the
  // Sightings Map opens, zoom out to show every sighting pin AND every
  // Australian 📹 railcam marker (world cams are on the map too, but
  // excluded from the fit so it stays an Australia view — Gordon's
  // direction). MapView remounts each time the tab is entered, so
  // fitting once per mount = fitting on open; after that the member's
  // pan/zoom is never fought (no refit on realtime sighting updates).
  const fittedRef = useRef(false);
  // null = railcams.json not resolved yet; [] = loaded/failed, no points.
  const railcamPointsRef = useRef<[number, number][] | null>(null);
  const sightingsRef = useRef(sightings);
  useEffect(() => { sightingsRef.current = sightings; }, [sightings]);
  const sightingsLoadedRef = useRef(sightingsLoaded);
  useEffect(() => { sightingsLoadedRef.current = sightingsLoaded; }, [sightingsLoaded]);

  const maybeFitAll = () => {
    const map = mapRef.current;
    if (!map || !showRailcams || fittedRef.current) return;
    if (focusPoint) {
      fittedRef.current = true;
      map.invalidateSize();
      map.setView([focusPoint.lat, focusPoint.lng], 14, { animate: false });
      return;
    }
    if (railcamPointsRef.current === null) return; // cams not loaded yet
    if (!sightingsLoadedRef.current) return; // sightings fetch not finished
    const points: [number, number][] = [];
    for (const s of sightingsRef.current) {
      if (Number.isFinite(s.latitude) && Number.isFinite(s.longitude)) {
        points.push([s.latitude, s.longitude]);
      }
    }
    points.push(...railcamPointsRef.current);
    fittedRef.current = true;
    if (points.length === 0) return; // keep the default view
    map.invalidateSize();
    if (points.length === 1) {
      map.setView(points[0], 12, { animate: false });
      return;
    }
    map.fitBounds(L.latLngBounds(points), {
      // Extra bottom padding keeps the southernmost pins clear of the
      // tab bar; maxZoom stops a tight cluster zooming in absurdly.
      paddingTopLeft: [36, 36],
      paddingBottomRight: [36, 56],
      maxZoom: 13,
      animate: false,
    });
  };
  const maybeFitAllRef = useRef(maybeFitAll);
  maybeFitAllRef.current = maybeFitAll;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current).setView(focusPoint ? [focusPoint.lat, focusPoint.lng] : SYDNEY, focusPoint ? 14 : 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    if (showRailcams) {
      railcamGroupRef.current = addRailcamMarkers(map, (id) => onWatchRailcamRef.current?.(id));
      if (!showRailcamPins) railcamGroupRef.current.remove();
      loadRailcams()
        .then((data) => {
          railcamPointsRef.current = data.cams
            .filter((c) => railcamCountry(c) === 'Australia'
              && typeof c.lat === 'number' && typeof c.lng === 'number')
            .map((c) => [c.lat as number, c.lng as number]);
        })
        .catch(() => {
          railcamPointsRef.current = []; // fit sightings only
        })
        .finally(() => maybeFitAllRef.current());
    }
    mapRef.current = map;
    if (isPicker) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        onPickRef.current?.(e.latlng.lat, e.latlng.lng);
      });
    }
    // Leaflet needs a size recalculation once the tab becomes visible.
    const t = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
      pickerMarkerRef.current = null;
      storyGroupRef.current = null;
      railcamGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sighting pins
  useEffect(() => {
    const group = markersRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    for (const s of showSightings ? sightings : []) {
      const marker = L.marker([s.latitude, s.longitude], {
        icon: pinIcon(s.is_approximate, s),
        title: s.title,
      });
      marker.on('click', () => onSelectRef.current?.(s));
      marker.addTo(group);
      bounds.push([s.latitude, s.longitude]);
    }
    if (showRailcams) {
      // Map tab: opening auto-fit over sightings + railcams, once only.
      maybeFitAllRef.current();
    } else if (!isPicker && bounds.length > 0) {
      // Sighting-detail mini map: frame the single sighting, as before.
      map.fitBounds(L.latLngBounds(bounds).pad(0.15), { maxZoom: 13 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sightings, isPicker, sightingsLoaded, showSightings]);

  // 📹 Railcam markers, toggled from the Map tab.
  useEffect(() => {
    const map = mapRef.current;
    const group = railcamGroupRef.current;
    if (!map || !group) return;
    if (showRailcamPins) group.addTo(map);
    else group.remove();
  }, [showRailcamPins]);

  // 📖 Train-story markers, toggled from the Map tab.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || picker) return;
    if (showStories && !storyGroupRef.current) {
      storyGroupRef.current = addStoryMarkers(map, (story) => onOpenStoryRef.current?.(story));
    } else if (!showStories && storyGroupRef.current) {
      storyGroupRef.current.remove();
      storyGroupRef.current = null;
    }
  }, [showStories, picker]);

  // Picker pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !picker) return;
    if (picker.lat == null || picker.lng == null) {
      pickerMarkerRef.current?.remove();
      pickerMarkerRef.current = null;
      return;
    }
    if (!pickerMarkerRef.current) {
      pickerMarkerRef.current = L.marker([picker.lat, picker.lng], {
        icon: pinIcon(false),
        draggable: true,
      }).addTo(map);
      pickerMarkerRef.current.on('dragend', () => {
        const pos = pickerMarkerRef.current?.getLatLng();
        if (pos) onPickRef.current?.(pos.lat, pos.lng);
      });
    } else {
      pickerMarkerRef.current.setLatLng([picker.lat, picker.lng]);
    }
    // If the pin was moved from elsewhere (e.g. typing a location name),
    // bring it into view.
    if (!map.getBounds().contains([picker.lat, picker.lng])) {
      map.flyTo([picker.lat, picker.lng], Math.max(map.getZoom(), 13));
    }
  }, [picker]);

  return <div ref={containerRef} className={className ?? 'map'} role="application" aria-label="Map of train sightings" />;
}
