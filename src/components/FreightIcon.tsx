// Freight train icon: diesel loco hauling container wagons.
export default function FreightIcon({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={Math.round(size * 0.55)}
      viewBox="0 0 72 40"
      aria-hidden="true"
      style={{ verticalAlign: '-3px', display: 'inline-block' }}
    >
      {/* container wagons */}
      <rect x="2" y="14" width="18" height="10" rx="1" fill="#b3541e" />
      <rect x="22" y="14" width="18" height="10" rx="1" fill="#2e6f8e" />
      <rect x="2" y="24" width="38" height="3" fill="#33424f" />
      {/* loco */}
      <path d="M42 27 L42 16 L50 16 L50 10 L58 10 L64 18 L68 20 Q70 21 70 24 L70 27 Z" fill="#1f4d2e" />
      <rect x="52" y="12" width="5" height="5" fill="#d9f2ff" />
      <rect x="42" y="22" width="28" height="3" fill="#ffc72c" />
      {/* wheels + rail */}
      <circle cx="8" cy="30" r="3.4" fill="#12212f" />
      <circle cx="16" cy="30" r="3.4" fill="#12212f" />
      <circle cx="28" cy="30" r="3.4" fill="#12212f" />
      <circle cx="36" cy="30" r="3.4" fill="#12212f" />
      <circle cx="48" cy="30" r="3.8" fill="#12212f" />
      <circle cx="63" cy="30" r="3.8" fill="#12212f" />
      <rect x="0" y="34" width="72" height="2" rx="1" fill="#5b7186" />
    </svg>
  );
}
