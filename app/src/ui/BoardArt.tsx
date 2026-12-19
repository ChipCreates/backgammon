import { useId } from 'react';

/**
 * A hand-drawn SVG impression of the walnut-and-emerald table for the lobby
 * hero and settings summary. It is used until the Blender beauty render is
 * present (and as a graceful fallback if the image cannot load). No external
 * assets, no network.
 */

const LEFT_CENTERS = [69, 119, 169, 219, 269, 319];
const RIGHT_CENTERS = [401, 451, 501, 551, 601, 651];

const TOP_CHECKERS: { col: number; count: number; side: 'white' | 'black' }[] = [
  { col: 0, count: 5, side: 'white' }, // point 13
  { col: 4, count: 3, side: 'black' }, // point 17
  { col: 6, count: 5, side: 'black' }, // point 19
  { col: 11, count: 2, side: 'white' }, // point 24
];

const BOTTOM_CHECKERS: { col: number; count: number; side: 'white' | 'black' }[] = [
  { col: 0, count: 5, side: 'black' }, // point 12
  { col: 4, count: 3, side: 'white' }, // point 8
  { col: 6, count: 5, side: 'white' }, // point 6
  { col: 11, count: 2, side: 'black' }, // point 1
];

function xOf(col: number): number {
  return col < 6 ? (LEFT_CENTERS[col] ?? 69) : (RIGHT_CENTERS[col - 6] ?? 401);
}

function Checker({ x, y, side }: { x: number; y: number; side: 'white' | 'black' }) {
  return (
    <g>
      <ellipse cx={x + 1.5} cy={y + 4} rx={14.5} ry={13} fill="rgba(0,0,0,0.4)" />
      <circle cx={x} cy={y} r={14} fill={side === 'white' ? 'url(#ball-ivory)' : 'url(#ball-ebony)'} />
      <circle
        cx={x}
        cy={y}
        r={14}
        fill="none"
        stroke={side === 'white' ? 'rgba(90,70,40,0.55)' : 'rgba(255,235,200,0.22)'}
        strokeWidth={1.2}
      />
      <circle
        cx={x}
        cy={y}
        r={8.6}
        fill="none"
        stroke={side === 'white' ? 'rgba(120,95,60,0.35)' : 'rgba(255,235,200,0.14)'}
        strokeWidth={1}
      />
      <ellipse
        cx={x - 4}
        cy={y - 5}
        rx={6}
        ry={3.6}
        fill={side === 'white' ? 'rgba(255,255,255,0.45)' : 'rgba(255,240,215,0.16)'}
        transform={`rotate(-28 ${x - 4} ${y - 5})`}
      />
    </g>
  );
}

function Die({ x, y, value, rotate = 0 }: { x: number; y: number; value: number; rotate?: number }) {
  const pipsByValue: Record<number, [number, number][]> = {
    1: [[8, 8]],
    2: [[4.6, 4.6], [11.4, 11.4]],
    3: [[4.6, 4.6], [8, 8], [11.4, 11.4]],
    4: [[4.8, 4.8], [11.2, 4.8], [4.8, 11.2], [11.2, 11.2]],
    5: [[4.8, 4.8], [11.2, 4.8], [8, 8], [4.8, 11.2], [11.2, 11.2]],
    6: [[4.8, 4.2], [11.2, 4.2], [4.8, 8], [11.2, 8], [4.8, 11.8], [11.2, 11.8]],
  };
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      <rect x={1} y={2.5} width={16} height={16} rx={3.4} fill="rgba(0,0,0,0.45)" />
      <rect x={0} y={0} width={16} height={16} rx={3.4} fill="url(#die-ivory)" stroke="rgba(90,70,40,0.5)" strokeWidth={0.7} />
      {(pipsByValue[value] ?? []).map(([px, py], index) => (
        <circle key={index} cx={px} cy={py} r={1.35} fill="#2a2118" />
      ))}
    </g>
  );
}

export function BoardArt({ className }: { className?: string }) {
  const rawId = useId();
  const id = `b${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const columns = Array.from({ length: 12 }, (_, col) => col);
  return (
    <svg
      className={className}
      viewBox="0 0 720 460"
      role="img"
      aria-label="Walnut and emerald backgammon board with ivory and ebony checkers"
    >
      <defs>
        <linearGradient id={`${id}-walnut`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7a5233" />
          <stop offset="0.45" stopColor="#5f3d24" />
          <stop offset="1" stopColor="#3f2716" />
        </linearGradient>
        <linearGradient id={`${id}-walnut-hi`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(255,220,170,0.34)" />
          <stop offset="0.13" stopColor="rgba(255,220,170,0.03)" />
          <stop offset="0.9" stopColor="rgba(0,0,0,0.1)" />
          <stop offset="1" stopColor="rgba(0,0,0,0.35)" />
        </linearGradient>
        <radialGradient id={`${id}-felt`} cx="0.42" cy="0.36" r="0.85">
          <stop offset="0" stopColor="#2f8a58" />
          <stop offset="0.55" stopColor="#1f6c43" />
          <stop offset="1" stopColor="#124729" />
        </radialGradient>
        <linearGradient id={`${id}-oak`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e2c58c" />
          <stop offset="0.5" stopColor="#cda66b" />
          <stop offset="1" stopColor="#a67c46" />
        </linearGradient>
        <linearGradient id={`${id}-roast`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7c5435" />
          <stop offset="0.5" stopColor="#5d3c24" />
          <stop offset="1" stopColor="#3d2716" />
        </linearGradient>
        <radialGradient id="ball-ivory" cx="0.35" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#fdf6e7" />
          <stop offset="0.5" stopColor="#e6d7bd" />
          <stop offset="1" stopColor="#b39d7d" />
        </radialGradient>
        <radialGradient id="ball-ebony" cx="0.35" cy="0.3" r="0.85">
          <stop offset="0" stopColor="#54463a" />
          <stop offset="0.45" stopColor="#2c241e" />
          <stop offset="1" stopColor="#100d0b" />
        </radialGradient>
        <linearGradient id="die-ivory" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fffaf0" />
          <stop offset="1" stopColor="#d8c7a8" />
        </linearGradient>
        <linearGradient id={`${id}-brass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2d491" />
          <stop offset="0.5" stopColor="#c99a45" />
          <stop offset="1" stopColor="#8c6526" />
        </linearGradient>
        <radialGradient id={`${id}-sheen`} cx="0.5" cy="0.1" r="0.9">
          <stop offset="0" stopColor="rgba(255,240,205,0.2)" />
          <stop offset="0.45" stopColor="rgba(255,240,205,0.03)" />
          <stop offset="1" stopColor="rgba(0,0,0,0.35)" />
        </radialGradient>
        <pattern id={`${id}-grain`} width="26" height="9" patternUnits="userSpaceOnUse">
          <path d="M0 4.5 C 6 2.4, 12 6.4, 18 4.2 S 24 2.6, 26 4.5" stroke="rgba(30,16,6,0.28)" strokeWidth="0.9" fill="none" />
        </pattern>
      </defs>

      {/* soft shadow + walnut frame */}
      <rect x={10} y={16} width={700} height={436} rx={30} fill="rgba(0,0,0,0.5)" />
      <rect x={6} y={6} width={708} height={436} rx={30} fill={`url(#${id}-walnut)`} />
      <rect x={6} y={6} width={708} height={436} rx={30} fill={`url(#${id}-grain)`} opacity={0.75} />
      <rect x={6} y={6} width={708} height={436} rx={30} fill={`url(#${id}-walnut-hi)`} />
      {/* brass inlay line */}
      <rect x={24} y={24} width={672} height={400} rx={17} fill="none" stroke="rgba(212,168,83,0.55)" strokeWidth={1.3} />

      {/* emerald field */}
      <rect x={30} y={30} width={660} height={388} rx={13} fill={`url(#${id}-felt)`} />
      {/* felt weave */}
      <g opacity={0.16}>
        {Array.from({ length: 24 }, (_, i) => (
          <line key={i} x1={34} x2={686} y1={40 + i * 16} y2={40 + i * 16} stroke="#0a2e1a" strokeWidth={0.6} />
        ))}
        {Array.from({ length: 41 }, (_, i) => (
          <line key={i} y1={32} y2={416} x1={36 + i * 16} x2={36 + i * 16} stroke="#7ad6a2" strokeWidth={0.35} opacity={0.5} />
        ))}
      </g>

      {/* points */}
      {columns.map((col) => {
        const x = xOf(col);
        const light = col % 2 === 0;
        const fill = light ? `url(#${id}-oak)` : `url(#${id}-roast)`;
        return (
          <g key={col}>
            <polygon points={`${x - 24},48 ${x + 24},48 ${x},226`} fill={fill} />
            <polygon points={`${x - 24},412 ${x + 24},412 ${x},234`} fill={fill} />
            <polygon points={`${x - 24},48 ${x + 24},48 ${x},226`} fill="none" stroke="rgba(255,240,210,0.18)" strokeWidth={0.7} />
            <polygon points={`${x - 24},412 ${x + 24},412 ${x},234`} fill="none" stroke="rgba(255,240,210,0.14)" strokeWidth={0.7} />
          </g>
        );
      })}

      {/* bar */}
      <rect x={346} y={34} width={28} height={380} rx={5} fill={`url(#${id}-walnut)`} />
      <rect x={346} y={34} width={28} height={380} rx={5} fill="rgba(0,0,0,0.18)" />
      <line x1={360} y1={46} x2={360} y2={402} stroke="rgba(212,168,83,0.35)" strokeWidth={1} />

      {/* checkers */}
      {TOP_CHECKERS.flatMap((stack) =>
        Array.from({ length: stack.count }, (_, i) => (
          <Checker key={`t-${stack.col}-${i}`} x={xOf(stack.col)} y={70 + i * 30} side={stack.side} />
        )),
      )}
      {BOTTOM_CHECKERS.flatMap((stack) =>
        Array.from({ length: stack.count }, (_, i) => (
          <Checker key={`b-${stack.col}-${i}`} x={xOf(stack.col)} y={390 - i * 30} side={stack.side} />
        )),
      )}

      {/* doubling cube on the bar */}
      <g transform="translate(345 210)">
        <rect x={1.5} y={3} width={29} height={29} rx={6} fill="rgba(0,0,0,0.5)" />
        <rect x={0} y={0} width={29} height={29} rx={6} fill={`url(#${id}-brass)`} stroke="rgba(60,40,10,0.55)" strokeWidth={0.8} />
        <text x={14.5} y={19.2} textAnchor="middle" fontFamily="'Red Hat Display Variable', sans-serif" fontSize={13} fontWeight={700} fill="#241a08">
          64
        </text>
      </g>

      {/* dice resting centre-right */}
      <Die x={560} y={248} value={5} rotate={-8} />
      <Die x={588} y={266} value={2} rotate={14} />

      {/* lighting sheen + vignette */}
      <rect x={30} y={30} width={660} height={388} rx={13} fill={`url(#${id}-sheen)`} />
    </svg>
  );
}
