import {
  botShouldOfferDouble,
  botShouldTakeDouble,
  chooseBotPlayWithWasm,
  evaluatePosition,
  gameFromPosition,
  gameFromSnapshot,
  matchFromSnapshot,
  newGame,
  newMatch,
  replayGame,
  wasmErrorMessage,
  type WasmGame,
  type WasmMatch,
} from '../wasm/game';
import { chooseBotDoubleResponse, chooseBotPlay, isBotTurn } from './bot';
import { getFixture, parseFixture } from './fixtures';
import { sanitizeTableIdentity } from './identity';
import { cloneHistory, lastTurnRecord, type HistoryRecord } from './history';
import { DEFAULT_WHITE_NAME, defaultBlackName, sanitizeStoredName } from './names';
import { applyMoveToPosition, formatDice, isHit, resultKindLabel, sameMove, moveToken } from './notation';
import { SAVE_VERSION, type SaveExtras, type SaveFile } from './save';
import { seedForGame } from './seed';
import type { Settings } from './settings';
import type {
  BotDifficulty,
  GameMode,
  GameOverReason,
  GameResult,
  MatchOutcome,
  MatchScore,
  Move,
  OpeningRoll,
  Phase,
  Player,
  Position,
  ReplayFrame,
  TurnReview,
} from './types';

/** Who initiated an action: the human at this device, or the local bot. */
export type Actor = 'player' | 'bot';

export type BotAction = 'roll' | 'move' | 'pass' | 'offer' | 'accept' | 'decline';

/** Undo history is bounded; each entry is a pair of op-log snapshots. */
const MAX_UNDO = 80;

/** Everything the HUD needs, rebuilt after every mutation. */
export interface TableView {
  position: Position;
  phase: Phase;
  legalMoves: Move[];
  result: GameResult | null;
  canOfferDouble: boolean;
  hasLegalMove: boolean;
  match: MatchScore;
  matchOver: boolean;
  matchWinner: Player | null;
  gameOverReason: GameOverReason | null;
  /** Last rolled pair (kept while moving / after the turn). */
  lastRoll: [number, number] | null;
  diceNonce: number;
  turns: HistoryRecord[];
  canUndo: boolean;
  gameNumber: number;
  mode: GameMode;
  target: number;
  turnNo: number;
  botTurn: boolean;
  /** "Single game" | "Gammon" | "Backgammon" once the game is over. */
  resultKind: string | null;
  /** QA fixture id when started with `?fixture=` (labelled in the HUD). */
  fixture: string | null;
  /** Captured display names for the two sides (white = ivory, black = ebony). */
  whiteName: string;
  blackName: string;
  /**
   * Stable per-game ledger key (docs/phase1-sovereign.md §2.1): derived from
   * the match seed + the game's index, so it is identical across undo/redo and
   * across save/restore, and changes on Next game or a new match in the table.
   */
  gameKey: string;
  /** Captured identities (profile/opponent ids); null for Guest/legacy. */
  whiteProfileId: string | null;
  blackProfileId: string | null;
  blackBotId: string | null;
  /** True while this game is the Crawford game (cube disabled). */
  crawfordGame?: boolean;
  /** Computer strength for this table. */
  botLevel?: BotDifficulty;
  /** Optional post-game review of completed turns (session-local). */
  review?: TurnReview[];
}

interface TurnStart {
  turnNo: number;
  player: Player;
  position: Position;
  plays: Move[][];
}

interface UndoEntry {
  actor: Actor;
  gameSnapshot: string;
  matchSnapshot: string;
  turns: HistoryRecord[];
  turnNo: number;
  moveCount: number;
  gameNumber: number;
  seedCursor: number;
  lastRoll: [number, number] | null;
  diceNonce: number;
  gameOverReason: GameOverReason | null;
  resultApplied: boolean;
  reviews: TurnReview[];
  turnStart: TurnStart | null;
  turnMoves: Move[];
}

export interface CreateOptions {
  mode: GameMode;
  target: number;
  /** Base seed for the match; game 1 uses it directly. */
  seed: string;
  /** Crawford rule for the match (default true, standard match play). */
  crawford?: boolean;
  /** Optional Jacoby scoring rule (default false). */
  jacoby?: boolean;
  /** Computer strength (default easy). */
  botLevel?: BotDifficulty;
  /** Optional QA fixture id: every game starts from that near-end position. */
  fixture?: string | null;
  /**
   * Display names captured when this table starts (from local profiles /
   * computer opponents). Defaults keep the persona labels for direct URLs.
   */
  whiteName?: string;
  blackName?: string;
  /** Identities captured at table start (null for Guest/legacy starts). */
  whiteProfileId?: string | null;
  blackProfileId?: string | null;
  blackBotId?: string | null;
}

function isMatchOver(match: MatchScore): boolean {
  return match.score[0] >= match.target || match.score[1] >= match.target;
}

function matchWinnerOf(match: MatchScore): Player | null {
  if (!isMatchOver(match)) {
    return null;
  }
  return match.score[0] >= match.score[1] ? 'white' : 'black';
}

/** Resolve the winner of a finished match: the side that reached the target. */
export function matchWinner(match: MatchScore): Player | null {
  return matchWinnerOf(match);
}

export function isMatchComplete(match: MatchScore): boolean {
  return isMatchOver(match);
}

/** New game from the initial position, or from a QA fixture when one is set. */
function cloneTurnStart(start: TurnStart): TurnStart {
  return {
    turnNo: start.turnNo,
    player: start.player,
    position: { ...start.position, points: [...start.position.points], bar: [...start.position.bar], off: [...start.position.off], cube: { ...start.position.cube } },
    plays: start.plays.map((play) => play.map((move) => ({ ...move, from: { ...move.from }, to: { ...move.to } }))),
  };
}

function applyMovesToPosition(start: Position, moves: readonly Move[]): Position {
  let current = start;
  for (const move of moves) current = applyMoveToPosition(current, move);
  return current;
}

function createGameForFixture(
  fixtureId: string | null,
  seed: string,
  rules: { crawford: boolean; jacoby: boolean },
): WasmGame {
  const fixture = getFixture(fixtureId);
  if (fixture === null) {
    return newGame(seed, rules);
  }
  return gameFromPosition(JSON.stringify(fixture.position), seed, rules);
}

/**
 * The local game controller. Owns the wasm Game + Match, the undo stack and
 * the HUD view; React reads it through `useSyncExternalStore`.
 */
export class TableController {
  private game: WasmGame;
  private match: WasmMatch;
  private readonly mode: GameMode;
  private readonly seedBase: string;
  private readonly fixture: string | null;
  private readonly whiteName: string;
  private readonly blackName: string;
  private readonly whiteProfileId: string | null;
  private readonly blackProfileId: string | null;
  private readonly blackBotId: string | null;
  private readonly botLevel: BotDifficulty;
  private seedCursor: number;
  private gameNumber: number;
  private turnNo: number;
  private moveCount: number;
  private turns: HistoryRecord[];
  private lastRoll: [number, number] | null;
  private diceNonce: number;
  private gameOverReason: GameOverReason | null;
  private resultApplied: boolean;
  private reviews: TurnReview[];
  private turnStart: TurnStart | null;
  private turnMoves: Move[];
  private undoStack: UndoEntry[];
  private view: TableView;
  private readonly listeners: Set<() => void>;

  private constructor(args: {
    game: WasmGame;
    match: WasmMatch;
    mode: GameMode;
    seedBase: string;
    fixture: string | null;
    whiteName: string;
    blackName: string;
    whiteProfileId: string | null;
    blackProfileId: string | null;
    blackBotId: string | null;
    botLevel?: BotDifficulty;
    reviews?: TurnReview[];
    seedCursor: number;
    gameNumber: number;
    turnNo: number;
    moveCount: number;
    turns: HistoryRecord[];
    lastRoll: [number, number] | null;
    diceNonce: number;
    gameOverReason: GameOverReason | null;
    resultApplied: boolean;
  }) {
    this.game = args.game;
    this.match = args.match;
    this.mode = args.mode;
    this.seedBase = args.seedBase;
    this.fixture = args.fixture;
    this.whiteName = args.whiteName;
    this.blackName = args.blackName;
    this.whiteProfileId = args.whiteProfileId;
    this.blackProfileId = args.blackProfileId;
    this.blackBotId = args.blackBotId;
    this.botLevel = args.botLevel ?? 'easy';
    this.seedCursor = args.seedCursor;
    this.gameNumber = args.gameNumber;
    this.turnNo = args.turnNo;
    this.moveCount = args.moveCount;
    this.turns = args.turns;
    this.lastRoll = args.lastRoll;
    this.diceNonce = args.diceNonce;
    this.gameOverReason = args.gameOverReason;
    this.resultApplied = args.resultApplied;
    this.reviews = args.reviews !== undefined ? args.reviews.map((review) => ({ ...review })) : [];
    this.turnStart = null;
    this.turnMoves = [];
    this.undoStack = [];
    this.listeners = new Set();
    this.view = this.buildView();
  }

  /** Start a new match with a fresh opening-roll game. */
  static create(options: CreateOptions): TableController {
    const target = Math.max(1, Math.floor(options.target));
    const crawford = options.crawford ?? true;
    const jacoby = options.jacoby ?? false;
    const botLevel = options.botLevel ?? 'easy';
    const match = newMatch(target, { crawford, jacoby });
    const seed = seedForGame(options.seed, 0);
    const fixture = parseFixture(options.fixture ?? null);
    const whiteName = sanitizeStoredName(options.whiteName, DEFAULT_WHITE_NAME);
    const blackName = sanitizeStoredName(options.blackName, defaultBlackName(options.mode));
    const identity = sanitizeTableIdentity(options, options.mode);
    let game: WasmGame;
    try {
      // The first game of a match is never the Crawford game.
      game = createGameForFixture(fixture, seed, { crawford: false, jacoby });
    } catch (error) {
      match.free();
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    return new TableController({
      game,
      match,
      mode: options.mode,
      seedBase: options.seed,
      fixture,
      whiteName,
      blackName,
      whiteProfileId: identity.whiteProfileId,
      blackProfileId: identity.blackProfileId,
      blackBotId: identity.blackBotId,
      botLevel,
      seedCursor: 1,
      gameNumber: 1,
      turnNo: 0,
      moveCount: 0,
      turns: [],
      lastRoll: null,
      diceNonce: 0,
      gameOverReason: null,
      resultApplied: false,
    });
  }

  /**
   * Restore a saved match. The wasm op-log replay verifies the snapshots; if
   * either restore fails this throws and the caller falls back to a fresh game.
   */
  static restore(save: SaveFile): TableController {
    const game = gameFromSnapshot(save.gameSnapshot);
    let match: WasmMatch;
    try {
      match = matchFromSnapshot(save.matchSnapshot);
    } catch (error) {
      game.free();
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    try {
      const phase = JSON.parse(game.phase()) as Phase;
      const turns = save.history;
      let maxTurnNo = 0;
      for (const record of turns) {
        if (record.kind === 'turn') {
          maxTurnNo = Math.max(maxTurnNo, record.no);
        }
      }
      return new TableController({
        game,
        match,
        mode: save.mode,
        seedBase: save.extras.seedBase,
        fixture: save.extras.fixture,
        whiteName: save.extras.whiteName,
        blackName: save.extras.blackName,
        whiteProfileId: save.extras.whiteProfileId,
        blackProfileId: save.extras.blackProfileId,
        blackBotId: save.extras.blackBotId,
        botLevel: save.extras.botLevel ?? 'easy',
        reviews: save.extras.reviews,
        seedCursor: Math.max(1, save.extras.seedCursor),
        gameNumber: Math.max(1, save.extras.gameNumber),
        turnNo: Math.max(save.extras.turnNo, maxTurnNo),
        moveCount: save.extras.moveCount,
        turns: cloneHistory(turns),
        lastRoll: save.extras.lastRoll,
        diceNonce: save.extras.diceNonce,
        gameOverReason: save.extras.gameOverReason,
        // Invariant: a saved game that is GameOver already had its result
        // applied to the match when the action was autosaved.
        resultApplied: phase.kind === 'gameover',
      });
    } catch (error) {
      game.free();
      match.free();
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
  }

  getView = (): TableView => this.view;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Release the wasm objects (called when a session is replaced/unmounted). */
  dispose(): void {
    try {
      this.game.free();
      this.match.free();
    } catch {
      // Already freed; nothing to do.
    }
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- reads

  private readPosition(): Position {
    return JSON.parse(this.game.position()) as Position;
  }

  private readPhase(): Phase {
    return JSON.parse(this.game.phase()) as Phase;
  }

  private readLegalMoves(): Move[] {
    return JSON.parse(this.game.legal_next_moves()) as Move[];
  }

  private readLegalPlays(): Move[][] {
    return (JSON.parse(this.game.legal_plays()) as { moves: Move[] }[]).map((play) => play.moves);
  }

  private readResult(): GameResult | null {
    const parsed = JSON.parse(this.game.result()) as GameResult | null;
    return parsed !== null && typeof parsed === 'object' && (parsed.winner === 'white' || parsed.winner === 'black')
      ? parsed
      : null;
  }

  private readMatch(): MatchScore {
    return JSON.parse(this.match.score()) as MatchScore;
  }

  private buildView(): TableView {
    const position = this.readPosition();
    const phase = this.readPhase();
    const legalMoves = this.readLegalMoves();
    const result = this.readResult();
    const match = this.readMatch();
    const matchOver = isMatchOver(match);
    const botTurn = isBotTurn({
      mode: this.mode,
      phase: phase.kind,
      toMove: position.to_move,
      gameOver: phase.kind === 'gameover',
    });
    return {
      position,
      phase,
      legalMoves,
      result,
      canOfferDouble: this.game.can_offer_double(),
      hasLegalMove: this.game.has_legal_move(),
      match,
      matchOver,
      matchWinner: matchWinnerOf(match),
      gameOverReason: this.gameOverReason,
      lastRoll: this.lastRoll,
      diceNonce: this.diceNonce,
      turns: cloneHistory(this.turns),
      canUndo: this.undoStack.length > 0,
      gameNumber: this.gameNumber,
      mode: this.mode,
      target: match.target,
      turnNo: this.turnNo,
      botTurn,
      resultKind: result ? resultKindLabel(result.points, position.cube.value) : null,
      fixture: this.fixture,
      whiteName: this.whiteName,
      blackName: this.blackName,
      gameKey: this.gameKey(),
      whiteProfileId: this.whiteProfileId,
      blackProfileId: this.blackProfileId,
      blackBotId: this.blackBotId,
      crawfordGame: this.game.crawford(),
      botLevel: this.botLevel,
      review: this.reviews.map((review) => ({ ...review })),
    };
  }

  /**
   * Stable id for the game currently in play. The seed base + game index
   * (`seedCursor - 1`, because the cursor points at the *next* game's index)
   * survive undo/redo and save/restore; they change on Next game and on a new
   * match in the same table (the seed cursor keeps advancing across matches).
   */
  private gameKey(): string {
    return `${this.seedBase}-${Math.max(0, this.seedCursor - 1)}`;
  }

  /** Display name for a side, captured for the lifetime of this table. */
  private nameOf(player: Player): string {
    return player === 'white' ? this.whiteName : this.blackName;
  }

  private emit(): void {
    this.view = this.buildView();
    for (const listener of this.listeners) {
      listener();
    }
  }

  // ------------------------------------------------------------ snapshots

  private captureUndo(actor: Actor): UndoEntry {
    return {
      actor,
      gameSnapshot: this.game.snapshot(),
      matchSnapshot: this.match.snapshot(),
      turns: cloneHistory(this.turns),
      turnNo: this.turnNo,
      moveCount: this.moveCount,
      gameNumber: this.gameNumber,
      seedCursor: this.seedCursor,
      lastRoll: this.lastRoll ? ([...this.lastRoll] as [number, number]) : null,
      diceNonce: this.diceNonce,
      gameOverReason: this.gameOverReason,
      resultApplied: this.resultApplied,
      reviews: this.reviews.map((review) => ({ ...review })),
      turnStart: this.turnStart === null ? null : cloneTurnStart(this.turnStart),
      turnMoves: this.turnMoves.map((move) => ({ ...move })),
    };
  }

  /** Replace both wasm objects + UI metadata from an undo entry. */
  private restoreUndoEntry(entry: UndoEntry): void {
    const nextGame = gameFromSnapshot(entry.gameSnapshot);
    let nextMatch: WasmMatch;
    try {
      nextMatch = matchFromSnapshot(entry.matchSnapshot);
    } catch (error) {
      nextGame.free();
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    this.game.free();
    this.match.free();
    this.game = nextGame;
    this.match = nextMatch;
    this.turns = cloneHistory(entry.turns);
    this.turnNo = entry.turnNo;
    this.moveCount = entry.moveCount;
    this.gameNumber = entry.gameNumber;
    this.seedCursor = entry.seedCursor;
    this.lastRoll = entry.lastRoll ? ([...entry.lastRoll] as [number, number]) : null;
    this.diceNonce = entry.diceNonce;
    this.gameOverReason = entry.gameOverReason;
    this.resultApplied = entry.resultApplied;
    this.reviews = entry.reviews.map((review) => ({ ...review }));
    this.turnStart = entry.turnStart === null ? null : cloneTurnStart(entry.turnStart);
    this.turnMoves = entry.turnMoves.map((move) => ({ ...move }));
  }

  /** Capture the start position/legal plays of a turn for later review. */
  private beginTurnAnalysis(): void {
    if (this.readPhase().kind !== 'moving') {
      this.turnStart = null;
      this.turnMoves = [];
      return;
    }
    const position = this.readPosition();
    this.turnStart = {
      turnNo: this.turnNo,
      player: position.to_move,
      position,
      plays: this.readLegalPlays(),
    };
    this.turnMoves = [];
  }

  /** Score a completed turn against the engine's preferred play. */
  private finishTurnAnalysis(): void {
    const start = this.turnStart;
    const actualMoves = this.turnMoves;
    this.turnStart = null;
    this.turnMoves = [];
    if (start === null || actualMoves.length === 0) return;
    const best = chooseBotPlayWithWasm(start.position, start.plays, start.player, 'hard');
    if (best === null || best.length === 0) return;
    const actualAfter = applyMovesToPosition(start.position, actualMoves);
    const bestAfter = applyMovesToPosition(start.position, best);
    const actualScore = evaluatePosition(actualAfter, start.player, 'hard');
    const bestScore = evaluatePosition(bestAfter, start.player, 'hard');
    const loss = Math.max(0, bestScore - actualScore);
    this.reviews.push({
      turnNo: start.turnNo,
      player: start.player,
      actual: this.tokensFor(start.position, actualMoves),
      best: this.tokensFor(start.position, best),
      loss: Math.round(loss * 10) / 10,
      blunder: loss >= 8,
    });
  }

  private tokensFor(start: Position, moves: readonly Move[]): string {
    let current = start;
    const tokens: string[] = [];
    for (const move of moves) {
      tokens.push(moveToken(move, isHit(current, move)));
      current = applyMoveToPosition(current, move);
    }
    return tokens.join(' ');
  }

  /** Replay the finished game's operation log, starting with the initial frame. */
  replay(): ReplayFrame[] {
    if (this.readPhase().kind !== 'gameover') return [];
    return replayGame(this.game.snapshot());
  }

  /** Best play for the current turn (engine Hard), without changing state. */
  hint(): string | null {
    if (this.readPhase().kind !== 'moving') return null;
    const position = this.readPosition();
    const best = chooseBotPlayWithWasm(position, this.readLegalPlays(), position.to_move, 'hard');
    if (best === null || best.length === 0) return null;
    return this.tokensFor(position, best);
  }

  /**
   * Run one mutating action with an undo snapshot captured first. On any
   * exception the snapshot is restored so the table can never be left in a
   * half-applied state.
   */
  private mutate(actor: Actor, action: () => void): void {
    let entry: UndoEntry;
    try {
      entry = this.captureUndo(actor);
    } catch (error) {
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX_UNDO) {
      this.undoStack.shift();
    }
    try {
      action();
      this.settleResult();
    } catch (error) {
      this.undoStack.pop();
      try {
        this.restoreUndoEntry(entry);
      } catch {
        // If even the snapshot cannot be restored the engine is unchanged
        // unless the action partially applied; surface the original error.
      }
      this.view = this.buildView();
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    this.emit();
  }

  /**
   * When the game just finished, apply its result to the match exactly once.
   * Undo restores the pre-action match snapshot, so a replayed ending is
   * scored once again — never twice.
   */
  private settleResult(): void {
    const phase = this.readPhase();
    if (phase.kind !== 'gameover') {
      this.resultApplied = false;
      return;
    }
    if (this.resultApplied) {
      return;
    }
    const result = this.readResult();
    if (result === null) {
      return;
    }
    const outcome = JSON.parse(this.match.apply_game(JSON.stringify(result))) as MatchOutcome;
    this.resultApplied = true;
    const after = this.readMatch();
    const over = outcome.over || isMatchOver(after);
    const winner = result.winner;
    const name = this.nameOf(winner);
    const reason = this.gameOverReason;
    if (reason === 'decline') {
      if (over) {
        this.turns.push({
          kind: 'event',
          tone: 'match',
          player: winner,
          text: `${name} wins the match, ${after.score[0]}–${after.score[1]}`,
        });
      }
      return;
    }
    if (over) {
      this.turns.push({
        kind: 'event',
        tone: 'match',
        player: winner,
        text: `${name} wins the match, ${after.score[0]}–${after.score[1]}`,
      });
      return;
    }
    const kind = resultKindLabel(result.points, this.readPosition().cube.value).toLowerCase();
    this.turns.push({
      kind: 'event',
      tone: 'game',
      player: winner,
      text: `${name} wins ${result.points} point${result.points === 1 ? '' : 's'} · ${kind} · Match ${after.score[0]}–${after.score[1]}`,
    });
  }

  // ------------------------------------------------------------- history

  private appendToken(mover: Player, token: string): void {
    const turn = lastTurnRecord(this.turns);
    if (turn !== null && turn.player === mover) {
      turn.tokens.push(token);
      return;
    }
    this.turnNo += 1;
    this.turns.push({
      kind: 'turn',
      no: this.turnNo,
      player: mover,
      dice: null,
      tokens: [token],
      opening: false,
    });
  }

  // ------------------------------------------------------------- actions

  /** Opening roll: both roll one die; the higher roller plays both. */
  rollOpening(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'openingroll') {
      return;
    }
    this.mutate(actor, () => {
      const opening = JSON.parse(this.game.roll_opening()) as OpeningRoll;
      const dice: [number, number] = [opening.dice[0], opening.dice[1]];
      this.lastRoll = dice;
      this.diceNonce += 1;
      this.turnNo += 1;
      this.gameOverReason = null;
      this.turns.push({
        kind: 'turn',
        no: this.turnNo,
        player: opening.first,
        dice,
        tokens: [],
        opening: true,
        note: 'Opening roll',
      });
      this.beginTurnAnalysis();
    });
  }

  /** Roll the turn's dice (PreRoll -> Moving). */
  roll(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'preroll') {
      return;
    }
    if (this.mode === 'computer' && actor === 'player' && this.readPosition().to_move === 'black') {
      return; // the bot rolls its own turn
    }
    this.mutate(actor, () => {
      const mover = this.readPosition().to_move;
      this.game.roll();
      const remaining = this.readPhase().dice_remaining ?? [];
      const dice: [number, number] = [remaining[0] ?? 0, remaining[1] ?? 0];
      this.lastRoll = dice;
      this.diceNonce += 1;
      this.turnNo += 1;
      this.turns.push({
        kind: 'turn',
        no: this.turnNo,
        player: mover,
        dice,
        tokens: [],
        opening: false,
      });
      this.beginTurnAnalysis();
    });
  }

  /** Apply one offered legal move. Returns false when the move was not legal. */
  move(candidate: Move, actor: Actor = 'player'): boolean {
    if (this.readPhase().kind !== 'moving') {
      return false;
    }
    const before = this.readPosition();
    const match = this.readLegalMoves().find((move) => sameMove(move, candidate));
    if (match === undefined) {
      return false;
    }
    if (this.mode === 'computer' && actor === 'player' && before.to_move === 'black') {
      return false;
    }
    const hit = isHit(before, match);
    const token = moveToken(match, hit);
    this.mutate(actor, () => {
      this.game.apply_move(JSON.stringify(match));
      this.appendToken(before.to_move, token);
      this.moveCount += 1;
      this.turnMoves.push(match);
      if (this.readPhase().kind === 'gameover') {
        this.gameOverReason = 'bearoff';
      }
      if (this.readPhase().kind !== 'moving') {
        this.finishTurnAnalysis();
      }
    });
    return true;
  }

  /** Pass the turn when the rolled dice allow no legal move. */
  pass(actor: Actor = 'player'): void {
    const phase = this.readPhase();
    if (phase.kind !== 'moving' || this.readLegalMoves().length > 0) {
      return;
    }
    const mover = this.readPosition().to_move;
    if (this.mode === 'computer' && actor === 'player' && mover === 'black') {
      return;
    }
    this.mutate(actor, () => {
      this.game.pass_turn();
      this.turnStart = null;
      this.turnMoves = [];
      const turn = lastTurnRecord(this.turns);
      if (turn !== null && turn.player === mover) {
        turn.note = 'No legal move — passed';
      } else {
        this.turnNo += 1;
        this.turns.push({
          kind: 'turn',
          no: this.turnNo,
          player: mover,
          dice: this.lastRoll ? ([...this.lastRoll] as [number, number]) : null,
          tokens: [],
          opening: false,
          note: 'No legal move — passed',
        });
      }
    });
  }

  /** Offer a double (PreRoll only, before rolling). */
  offerDouble(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'preroll' || !this.game.can_offer_double()) {
      return;
    }
    const offerer = this.readPosition().to_move;
    if (this.mode === 'computer') {
      // The human acts only for white; Medium/Hard may offer for black.
      if (actor === 'bot' ? offerer !== 'black' : offerer !== 'white') return;
    }
    this.mutate(actor, () => {
      this.game.offer_double();
      const after = this.readPosition();
      this.turns.push({
        kind: 'event',
        tone: 'cube',
        player: offerer,
        text: `${this.nameOf(offerer)} offers a double to ${after.cube.value * 2}`,
      });
    });
  }

  /** The opponent accepts the double. */
  acceptDouble(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'cubeoffered') {
      return;
    }
    this.mutate(actor, () => {
      this.game.accept_double();
      const after = this.readPosition();
      const owner = after.cube.owner;
      const ownerName = owner ? this.nameOf(owner) : 'The taker';
      this.turns.push({
        kind: 'event',
        tone: 'cube',
        text: `${ownerName} accepts the double — cube at ${after.cube.value}, owned by ${ownerName}`,
      });
    });
  }

  /** The opponent declines the double: the offerer wins at the pre-double value. */
  declineDouble(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'cubeoffered') {
      return;
    }
    this.mutate(actor, () => {
      const offerer = this.readPosition().to_move;
      const decliner: Player = offerer === 'white' ? 'black' : 'white';
      this.game.decline_double();
      this.gameOverReason = 'decline';
      const result = this.readResult();
      const points = result?.points ?? this.readPosition().cube.value;
      this.turns.push({
        kind: 'event',
        tone: 'cube',
        player: decliner,
        text: `${this.nameOf(decliner)} declines — ${this.nameOf(offerer)} wins ${points} point${points === 1 ? '' : 's'}`,
      });
    });
  }

  /** Start the next game, or a fresh match when the current match is over. */
  nextGame(actor: Actor = 'player'): void {
    if (this.readPhase().kind !== 'gameover') {
      return;
    }
    const matchNow = this.readMatch();
    const over = isMatchOver(matchNow);
    this.mutate(actor, () => {
      if (over) {
        const fresh = newMatch(matchNow.target, {
          crawford: matchNow.crawford_enabled ?? true,
          jacoby: matchNow.jacoby ?? false,
        });
        this.match.free();
        this.match = fresh;
        this.turns = [];
        this.turnNo = 0;
        this.gameNumber = 0;
        this.resultApplied = false;
        this.gameOverReason = null;
      }
      const rulesNow = this.readMatch();
      const seed = seedForGame(this.seedBase, this.seedCursor);
      this.seedCursor += 1;
      const next = createGameForFixture(this.fixture, seed, {
        crawford: rulesNow.crawford_game ?? false,
        jacoby: rulesNow.jacoby ?? false,
      });
      this.game.free();
      this.game = next;
      this.gameNumber += 1;
      this.lastRoll = null;
      this.gameOverReason = null;
      this.reviews = [];
      this.turnStart = null;
      this.turnMoves = [];
      if (this.gameNumber > 1) {
        this.turns.push({
          kind: 'event',
          tone: 'info',
          text: `Game ${this.gameNumber} begins`,
        });
      }
    });
  }

  /** Undo. Hotseat: one action. Computer mode: your last action + its replies. */
  undo(): boolean {
    if (this.undoStack.length === 0) {
      return false;
    }
    let entry = this.undoStack.pop() as UndoEntry;
    while (this.mode === 'computer' && entry.actor !== 'player' && this.undoStack.length > 0) {
      entry = this.undoStack.pop() as UndoEntry;
    }
    try {
      this.restoreUndoEntry(entry);
    } catch (error) {
      throw new Error(wasmErrorMessage(error), { cause: error });
    }
    this.emit();
    return true;
  }

  /**
   * Perform the next automatic action for the local computer, if it is its
   * turn. Returns what it did (for HUD sound/status) or null.
   */
  botAct(): BotAction | null {
    if (this.mode !== 'computer') {
      return null;
    }
    const position = this.readPosition();
    const phase = this.readPhase();
    const bot: Player = 'black';

    if (phase.kind === 'cubeoffered' && position.to_move === 'white') {
      const doubled = position.cube.value * 2;
      const accept =
        this.botLevel === 'easy'
          ? chooseBotDoubleResponse(position, bot, doubled) === 'accept'
          : botShouldTakeDouble(position, bot, this.botLevel, doubled);
      if (accept) {
        this.acceptDouble('bot');
        return 'accept';
      }
      this.declineDouble('bot');
      return 'decline';
    }

    if (position.to_move !== bot) {
      return null;
    }
    if (phase.kind === 'preroll') {
      // Medium/Hard can offer before rolling; Easy keeps the original
      // never-offers behaviour.
      if (this.botLevel !== 'easy' && this.game.can_offer_double() && botShouldOfferDouble(position, bot, this.botLevel)) {
        this.offerDouble('bot');
        return 'offer';
      }
      this.roll('bot');
      return 'roll';
    }
    if (phase.kind === 'moving') {
      const legal = this.readLegalMoves();
      if (legal.length === 0) {
        this.pass('bot');
        return 'pass';
      }
      const plays = this.readLegalPlays();
      const play =
        this.botLevel === 'easy'
          ? chooseBotPlay(plays, position, bot, this.seedBase, this.moveCount * 97 + this.turnNo * 13 + 1)
          : chooseBotPlayWithWasm(position, plays, bot, this.botLevel);
      const first = play !== null && play.length > 0 ? play[0] : legal[0];
      return this.move(first, 'bot') ? 'move' : null;
    }
    return null;
  }

  /** Serialize the whole session for autosave / resume. */
  toSave(settings: Settings): SaveFile {
    const match = this.readMatch();
    const extras: SaveExtras = {
      turnNo: this.turnNo,
      moveCount: this.moveCount,
      gameNumber: this.gameNumber,
      seedBase: this.seedBase,
      seedCursor: this.seedCursor,
      lastRoll: this.lastRoll,
      diceNonce: this.diceNonce,
      gameOverReason: this.gameOverReason,
      fixture: this.fixture,
      whiteName: this.whiteName,
      blackName: this.blackName,
      whiteProfileId: this.whiteProfileId,
      blackProfileId: this.blackProfileId,
      blackBotId: this.blackBotId,
      botLevel: this.botLevel,
      reviews: this.reviews.map((review) => ({ ...review })),
    };
    return {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      gameSnapshot: this.game.snapshot(),
      matchSnapshot: this.match.snapshot(),
      target: match.target,
      mode: this.mode,
      history: cloneHistory(this.turns),
      settings,
      extras,
    };
  }

  /** One-line description of a last-roll pair, for tests/debug labels. */
  static describeDice(dice: [number, number] | null): string {
    return dice === null ? '—' : formatDice(dice);
  }
}
