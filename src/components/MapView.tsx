import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Sighting } from '../lib/types';
import { sightingIconMode, trainIconSvg } from '../lib/trainIcon';
import { addRailcamMarkers } from '../lib/railcams';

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

export default function MapView({ sightings, onSelect, picker, className, onWatchRailcam }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const pickerMarkerRef = useRef<L.Marker | null>(null);
  // Keep latest callbacks without re-creating the map.
  const onSelectRef = useRef(onSelect);
  const onPickRef = useRef(picker?.onPick);
  const onWatchRailcamRef = useRef(onWatchRailcam);
  useEffect(() => { onWatchRailcamRef.current = onWatchRailcam; }, [onWatchRailcam]);
  const showRailcams = Boolean(onWatchRailcam) && !picker;
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { onPickRef.current = picker?.onPick; }, [picker?.onPick]);
  const isPicker = Boolean(picker);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current).setView(SYDNEY, 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    if (showRailcams) {
      addRailcamMarkers(map, (id) => onWatchRailcamRef.current?.(id));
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
    for (const s of sightings) {
      const marker = L.marker([s.latitude, s.longitude], {
        icon: pinIcon(s.is_approximate, s),
        title: s.title,
      });
      marker.on('click', () => onSelectRef.current?.(s));
      marker.addTo(group);
      bounds.push([s.latitude, s.longitude]);
    }
    if (!isPicker && bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds).pad(0.15), { maxZoom: 13 });
    }
  }, [sightings, isPicker]);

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
