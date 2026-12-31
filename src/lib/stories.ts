import L from 'leaflet';

export interface TrainStory {
  id: string;
  title: string;
  place: string;
  lat: number;
  lng: number;
  year?: number;
  category: string;
  story: string;
  image: string | null;
  imageCredit: string | null;
  sourceUrl: string;
  sourceName: string;
}

export interface StoriesData {
  updated: string;
  stories: TrainStory[];
}

let cache: Promise<StoriesData> | null = null;

/** Fetch the curated train-stories list once per session. */
export function loadStories(): Promise<StoriesData> {
  if (!cache) {
    cache = fetch(`/stories.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}

function storyIcon(): L.DivIcon {
  return L.divIcon({
    className: 'trn-pin-wrap',
    html: '<div class="story-marker" aria-hidden="true">📖</div>',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
  });
}

/**
 * Add a 📖 marker for every curated train story to a Leaflet map.
 * Returns the layer group so the caller can toggle it on/off.
 */
export function addStoryMarkers(
  map: L.Map,
  onOpen: (story: TrainStory) => void,
): L.LayerGroup {
  const group = L.layerGroup();
  loadStories()
    .then((data) => {
      for (const story of data.stories) {
        if (typeof story.lat !== 'number' || typeof story.lng !== 'number') continue;
        L.marker([story.lat, story.lng], {
          icon: storyIcon(),
          title: `${story.title} — tap for the story`,
          zIndexOffset: 400,
        })
          .addTo(group)
          .bindTooltip(`📖 ${story.title}`, { direction: 'top', offset: [0, -18] })
          .on('click', () => onOpen(story));
      }
    })
    .catch(() => {
      // No markers if the list cannot load; the map works as before.
    });
  group.addTo(map);
  return group;
}
