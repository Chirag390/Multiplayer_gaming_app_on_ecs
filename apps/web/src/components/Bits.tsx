import type { PickupKind, PlayerStats } from '@neon-arena/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatNumber, formatPercent, formatRatio } from '../lib/format';

/** The stencilled name, as it would be painted on the side of a tank. A link home unless told otherwise. */
export function Wordmark({ to = '/', className = '' }: { to?: string | null; className?: string }) {
  const text = (
    <span className={`stencil inline-flex items-baseline gap-[0.18em] whitespace-nowrap ${className}`}>
      <span className="text-ink">Neon</span>
      <span className="text-ion">Arena</span>
    </span>
  );
  return to === null ? (
    text
  ) : (
    <Link to={to} aria-label="Neon Arena home" className="rounded-sm">
      {text}
    </Link>
  );
}

/**
 * A player's tank seen from above, in their colour. The site's avatar: the same
 * shape they drive in the arena.
 */
export function TankBadge({ color, size = 28, className = '' }: { color: string; size?: number; className?: string }) {
  // Drawn nose-up and turned a little, so it reads as a tank even at 20 pixels.
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={`shrink-0 ${className}`}
      style={{ filter: `drop-shadow(0 0 ${Math.max(2, size / 8)}px ${color}55)` }}
    >
      <g transform="rotate(-30 24 26)">
        {/* treads */}
        <rect x="9" y="11" width="8" height="30" rx="2.5" fill="#0c1018" />
        <rect x="31" y="11" width="8" height="30" rx="2.5" fill="#0c1018" />
        <path d="M10 15h6M10 20h6M10 25h6M10 30h6M10 35h6M32 15h6M32 20h6M32 25h6M32 30h6M32 35h6" stroke="#3b4252" strokeWidth="1.6" />
        {/* hull */}
        <path d="M14 14l3-4h14l3 4v24H14z" fill={color} stroke="#0b1020" strokeWidth="1.4" />
        <path d="M14 33h20v5H14z" fill="#0b1020" fillOpacity="0.35" />
        {/* barrel and turret */}
        <rect x="21.5" y="1" width="5" height="22" rx="1" fill={color} stroke="#0b1020" strokeWidth="1.3" />
        <circle cx="24" cy="26" r="7.5" fill={color} stroke="#0b1020" strokeWidth="1.5" />
        <circle cx="24" cy="26" r="7.5" fill="#fff" fillOpacity="0.18" />
      </g>
    </svg>
  );
}

const PICKUP_ICONS: Record<PickupKind, ReactNode> = {
  repair: <path d="M20 8h8v12h12v8H28v12h-8V28H8v-8h12z" />,
  rapid: (
    <g fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 10l12 14-12 14M24 10l12 14-12 14" />
    </g>
  ),
  shield: <path d="M24 6l15 6c0 15-5 25-15 30C14 37 9 27 9 12z" />,
  spread: (
    <g strokeWidth="4" strokeLinecap="round">
      <path d="M8 24h30M8 24l26-13M8 24l26 13" fill="none" />
      <circle cx="38" cy="24" r="4" />
      <circle cx="34" cy="11" r="4" />
      <circle cx="34" cy="37" r="4" />
    </g>
  ),
};

export const PICKUP_COLOR: Record<PickupKind, string> = {
  repair: 'var(--color-repair)',
  rapid: 'var(--color-volt)',
  shield: 'var(--color-shield)',
  spread: 'var(--color-spread)',
};

/** The same symbol the pad shows in the arena. */
export function PickupIcon({ kind, size = 28 }: { kind: PickupKind; size?: number }) {
  const color = PICKUP_COLOR[kind];
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48" fill={color} stroke={color}>
      {PICKUP_ICONS[kind]}
    </svg>
  );
}

export function PageHeader({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-4xl sm:text-5xl">{title}</h1>
        {lead && <p className="mt-2 max-w-[60ch] text-mute">{lead}</p>}
      </div>
      {children}
    </header>
  );
}

/** Lifetime numbers. Rank and score lead, the rest follow in a smaller row. */
export function StatBlock({ stats }: { stats: PlayerStats }) {
  const lesser: [string, string][] = [
    ['Matches', formatNumber(stats.matchesPlayed)],
    ['Wins', `${formatNumber(stats.wins)}`],
    ['Win rate', formatPercent(stats.winRate)],
    ['Eliminations', formatNumber(stats.eliminations)],
    ['Deaths', formatNumber(stats.deaths)],
    ['K/D', formatRatio(stats.kdRatio)],
  ];
  return (
    <div className="grid gap-6 sm:grid-cols-[auto_1fr] sm:items-end">
      <dl className="flex gap-8">
        <div>
          <dt className="text-sm text-mute">Rank</dt>
          <dd className="stencil tabular text-5xl text-volt">{stats.rank ? `#${stats.rank}` : '–'}</dd>
        </div>
        <div>
          <dt className="text-sm text-mute">Score</dt>
          <dd className="stencil tabular text-5xl">{formatNumber(stats.totalScore)}</dd>
        </div>
      </dl>
      <dl className="grid grid-cols-3 gap-x-6 gap-y-3 sm:grid-cols-6 sm:justify-self-end">
        {lesser.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-mute">{label}</dt>
            <dd className="tabular text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
