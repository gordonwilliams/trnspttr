// Train-type icons shared by the Live tracker and sightings map.
// Metro suburban (blue), V/Line VLocity (purple/orange), heritage steam
// (green), freight loco with container wagons.
export function trainIconSvg(mode: string, size = 44): string {
  const vline = /v\/?line|trainlink|regional/i.test(mode);
  const sydney = /sydney trains/i.test(mode);
  const sydMetro = /sydney metro/i.test(mode);
  const qld = /queensland/i.test(mode);
  const adelaide = /adelaide/i.test(mode);
  const canberra = /canberra/i.test(mode);
  const perth = /transperth/i.test(mode);
  const freight = /freight/i.test(mode);
  if (freight) {
    return `<svg width="${size}" height="${Math.round(size * 0.55)}" viewBox="0 0 72 40" aria-hidden="true">
      <rect x="2" y="14" width="18" height="10" rx="1" fill="#b3541e"/>
      <rect x="22" y="14" width="18" height="10" rx="1" fill="#2e6f8e"/>
      <rect x="2" y="24" width="38" height="3" fill="#33424f"/>
      <path d="M42 27 L42 16 L50 16 L50 10 L58 10 L64 18 L68 20 Q70 21 70 24 L70 27 Z" fill="#1f4d2e"/>
      <rect x="52" y="12" width="5" height="5" fill="#d9f2ff"/>
      <rect x="42" y="22" width="28" height="3" fill="#ffc72c"/>
      <circle cx="8" cy="30" r="3.4" fill="#12212f"/><circle cx="16" cy="30" r="3.4" fill="#12212f"/>
      <circle cx="28" cy="30" r="3.4" fill="#12212f"/><circle cx="36" cy="30" r="3.4" fill="#12212f"/>
      <circle cx="48" cy="30" r="3.8" fill="#12212f"/><circle cx="63" cy="30" r="3.8" fill="#12212f"/>
      <rect x="0" y="34" width="72" height="2" rx="1" fill="#5b7186"/>
    </svg>`;
  }
  const heritage = !vline && !sydney && !sydMetro && !qld && !adelaide && !canberra && !perth && !/metro/i.test(mode);
  const body = heritage ? '#1d7a3a' : vline ? '#5b2d8e' : sydney ? '#f6891f' : sydMetro ? '#009b77' : qld ? '#d22630' : adelaide ? '#e31837' : canberra ? '#00a651' : perth ? '#0072bc' : '#0072bc';
  const stripe = heritage ? '#c0392b' : vline ? '#f26522' : sydney || sydMetro || qld || adelaide || canberra || perth ? '#ffffff' : '#ffc72c';
  const nose = heritage ? '#14532d' : vline ? '#f26522' : sydney ? '#8a4b08' : sydMetro ? '#00664d' : qld ? '#7a1218' : adelaide ? '#7a0d1d' : canberra ? '#005c2e' : perth ? '#0b2a4a' : '#0b2a4a';
  return `<svg width="${size}" height="${Math.round(size * 0.62)}" viewBox="0 0 64 40" aria-hidden="true">
    <path d="M4 26 L4 12 Q4 8 9 8 L42 8 Q52 8 58 18 L60 22 Q61 26 56 26 Z" fill="${body}"/>
    <path d="M46 10 Q53 12 57 19 L44 19 Z" fill="${nose}"/>
    <rect x="8" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="17" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="26" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="35" y="12" width="6" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="4" y="21" width="56" height="3" fill="${stripe}"/>
    <circle cx="14" cy="30" r="4" fill="#12212f"/><circle cx="14" cy="30" r="1.6" fill="#9fb3c8"/>
    <circle cx="48" cy="30" r="4" fill="#12212f"/><circle cx="48" cy="30" r="1.6" fill="#9fb3c8"/>
    <rect x="2" y="34" width="60" height="2" rx="1" fill="#5b7186"/>
  </svg>`;
}

/** Work out which icon a sighting should get from its category and text. */
export function sightingIconMode(s: {
  category?: string; title?: string; loco?: string; description?: string;
}): string {
  if (s.category === 'freight') return 'Freight';
  if (s.category === 'heritage') return 'Heritage';
  const text = `${s.title ?? ''} ${s.loco ?? ''} ${s.description ?? ''}`.toLowerCase();
  if (/\b(freight|container|intermodal|grain|coal|steel train|nr class|g class|bl class|82 class|92 class|tt class|qrn|aurizon|pacific national|sct|qube)\b/.test(text)) return 'Freight';
  if (/\b(steam|heritage|puffing billy|r class|k class|a2|d3|vintage)\b/.test(text)) return 'Heritage';
  if (/\b(sydney trains|waratah|tangara|millennium|k set|c set|t set|m set|a set|b set|t1|t2|t3|t4|t5|t6|t7|t8|t9)\b/.test(text)) return 'Sydney Trains';
  if (/\b(sydney metro|metro northwest|metro city)\b/.test(text)) return 'Sydney Metro';
  if (/\b(v\/?line|vlocity|sprinter|n class|p class|a class|b class|t class|xpt|endeavour|hunter|trainlink|intercity|oscar|v set|d set|mariyung)\b/.test(text)) return 'Regional';
  return 'Metro';
}
