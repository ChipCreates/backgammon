import { useEffect, useId, useRef } from 'react';
import type { CameraPreset, Location, Move, Position } from '../../game/types';
import { sameLocation } from '../../game/notation';

/**
 * Typed fallback board used ONLY until `BoardScene` is importable from
 * app/src/three. It accepts the same props as the scene contract and is
 * genuinely playable (source/destination clicks, highlights, dice, cube), so
 * the table never ships dead while the 3D scene is being finished.
 */

export interface BoardSceneLikeProps {
  position: Position;
  legalMoves: Move[];
  selectedFrom: Location | null;
  onSelect: (from: Location | null) => void;
  onMove: (move: Move) => void;
  dice: [number, number] | null;
  diceNonce: number;
  cubeValue: number;
  cameraPreset: CameraPreset;
  interactive: boolean;
  shadows?: boolean;
  toneMapping?: boolean;
  highlights?: boolean;
  onReady?: () => void;
  onError?: (message: string) => void;
  className?: string;
}

/** Visual column index 0..11 -> centre X (left half 40..470, right 530..960). */
function columnX(col: number): number {
  return col < 6 ? 40 + (col + 0.5) * (430 / 6) : 530 + (col - 6 + 0.5) * (430 / 6);
}

function pointX(point: number): number {
  return point >= 13 ? columnX(point - 13) : columnX(12 - point);
}

const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-0.32, -0.32], [0.32, 0.32]],
  3: [[-0.32, -0.32], [0, 0], [0.32, 0.32]],
  4: [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]],
  5: [[-0.32, -0.32], [0.32, -0.32], [0, 0], [-0.32, 0.32], [0.32, 0.32]],
  6: [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0], [0.32, 0], [-0.32, 0.32], [0.32, 0.32]],
};

function CheckerDisc({ x, y, side }: { x: number; y: number; side: 'white' | 'black' }) {
  return (
    <g>
      <ellipse cx={x + 2} cy={y + 6} rx={25} ry={21} fill="rgba(0,0,0,0.42)" />
      <circle cx={x} cy={y} r={25} fill={side === 'white' ? 'url(#ph-ivory)' : 'url(#ph-ebony)'} stroke={side === 'white' ? 'rgba(80,60,35,0.6)' : 'rgba(255,235,200,0.22)'} strokeWidth={1.6} />
      <circle cx={x} cy={y} r={15.5} fill="none" stroke={side === 'white' ? 'rgba(110,85,50,0.35)' : 'rgba(255,235,200,0.14)'} strokeWidth={1.2} />
      <ellipse cx={x - 8} cy={y - 9} rx={10} ry={6} fill={side === 'white' ? 'rgba(255,255,255,0.5)' : 'rgba(255,240,215,0.17)'} transform={`rotate(-28 ${x - 8} ${y - 9})`} />
    </g>
  );
}

function MiniDie({ x, y, value, muted }: { x: number; y: number; value: number; muted?: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`} opacity={muted ? 0.55 : 1}>
      <rect x={2} y={3} width={46} height={46} rx={10} fill="rgba(0,0,0,0.45)" />
      <rect x={0} y={0} width={46} height={46} rx={10} fill="url(#ph-die)" stroke="rgba(90,70,40,0.55)" strokeWidth={1.2} />
      {(PIPS[value] ?? []).map(([dx, dy], index) => (
        <circle key={index} cx={23 + dx * 30} cy={23 + dy * 30} r={4.2} fill="#2a2118" />
      ))}
    </g>
  );
}

export function BoardPlaceholder(props: BoardSceneLikeProps) {
  const {
    position,
    legalMoves,
    selectedFrom,
    onSelect,
    onMove,
    dice,
    cubeValue,
    cameraPreset,
    interactive,
    highlights = true,
    onReady,
    className,
  } = props;
  const rawId = useId();
  const id = `ph${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const readyRef = useRef(false);

  useEffect(() => {
    if (!readyRef.current) {
      readyRef.current = true;
      onReady?.();
    }
  }, [onReady]);

  const selectablePoints = new Set<number>();
  const destinationPoints = new Set<number>();
  const barSelectable = legalMoves.some((move) => move.from.kind === 'bar');
  for (const move of legalMoves) {
    if (move.from.kind === 'point') {
      selectablePoints.add(move.from.point);
    }
    if (
      selectedFrom !== null &&
      sameLocation(selectedFrom, move.from) &&
      move.to.kind === 'point'
    ) {
      destinationPoints.add(move.to.point);
    }
  }
  const selectedPoint = selectedFrom !== null && selectedFrom.kind === 'point' ? selectedFrom.point : null;
  const selectedBar = selectedFrom !== null && selectedFrom.kind === 'bar';
  const offAvailable =
    selectedFrom !== null && legalMoves.some((move) => sameLocation(move.from, selectedFrom) && move.to.kind === 'off');

  const handlePoint = (point: number) => {
    if (!interactive) {
      return;
    }
    if (selectedFrom !== null) {
      const destination = legalMoves.find(
        (move) =>
          sameLocation(move.from, selectedFrom) && move.to.kind === 'point' && move.to.point === point,
      );
      if (destination !== undefined) {
        onMove(destination);
        return;
      }
    }
    if (selectablePoints.has(point)) {
      if (selectedPoint === point) {
        onSelect(null);
      } else {
        onSelect({ kind: 'point', point });
      }
      return;
    }
    if (selectedFrom !== null) {
      onSelect(null);
    }
  };

  const handleBar = () => {
    if (!interactive) {
      return;
    }
    if (barSelectable) {
      if (selectedBar) {
        onSelect(null);
      } else {
        onSelect({ kind: 'bar' });
      }
    } else if (selectedFrom !== null) {
      onSelect(null);
    }
  };

  const whiteOff = position.off[0];
  const blackOff = position.off[1];
  const cubeFace = cubeValue <= 1 ? 64 : Math.min(64, cubeValue);
  const transform =
    cameraPreset === 'top' ? 'none' : cameraPreset === 'low' ? 'perspective(1400px) rotateX(34deg) scale(1.04) translateY(-2%)' : 'perspective(1400px) rotateX(18deg) scale(1.02)';

  // Pre-compute stacks per point.
  const stacks: { point: number; side: 'white' | 'black'; count: number }[] = [];
  position.points.forEach((raw, index) => {
    const point = index + 1;
    if (raw > 0) {
      stacks.push({ point, side: 'white', count: raw });
    } else if (raw < 0) {
      stacks.push({ point, side: 'black', count: -raw });
    }
  });

  return (
    <div
      className={`placeholder-scene ${className ?? ''}`}
      data-testid="board-scene"
      data-board-ready="true"
      data-board-camera={cameraPreset}
      data-board-fallback="true"
      role="img"
      aria-label="Backgammon board. Use the Moves panel for an accessible list of legal moves."
    >
      <div className="placeholder-scene-persp" style={{ transform }}>
        <svg viewBox="0 0 1000 640" className="placeholder-board" role="presentation">
          <defs>
            <linearGradient id={`${id}-walnut`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#7a5233" />
              <stop offset="0.5" stopColor="#5c3b22" />
              <stop offset="1" stopColor="#3b2414" />
            </linearGradient>
            <radialGradient id={`${id}-felt`} cx="0.42" cy="0.34" r="0.85">
              <stop offset="0" stopColor="#2f8a58" />
              <stop offset="0.55" stopColor="#1f6c43" />
              <stop offset="1" stopColor="#124729" />
            </radialGradient>
            <radialGradient id="ph-ivory" cx="0.35" cy="0.3" r="0.85">
              <stop offset="0" stopColor="#fdf6e7" />
              <stop offset="0.5" stopColor="#e6d7bd" />
              <stop offset="1" stopColor="#b39d7d" />
            </radialGradient>
            <radialGradient id="ph-ebony" cx="0.35" cy="0.3" r="0.85">
              <stop offset="0" stopColor="#5a4b3d" />
              <stop offset="0.45" stopColor="#2c241e" />
              <stop offset="1" stopColor="#0f0c0a" />
            </radialGradient>
            <linearGradient id="ph-die" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fffaf0" />
              <stop offset="1" stopColor="#d8c7a8" />
            </linearGradient>
            <linearGradient id={`${id}-brass`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f2d491" />
              <stop offset="0.5" stopColor="#c99a45" />
              <stop offset="1" stopColor="#8c6526" />
            </linearGradient>
            <radialGradient id={`${id}-sheen`} cx="0.5" cy="0.08" r="0.95">
              <stop offset="0" stopColor="rgba(255,240,205,0.18)" />
              <stop offset="0.5" stopColor="rgba(255,240,205,0.02)" />
              <stop offset="1" stopColor="rgba(0,0,0,0.38)" />
            </radialGradient>
          </defs>

          <rect x={4} y={4} width={992} height={632} rx={34} fill={`url(#${id}-walnut)`} />
          <rect x={4} y={4} width={992} height={632} rx={34} fill="none" stroke="rgba(255,220,170,0.18)" strokeWidth={2} />
          <rect x={24} y={24} width={952} height={592} rx={20} fill="none" stroke="rgba(212,168,83,0.5)" strokeWidth={1.6} />
          <rect x={32} y={32} width={936} height={576} rx={15} fill={`url(#${id}-felt)`} />

          {/* points */}
          {Array.from({ length: 12 }, (_, col) => {
            const x = columnX(col);
            const light = col % 2 === 0;
            return (
              <g key={col}>
                <polygon points={`${x - 31},38 ${x + 31},38 ${x},302`} fill={light ? '#d3ad72' : '#5e3d25'} />
                <polygon points={`${x - 31},602 ${x + 31},602 ${x},338`} fill={light ? '#d3ad72' : '#5e3d25'} />
              </g>
            );
          })}

          {/* bar */}
          <rect x={470} y={36} width={60} height={568} rx={7} fill={`url(#${id}-walnut)`} />
          <rect x={470} y={36} width={60} height={568} rx={7} fill="rgba(0,0,0,0.16)" />

          {/* selection / legal highlights */}
          {highlights && (
            <g pointerEvents="none">
              {Array.from(selectablePoints).map((point) => {
                const x = pointX(point);
                return (
                  <rect
                    key={`src-${point}`}
                    x={x - 31}
                    y={point >= 13 ? 38 : 342}
                    width={62}
                    height={260}
                    fill={selectedPoint === point ? 'rgba(141,214,165,0.28)' : 'rgba(141,214,165,0.1)'}
                    stroke={selectedPoint === point ? 'rgba(141,214,165,0.9)' : 'none'}
                    strokeWidth={2}
                    rx={8}
                  />
                );
              })}
              {Array.from(destinationPoints).map((point) => {
                const x = pointX(point);
                return (
                  <g key={`dst-${point}`}>
                    <rect
                      x={x - 31}
                      y={point >= 13 ? 38 : 342}
                      width={62}
                      height={260}
                      fill="rgba(141,214,165,0.16)"
                      stroke="rgba(141,214,165,0.85)"
                      strokeWidth={2}
                      strokeDasharray="7 6"
                      rx={8}
                    />
                    <circle cx={x} cy={point >= 13 ? 300 : 340} r={11} fill="rgba(141,214,165,0.95)" stroke="#0c1f14" strokeWidth={2.5} />
                    <circle cx={x} cy={point >= 13 ? 300 : 340} r={4} fill="#0c1f14" />
                  </g>
                );
              })}
              {barSelectable && (
                <rect
                  x={474}
                  y={40}
                  width={52}
                  height={560}
                  rx={8}
                  fill={selectedBar ? 'rgba(141,214,165,0.3)' : 'rgba(141,214,165,0.1)'}
                  stroke={selectedBar ? 'rgba(141,214,165,0.9)' : 'none'}
                  strokeWidth={2}
                />
              )}
              {offAvailable && (
                <rect x={946} y={70} width={22} height={500} rx={8} fill="rgba(141,214,165,0.55)" stroke="rgba(141,214,165,0.95)" strokeWidth={2} />
              )}
            </g>
          )}

          {/* point number column click targets + decorations */}
          {Array.from({ length: 12 }, (_, col) => {
            const topPoint = 13 + col;
            const bottomPoint = 12 - col;
            return (
              <g key={`hit-${col}`}>
                <rect
                  x={columnX(col) - 34}
                  y={36}
                  width={68}
                  height={266}
                  fill="transparent"
                  className={interactive ? 'ph-hit' : undefined}
                  onClick={() => handlePoint(topPoint)}
                  data-point={topPoint}
                />
                <rect
                  x={columnX(col) - 34}
                  y={338}
                  width={68}
                  height={266}
                  fill="transparent"
                  className={interactive ? 'ph-hit' : undefined}
                  onClick={() => handlePoint(bottomPoint)}
                  data-point={bottomPoint}
                />
                <text x={columnX(col)} y={16} textAnchor="middle" fontSize={13} fill="rgba(230,225,210,0.5)" fontFamily="'Source Code Pro Variable', monospace">
                  {topPoint}
                </text>
                <text x={columnX(col)} y={634} textAnchor="middle" fontSize={13} fill="rgba(230,225,210,0.5)" fontFamily="'Source Code Pro Variable', monospace">
                  {bottomPoint}
                </text>
              </g>
            );
          })}

          {/* bar click target */}
          <rect
            x={470}
            y={36}
            width={60}
            height={568}
            fill="transparent"
            className={interactive ? 'ph-hit' : undefined}
            onClick={handleBar}
            data-point="bar"
          />

          {/* stacks */}
          {stacks.map((stack) => {
            const x = pointX(stack.point);
            const isTop = stack.point >= 13;
            const spacing = Math.min(42, 232 / stack.count);
            return Array.from({ length: stack.count }, (_, i) => {
              const y = isTop ? 70 + i * spacing : 570 - i * spacing;
              return <CheckerDisc key={`${stack.point}-${i}`} x={x} y={y} side={stack.side} />;
            });
          })}

          {/* bar checkers: white from the far (top) end, black from the near end */}
          {Array.from({ length: position.bar[0] }, (_, i) => (
            <CheckerDisc key={`bar-w-${i}`} x={500} y={68 + i * 36} side="white" />
          ))}
          {Array.from({ length: position.bar[1] }, (_, i) => (
            <CheckerDisc key={`bar-b-${i}`} x={500} y={572 - i * 36} side="black" />
          ))}

          {/* off counts (UI counter; placeholder has no tray) */}
          <g fontFamily="'Source Code Pro Variable', monospace" fontSize={14} fill="#f0eadb">
            {blackOff > 0 && (
              <>
                <rect x={948} y={72} width={28} height={28} rx={7} fill="rgba(12,16,12,0.72)" stroke="rgba(255,255,255,0.18)" />
                <text x={962} y={92} textAnchor="middle">{blackOff}</text>
              </>
            )}
            {whiteOff > 0 && (
              <>
                <rect x={948} y={540} width={28} height={28} rx={7} fill="rgba(12,16,12,0.72)" stroke="rgba(255,255,255,0.18)" />
                <text x={962} y={560} textAnchor="middle">{whiteOff}</text>
              </>
            )}
          </g>

          {/* doubling cube on the bar */}
          <g transform="translate(482 286)">
            <rect x={2} y={3} width={38} height={38} rx={8} fill="rgba(0,0,0,0.5)" />
            <rect x={0} y={0} width={38} height={38} rx={8} fill={`url(#${id}-brass)`} stroke="rgba(60,40,10,0.55)" strokeWidth={1} />
            <text x={19} y={25} textAnchor="middle" fontFamily="'Red Hat Display Variable', sans-serif" fontWeight={700} fontSize={17} fill="#241a08">
              {cubeFace}
            </text>
          </g>

          {/* dice */}
          <MiniDie x={742} y={284} value={dice === null ? 6 : (dice[0] ?? 6)} muted={dice === null} />
          <MiniDie x={800} y={300} value={dice === null ? 3 : (dice[1] ?? 3)} muted={dice === null} />

          {/* sheen */}
          <rect x={32} y={32} width={936} height={576} rx={15} fill={`url(#${id}-sheen)`} pointerEvents="none" />
        </svg>
      </div>
      <div className="placeholder-note" aria-hidden="true">
        2D fallback board — the 3D scene takes over when it is ready
      </div>
    </div>
  );
}
