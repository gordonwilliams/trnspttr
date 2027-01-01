// Official (or closest published) line colours for each network, keyed by
// the mode + route names the Live feed produces. Melbourne colours are the
// network-map groups (Metro Tunnel pattern: Sunbury with Cranbourne/
// Pakenham cyan, Werribee/Williamstown with Sandringham pink); Sydney uses
// the Transport for NSW colour chart hex values; Brisbane colours follow
// the through-city pairings; Perth uses the METRONET line colours.

const VIC_METRO: Record<string, string> = {
  Alamein: '#152c6b', Belgrave: '#152c6b', 'Glen Waverley': '#152c6b', Lilydale: '#152c6b',
  Hurstbridge: '#ce0e2d', Mernda: '#ce0e2d',
  Craigieburn: '#ffc72c', Upfield: '#ffc72c', 'Flemington Racecourse': '#f2a900',
  Frankston: '#028430', 'Stony Point': '#028430',
  Sandringham: '#f178af', Werribee: '#f178af', Williamstown: '#f178af',
  Cranbourne: '#279fd5', Pakenham: '#279fd5', Sunbury: '#279fd5',
  'City Circle': '#8a7d6b',
};

const NSW: Record<string, string> = {
  'T1 North Shore & Western': '#f99d1c',
  'T2 Inner West & Leppington': '#0098cd',
  'T3 Bankstown': '#f37021',
  'T4 Eastern Suburbs & Illawarra': '#005aa3',
  'T5 Cumberland': '#c4258f',
  'T6 Lidcombe & Bankstown': '#7c3e21',
  'T7 Olympic Park': '#6f818e',
  'T8 Airport & South': '#00954c',
  'T9 Northern': '#d11f2f',
  'Blue Mountains Line': '#f99d1c',
  'Central Coast & Newcastle Line': '#d11f2f',
  'South Coast Line': '#005aa3',
  'Southern Highlands Line': '#00954c',
  'Hunter Line': '#833134',
  'Metro North West & Bankstown': '#168388',
};

const SA: Record<string, string> = {
  Seaford: '#fe5000', Flinders: '#fe5000',
  Gawler: '#c23b33', 'Gawler Central': '#c23b33',
  Belair: '#509e2f',
  'Outer Harbor': '#007dc3', Grange: '#007dc3', 'Port Dock': '#007dc3',
  'Glenelg tram': '#db0032', 'Botanic tram': '#ffa300',
};

const WA: Record<string, string> = {
  'Yanchep Line': '#949300', 'Mandurah Line': '#cb6015', 'Fremantle Line': '#002f6c',
  'Midland Line': '#910048', 'Armadale Line': '#f2a900', 'Airport Line': '#008c95', 'Thornlie-Cockburn Line': '#ab72c2',
  'Ellenbrook Line': '#d32737',
};

// NZ colours from the AT / Metlink GTFS route_color values.
const NZ: Record<string, string> = {
  'Eastern–Western': '#97c93d', 'Onehunga–Western': '#00aeef',
  'Southern–City': '#d52923', 'Te Huia': '#111111',
  'Kāpiti Line': '#d4d110', 'Melling Line': '#ffab2f', 'Wairarapa Line': '#feca0a',
  'Hutt Valley Line': '#ffab2f', 'Johnsonville Line': '#42c3dc',
};

// Brisbane route names are end-pairings like "Airport / Gold Coast" or
// "Ferny Grove / Beenleigh"; match on either end.
function qldColour(route: string): string | null {
  const ends = route.split('/').map((s) => s.trim());
  const has = (...names: string[]) => ends.some((e) => names.includes(e));
  if (has('Airport', 'Gold Coast', 'Varsity Lakes')) return '#ffc425';
  if (has('Ferny Grove', 'Beenleigh')) return '#d53e45';
  if (has('Caboolture', 'Nambour', 'Gympie North', 'Ipswich', 'Rosewood')) return '#27855a';
  if (has('Redcliffe Peninsula', 'Springfield')) return '#6cc6e9';
  if (has('Shorncliffe', 'Cleveland')) return '#4778b2';
  if (has('Doomben')) return '#9b60a6';
  return null;
}


// UK operator brand colours (approx. published) + TfL Underground lines.
const UK: Record<string, string> = {
  'Avanti West Coast': '#004354', 'c2c': '#b7007c', 'Caledonian Sleeper': '#1d2d50',
  'Chiltern Railways': '#00bfff', 'CrossCountry': '#660f33', 'East Midlands Railway': '#713563',
  'Elizabeth line': '#6950a1', 'Eurostar': '#00005f', 'Gatwick Express': '#eb1e2d',
  'Grand Central': '#1d1d1b', 'Great Northern': '#0099d8', 'Great Western Railway': '#0a493e',
  'Greater Anglia': '#d70428', 'Heathrow Express': '#532e63', 'Hull Trains': '#aa0061',
  'Island Line': '#1e90ff', 'LNER': '#ce0e2d', 'London Northwestern Railway': '#00bf6f',
  'London Overground': '#ee7c0e', 'Lumo': '#2b388f', 'Merseyrail': '#f7c600',
  'Northern': '#262262', 'ScotRail': '#1e3888', 'South Western Railway': '#24398e',
  'Southeastern': '#00afe8', 'Southern': '#8cc63e', 'Thameslink': '#ff5aa4',
  'TransPennine Express': '#09a4d8', 'Transport for Wales': '#ff0000',
  'West Midlands Railway': '#ff8300', 'UK train': '#c8102e',
};
const TUBE: Record<string, string> = {
  Bakerloo: '#b36305', Central: '#e32017', Circle: '#ffd300',
  District: '#00782a', 'Hammersmith & City': '#f3a9bb', Jubilee: '#a0a5a9',
  Metropolitan: '#9b0056', Northern: '#000000', Piccadilly: '#003688',
  Victoria: '#0098d8', 'Waterloo & City': '#95cdba',
};

/** Line colour for a Live train / filter-tree line, or null if unknown. */
export function lineColour(mode: string, route: string | null): string | null {
  if (!route) return null;
  if (/heritage/i.test(route)) return '#1d7a3a';
  switch (mode) {
    case 'Metro':
      return VIC_METRO[route] ?? null;
    case 'V/Line':
      return '#8f1a95';
    case 'Sydney Trains':
    case 'NSW TrainLink':
    case 'Sydney Metro':
      return NSW[route] ?? (mode === 'Sydney Metro' ? '#168388' : null);
    case 'Queensland Rail':
      return qldColour(route);
    case 'Adelaide Metro':
      return SA[route] ?? null;
    case 'Auckland Transport':
    case 'Metlink':
      return NZ[route] ?? null;
    case 'Transperth':
    case 'Transperth (estimated)':
      return WA[route] ?? null;
    case 'Canberra Light Rail':
      return '#e31837';
    default:
      return mode === 'London Underground' ? (TUBE[route] ?? '#c8102e') : (UK[route] ?? UK[mode] ?? null);
  }
}

/** Readable text colour on top of a line colour. */
export function lineTextColour(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#12212f' : '#ffffff';
}
