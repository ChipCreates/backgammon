/**
 * Static numbered board diagram for the Rules page (no 3D, no interaction).
 * Top row = far side (points 13..24 left→right); bottom row = near side
 * (points 12..1 left→right); the bar divides the two halves.
 */
const LEFT_X = [72, 124, 176, 228, 280, 332];
const RIGHT_X = [428, 480, 532, 584, 636, 688];

function columnX(col: number): number {
  return col < 6 ? (LEFT_X[col] ?? 72) : (RIGHT_X[col - 6] ?? 428);
}

export function RulesBoardDiagram() {
  return (
    <figure className="rules-figure" data-testid="rules-board">
      <svg
        className="rules-board-svg"
        viewBox="0 0 760 470"
        role="img"
        aria-label="Numbered backgammon board. Top row, the far side, shows points 13 to 18 and 19 to 24 from left to right. Bottom row, the near side, shows points 12 to 7 and 6 to 1 from left to right. A bar divides the two halves."
      >
        <defs>
          <linearGradient id="rb-walnut" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#7a5233" />
            <stop offset="0.5" stopColor="#5c3b22" />
            <stop offset="1" stopColor="#3b2414" />
          </linearGradient>
          <radialGradient id="rb-felt" cx="0.42" cy="0.32" r="0.9">
            <stop offset="0" stopColor="#2f8a58" />
            <stop offset="0.55" stopColor="#1f6c43" />
            <stop offset="1" stopColor="#124729" />
          </radialGradient>
          <linearGradient id="rb-oak" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#e7cb94" />
            <stop offset="0.55" stopColor="#cda66b" />
            <stop offset="1" stopColor="#a67c46" />
          </linearGradient>
          <linearGradient id="rb-roast" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7c5435" />
            <stop offset="0.55" stopColor="#5d3c24" />
            <stop offset="1" stopColor="#3d2716" />
          </linearGradient>
        </defs>

        {/* walnut frame + emerald field */}
        <rect x={6} y={6} width={748} height={458} rx={26} fill="url(#rb-walnut)" />
        <rect x={6} y={6} width={748} height={458} rx={26} fill="none" stroke="rgba(255,220,170,0.2)" strokeWidth={2} />
        <rect x={30} y={44} width={700} height={384} rx={12} fill="url(#rb-felt)" />
        <rect x={30} y={44} width={700} height={384} rx={12} fill="none" stroke="rgba(212,168,83,0.45)" strokeWidth={1.4} />

        {/* home-board tints: black home top-right (19-24), white home bottom-right (1-6) */}
        <rect x={400} y={48} width={324} height={186} rx={8} fill="rgba(212,168,83,0.1)" />
        <rect x={400} y={238} width={324} height={184} rx={8} fill="rgba(141,214,165,0.1)" />

        {/* home labels in the bands above/below the points */}
        <text x={562} y={64} textAnchor="middle" fontSize={11} fontWeight={700} letterSpacing={1.6} fill="#f0d9a4" fontFamily="'Instrument Sans Variable', sans-serif">
          BLACK HOME · 19–24
        </text>
        <text x={562} y={414} textAnchor="middle" fontSize={11} fontWeight={700} letterSpacing={1.6} fill="#c9ecd6" fontFamily="'Instrument Sans Variable', sans-serif">
          WHITE HOME · 1–6
        </text>

        {/* points */}
        {Array.from({ length: 12 }, (_, col) => {
          const x = columnX(col);
          const fill = col % 2 === 0 ? 'url(#rb-oak)' : 'url(#rb-roast)';
          return (
            <g key={col}>
              <polygon points={`${x - 25},72 ${x + 25},72 ${x},232`} fill={fill} stroke="rgba(255,240,210,0.25)" strokeWidth={0.8} />
              <polygon points={`${x - 25},400 ${x + 25},400 ${x},252`} fill={fill} stroke="rgba(255,240,210,0.2)" strokeWidth={0.8} />
            </g>
          );
        })}

        {/* bar */}
        <rect x={366} y={46} width={28} height={380} rx={5} fill="url(#rb-walnut)" />
        <rect x={366} y={46} width={28} height={380} rx={5} fill="rgba(0,0,0,0.18)" />
        <text
          x={380}
          y={232}
          textAnchor="middle"
          fontSize={10}
          fontWeight={700}
          letterSpacing={1.4}
          fill="rgba(240,225,195,0.85)"
          fontFamily="'Instrument Sans Variable', sans-serif"
          transform="rotate(-90 380 232)"
        >
          BAR
        </text>

        {/* point numbers on the frame: top row 13..24, bottom row 12..1 */}
        {Array.from({ length: 12 }, (_, col) => (
          <g key={`n-${col}`}>
            <text
              x={columnX(col)}
              y={32}
              textAnchor="middle"
              fontSize={13}
              fontWeight={700}
              fill="#f0e6d2"
              fontFamily="'Source Code Pro Variable', monospace"
            >
              {13 + col}
            </text>
            <text
              x={columnX(col)}
              y={452}
              textAnchor="middle"
              fontSize={13}
              fontWeight={700}
              fill="#f0e6d2"
              fontFamily="'Source Code Pro Variable', monospace"
            >
              {12 - col}
            </text>
          </g>
        ))}

        {/* far / near side captions on the left rail */}
        <text
          x={18}
          y={232}
          textAnchor="middle"
          fontSize={9.5}
          fontWeight={700}
          letterSpacing={1.4}
          fill="rgba(240,230,210,0.75)"
          fontFamily="'Instrument Sans Variable', sans-serif"
          transform="rotate(-90 18 232)"
        >
          FAR SIDE · TOP ROW · 13–24
        </text>
        <text
          x={742}
          y={232}
          textAnchor="middle"
          fontSize={9.5}
          fontWeight={700}
          letterSpacing={1.4}
          fill="rgba(240,230,210,0.75)"
          fontFamily="'Instrument Sans Variable', sans-serif"
          transform="rotate(90 742 232)"
        >
          NEAR SIDE · BOTTOM ROW · 12–1
        </text>
      </svg>
      <figcaption className="rules-figure-caption">
        The board is shown with the <strong>far side on top</strong> (points 13–24) and the{' '}
        <strong>near side on the bottom</strong> (points 12–1), the same orientation as the 3D table. The bar sits
        between the two halves. White’s home is 1–6 (bottom right); black’s home is 19–24 (top right).
      </figcaption>
    </figure>
  );
}
