//! Game state machine (engine-architecture §6; rules.md §7, §8, §9).
//!
//! One [`Game`] is a single game; [`Match`] owns scores and the target
//! across games. A game does not know the match target and does not mutate
//! scores: a finished game yields a [`GameResult`], and the Match applies it.
//!
//! Phases (engine-architecture §6):
//!
//! - `OpeningRoll` — both sides roll one die (§9); the higher roller goes
//!   first and plays BOTH dice. The transition to `Moving` is DIRECT (never
//!   through `PreRoll`), which makes "no cube offer on the opening roll"
//!   structural rather than a check.
//! - `PreRoll` — cube may be offered; dice NOT yet rolled (§7).
//! - `CubeOffered` — awaiting accept/decline; explicit entry points only.
//! - `Moving { dice_remaining }` — dice rolled; the mover is playing them.
//! - `GameOver` — a side bore off all 15 (§8) or the cube was declined (§7).
//!
//! No-legal-move handling (ADR 0014): the engine exposes [`Game::
//! has_legal_move`] and [`Game::pass_turn`]; the UI layer decides the policy
//! (human: show the dice and require a click to pass; AI: auto-pass).
//!
//! RNG (ADR 0013): the game's stream is `Xoshiro256ss` seeded from the game
//! seed; dice use rejection sampling with the pinned draw order. AI rollouts
//! must NOT clone this live state — they use a stream derived from
//! (seed, counter); see ADR 0013.

use crate::dice::roll_pair;
use crate::generate::{apply_move, legal_next_moves, legal_plays_remaining, DiceRemaining, Play};
use crate::moves::Move;
use crate::player::Player;
use crate::position::Position;
use crate::rng::Xoshiro256ss;
use crate::score::{finished_winner, game_points_with_jacoby};

/// Phase of a game (engine-architecture §6).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    /// Both sides roll one die; the higher roller goes first and plays both
    /// (§9). Re-rolls happen inside [`Game::roll_opening`].
    OpeningRoll,
    /// Cube may be offered; dice NOT yet rolled (§7).
    PreRoll,
    /// A double is on the table; awaiting accept/decline (§7).
    CubeOffered,
    /// Dice are rolled; the mover is playing them (§5).
    Moving { dice_remaining: DiceRemaining },
    /// A side has borne off all 15 (§8), or the cube was declined (§7).
    GameOver,
}

/// The outcome of a finished game (engine-architecture §6). `points` already
/// includes the cube value and any gammon/backgammon multiplier (score.rs).
/// The Match, not the Game, applies it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct GameResult {
    pub winner: Player,
    pub points: u16,
}

/// Per-game rule options. Defaults preserve the classic engine behaviour
/// (doubling allowed, gammons scored normally); the app opts into match rules
/// explicitly per table.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct GameOptions {
    /// Crawford game: doubling is disabled for this game.
    pub crawford: bool,
    /// Jacoby: gammons/backgammons count as a single game until the cube has
    /// been turned (accepted). The cube remains available.
    pub jacoby: bool,
}

/// Per-match rule options.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct MatchOptions {
    /// Play the Crawford game after a player first reaches one point short of
    /// the target (standard match play).
    pub crawford: bool,
    /// Jacoby scoring option for games in this match.
    pub jacoby: bool,
}

impl Default for MatchOptions {
    /// Standard match play: Crawford on, Jacoby off.
    fn default() -> Self {
        Self {
            crawford: true,
            jacoby: false,
        }
    }
}

/// Opening-roll outcome (§9): the higher roller goes first and plays BOTH
/// dice just rolled (e.g. 6 vs 3 -> play 6-3), never the higher die twice.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct OpeningRoll {
    pub first: Player,
    /// The two dice just rolled, higher first — the pair the winner plays.
    pub dice: [u8; 2],
}

/// Resolve an opening roll from the two drawn dice (WHITE's die first, then
/// BLACK's — ADR 0013 draw order). `None` on a tie: the roll is void and
/// both sides re-roll (§9), so the first turn is never a double.
#[must_use]
pub fn resolve_opening(white_die: u8, black_die: u8) -> Option<OpeningRoll> {
    if white_die == black_die {
        return None;
    }
    let (first, dice) = if white_die > black_die {
        (Player::White, [white_die, black_die])
    } else {
        (Player::Black, [black_die, white_die])
    };
    Some(OpeningRoll { first, dice })
}

/// §7 cube legality, independent of game phase: may `pos.to_move` offer a
/// double in the pre-roll window?
///
/// - Ownership: while the cube is centered (value 1, unowned) EITHER player
///   may offer the first double; once a double is accepted the acceptor owns
///   it, and only the owner may double again (redouble).
/// - Cap: the owner of a 64 cube may not double (ADR 0010 — this spec's
///   labelled variant; real backgammon has no cap). A cube at 64 is always
///   owned (64 only arises via an accepted double), so the value test
///   covers the whole cap.
///
/// Timing ("before the roll", at most once per turn) is a phase/state-
/// machine concern, enforced by [`Game::can_offer_double`]; corpus cases
/// with `dice: null` are pre-roll snapshots and use this function directly.
#[must_use]
pub fn double_allowed(pos: &Position) -> bool {
    if pos.cube.value >= 64 {
        return false;
    }
    match pos.cube.owner {
        None => true,
        Some(owner) => owner == pos.to_move,
    }
}

/// One game (engine-architecture §6). Fully deterministic: the seed alone
/// determines every roll; replay = same seed + same inputs.
pub struct Game {
    pos: Position,
    /// The GAME's RNG stream. AI rollouts must NOT clone this live state
    /// (a clone would see the exact dice the game rolls next, and draws the
    /// rollout consumes would shift the game's stream); rollouts use a
    /// stream derived from (seed, counter) — ADR 0013.
    rng: Xoshiro256ss,
    seed: u64,
    phase: Phase,
    /// §7: a double may be offered at most once per turn. Reset at every
    /// turn boundary (see `end_turn`).
    double_offered_this_turn: bool,
    options: GameOptions,
    result: Option<GameResult>,
}

impl Game {
    /// A new game from the initial position (§2), starting at the opening
    /// roll (§9).
    #[must_use]
    pub fn new(seed: u64) -> Self {
        Self::new_with_options(seed, GameOptions::default())
    }

    /// A new game from the initial position with explicit rule options.
    #[must_use]
    pub fn new_with_options(seed: u64, options: GameOptions) -> Self {
        Self {
            pos: Position::initial(),
            rng: Xoshiro256ss::new(seed),
            seed,
            phase: Phase::OpeningRoll,
            double_offered_this_turn: false,
            options,
            result: None,
        }
    }

    /// Resume a game from an arbitrary position (save/load, corpus tests).
    /// Starts in `PreRoll`: the cube window is open, dice are not rolled.
    /// Panics if the position is invalid.
    #[must_use]
    pub fn with_position(pos: Position, seed: u64) -> Self {
        Self::with_position_with_options(pos, seed, GameOptions::default())
    }

    /// Resume a game with explicit rule options (Crawford/Jacoby).
    #[must_use]
    pub fn with_position_with_options(pos: Position, seed: u64, options: GameOptions) -> Self {
        let validation = pos.validate();
        assert!(
            validation.is_ok(),
            "with_position: invalid position: {validation:?}"
        );
        Self {
            pos,
            rng: Xoshiro256ss::new(seed),
            seed,
            phase: Phase::PreRoll,
            double_offered_this_turn: false,
            options,
            result: None,
        }
    }

    /// The rule options that govern this game.
    #[must_use]
    pub fn options(&self) -> GameOptions {
        self.options
    }

    /// Current phase.
    #[must_use]
    pub fn phase(&self) -> Phase {
        self.phase
    }

    /// Current position.
    #[must_use]
    pub fn position(&self) -> Position {
        self.pos
    }

    /// The game seed.
    #[must_use]
    pub fn seed(&self) -> u64 {
        self.seed
    }

    /// The result of a finished game, if any.
    #[must_use]
    pub fn result(&self) -> Option<GameResult> {
        self.result
    }

    /// Perform the opening roll (§9): draw WHITE's die, then BLACK's (ADR
    /// 0013); re-roll — consuming further draws — until they differ. The
    /// higher roller goes first and plays BOTH dice; the phase moves
    /// DIRECTLY to `Moving`, never through `PreRoll` (engine-architecture
    /// §6), so no cube offer can occur on the opening roll.
    ///
    /// Panics outside the `OpeningRoll` phase.
    pub fn roll_opening(&mut self) -> OpeningRoll {
        assert_eq!(
            self.phase,
            Phase::OpeningRoll,
            "roll_opening: game is not in the OpeningRoll phase"
        );
        let opening = loop {
            let [white_die, black_die] = roll_pair(&mut self.rng);
            if let Some(o) = resolve_opening(white_die, black_die) {
                break o;
            }
        };
        self.pos.to_move = opening.first;
        self.phase = Phase::Moving {
            dice_remaining: DiceRemaining::from_roll(opening.dice),
        };
        opening
    }

    /// §7: may the player to move offer a double right now?
    ///
    /// Timing: only before the roll (`PreRoll` phase), at most once per turn.
    /// Ownership and cap: [`double_allowed`].
    #[must_use]
    pub fn can_offer_double(&self) -> bool {
        self.phase == Phase::PreRoll
            && !self.options.crawford
            && !self.double_offered_this_turn
            && double_allowed(&self.pos)
    }

    /// Place the cube on the table (§7). Panics when [`Game::can_offer_double`]
    /// is false — callers check first. The phase moves to `CubeOffered`; the
    /// once-per-turn limit is now structural (offering again requires
    /// `PreRoll`, which `CubeOffered` is not).
    pub fn offer_double(&mut self) {
        assert!(
            self.can_offer_double(),
            "offer_double: not allowed in this state (§7)"
        );
        self.phase = Phase::CubeOffered;
        self.double_offered_this_turn = true;
    }

    /// The opponent accepts (§7): the cube value doubles and the ACCEPTOR
    /// becomes its owner; the offerer plays the turn's dice at the new value.
    /// Returns to `PreRoll` (the offerer still must roll); no further offer
    /// is possible this turn (§7 once-per-turn). Panics outside `CubeOffered`.
    pub fn accept_double(&mut self) {
        assert_eq!(
            self.phase,
            Phase::CubeOffered,
            "accept_double: no cube is on the table"
        );
        // The offerer is `to_move` (unchanged while CubeOffered); the
        // acceptor is the opponent and becomes the owner (§7).
        self.pos.cube.owner = Some(self.pos.to_move.opponent());
        // offer_double gated the cap (ADR 0010), so the value is <= 32
        // here and the doubling cannot overflow u16.
        self.pos.cube.value *= 2;
        self.phase = Phase::PreRoll;
    }

    /// The opponent declines (§7): the game ends immediately and the
    /// OFFERING player wins a single game at the PRE-DOUBLE cube value
    /// (multiplier 1, no gammon check — score.rs module docs). Panics
    /// outside `CubeOffered`.
    pub fn decline_double(&mut self) {
        assert_eq!(
            self.phase,
            Phase::CubeOffered,
            "decline_double: no cube is on the table"
        );
        let offerer = self.pos.to_move;
        // Pre-double: the value has not doubled yet (that happens on accept).
        self.result = Some(GameResult {
            winner: offerer,
            points: self.pos.cube.value,
        });
        self.phase = Phase::GameOver;
    }

    /// Roll the turn's dice (§5): `PreRoll` -> `Moving`. Draws die 1, then
    /// die 2 (ADR 0013). Panics outside `PreRoll` — the cube window is
    /// closed once dice are rolled (§7 timing is structural via the phase).
    pub fn roll(&mut self) {
        assert_eq!(
            self.phase,
            Phase::PreRoll,
            "roll: game is not in the PreRoll phase"
        );
        let dice = roll_pair(&mut self.rng);
        self.phase = Phase::Moving {
            dice_remaining: DiceRemaining::from_roll(dice),
        };
    }

    /// Every legal play for the dice rolled this turn (§4.2, §5), or empty
    /// outside `Moving`. Mid-turn this is generated over the dice still
    /// unplayed ([`legal_plays_remaining`]).
    #[must_use]
    pub fn legal_plays(&self) -> Vec<Play> {
        match self.phase {
            Phase::Moving { dice_remaining } => legal_plays_remaining(&self.pos, &dice_remaining),
            _ => Vec::new(),
        }
    }

    /// §4.3 turn-state API: moves offered right now — exactly those
    /// extendable to a maximal play given the dice still unplayed. Empty
    /// outside `Moving` or when nothing is legal (§5.3).
    #[must_use]
    pub fn legal_next_moves(&self) -> Vec<Move> {
        match self.phase {
            Phase::Moving { dice_remaining } => legal_next_moves(&self.pos, &dice_remaining),
            _ => Vec::new(),
        }
    }

    /// §5.3 / ADR 0014: does the current roll yield any legal move? False
    /// outside `Moving`. The UI layer uses this to decide the pass policy.
    #[must_use]
    pub fn has_legal_move(&self) -> bool {
        !self.legal_next_moves().is_empty()
    }

    /// Apply one offered move (§4.3): validates against [`Game::
    /// legal_next_moves`] (so maximality is structural — a move that cannot
    /// extend to a maximal play is refused), applies it, and consumes one
    /// copy of its die. When no legal move remains for the dice still
    /// unplayed, the turn ends (game-over check, then the next player's
    /// `PreRoll`). Panics on an unoffered move or outside `Moving`.
    pub fn apply_move(&mut self, m: &Move) {
        let (pos, dice_remaining) = match self.phase {
            Phase::Moving { dice_remaining } => (self.pos, dice_remaining),
            _ => panic!("apply_move: game is not in the Moving phase"),
        };
        assert!(
            legal_next_moves(&pos, &dice_remaining).contains(m),
            "apply_move: move {m:?} is not extendable to a maximal play"
        );
        self.pos = apply_move(&pos, m);
        consume_die(self.phase_moving_dice(), m.die);
        if !self.has_legal_move() {
            self.end_turn();
        }
    }

    /// Apply a whole play, move by move through [`Game::apply_move`], so the
    /// same per-move validation and turn-end logic apply. Panics on the
    /// first move that is not offered.
    pub fn apply_play(&mut self, play: &Play) {
        for m in &play.moves {
            self.apply_move(m);
        }
    }

    /// End the turn without moving (§5.3 / ADR 0014). Valid only when the
    /// rolled dice yield no legal move — the engine exposes the mechanism,
    /// the UI layer decides the policy. Panics when a legal move exists
    /// (passing would violate §5) or outside `Moving`.
    pub fn pass_turn(&mut self) {
        assert!(
            matches!(self.phase, Phase::Moving { .. }),
            "pass_turn: game is not in the Moving phase"
        );
        assert!(
            !self.has_legal_move(),
            "pass_turn: a legal move exists — §5.3 passes only when none does"
        );
        self.end_turn();
    }

    /// Borrow the mutable `DiceRemaining` of the `Moving` phase.
    fn phase_moving_dice(&mut self) -> &mut DiceRemaining {
        match self.phase {
            Phase::Moving {
                ref mut dice_remaining,
            } => dice_remaining,
            _ => unreachable!("apply_move validated the Moving phase"),
        }
    }

    /// Turn boundary (engine-architecture §6): game-over check first —
    /// whoever bore off all 15 wins and scores (§8); otherwise the next
    /// player's `PreRoll` (cube window opens, dice not rolled).
    fn end_turn(&mut self) {
        if let Some(winner) = finished_winner(&self.pos) {
            self.result = Some(GameResult {
                winner,
                points: game_points_with_jacoby(&self.pos, winner, self.options.jacoby),
            });
            self.phase = Phase::GameOver;
            return;
        }
        self.pos.to_move = self.pos.to_move.opponent();
        self.phase = Phase::PreRoll;
        self.double_offered_this_turn = false;
    }
}

/// Remove one copy of `die` from the unplayed window of a `DiceRemaining`
/// (first occurrence in roll order). Panics when the die is not unplayed.
fn consume_die(remaining: &mut DiceRemaining, die: u8) {
    let len = usize::from(remaining.len);
    let idx = (0..len).position(|i| remaining.values[i] == die);
    let Some(idx) = idx else {
        panic!("consume_die: die {die} is not among the unplayed dice");
    };
    for i in idx..len - 1 {
        remaining.values[i] = remaining.values[i + 1];
    }
    remaining.len -= 1;
}

/// Match play (rules.md §8): first to N match points. The Match owns scores
/// and the target across games; a finished [`Game`] yields a [`GameResult`]
/// and the Match applies it. Crawford is tracked statefully: the first game
/// after a player reaches `target - 1` is the Crawford game (no doubling),
/// then the cube returns. Jacoby is an optional per-match scoring rule.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Match {
    /// [white, black] match points.
    pub score: [u16; 2],
    /// Play to N (common values 7, 9, 11, 15).
    pub target: u16,
    /// Rule options selected for this match.
    pub options: MatchOptions,
    /// True while the current/next game is the Crawford game.
    pub crawford: bool,
    /// True once the one Crawford game has been played (or was skipped by the
    /// match ending); prevents a second Crawford game at 1-away vs 1-away.
    pub crawford_played: bool,
}

/// Outcome of applying a game result to a match.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MatchOutcome {
    /// The match continues.
    InProgress,
    /// A side reached the target and wins the match.
    Over(Player),
}

impl Match {
    /// A new match: first to `target` points with standard options (Crawford
    /// on, Jacoby off). Panics if `target` is 0.
    #[must_use]
    pub fn new(target: u16) -> Self {
        Self::new_with_options(target, MatchOptions::default())
    }

    /// A new match with explicit Crawford/Jacoby options.
    #[must_use]
    pub fn new_with_options(target: u16, options: MatchOptions) -> Self {
        assert!(target > 0, "Match::new: target must be > 0");
        Self {
            score: [0, 0],
            target,
            options,
            crawford: false,
            crawford_played: false,
        }
    }

    /// Apply a finished game's points to the winner's score (§8) and report
    /// whether the match is over. Points already include the cube value and
    /// any multiplier (score.rs); the cap (ADR 0010) keeps a single game at
    /// most 192 points, and saturation keeps the sum well-defined even for
    /// absurd targets (the match still ends at `>= target`).
    pub fn apply_game(&mut self, result: &GameResult) -> MatchOutcome {
        let was_crawford = self.crawford;
        let idx = result.winner.index();
        self.score[idx] = self.score[idx].saturating_add(result.points);
        if self.score[idx] >= self.target {
            if was_crawford {
                self.crawford_played = true;
            }
            self.crawford = false;
            return MatchOutcome::Over(result.winner);
        }

        if !self.options.crawford {
            self.crawford = false;
            return MatchOutcome::InProgress;
        }
        if was_crawford {
            // The one Crawford game has just been played; the cube returns.
            self.crawford_played = true;
            self.crawford = false;
        } else if !self.crawford_played
            && (self.score[0] == self.target - 1 || self.score[1] == self.target - 1)
        {
            // First time either player reaches one point short: next game is
            // the Crawford game.
            self.crawford = true;
        } else {
            self.crawford = false;
        }
        MatchOutcome::InProgress
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dice::is_double;
    use crate::position::Cube;

    fn pos_with_cube(value: u16, owner: Option<Player>, to_move: Player) -> Position {
        Position {
            points: Position::initial().points,
            bar: [0, 0],
            off: [0, 0],
            cube: Cube { value, owner },
            to_move,
        }
    }

    // --- opening (§9) ---

    #[test]
    fn resolve_opening_higher_wins_and_plays_both() {
        // rules.md §9: 6 vs 3 -> white plays 6-3, not 6-6.
        let o = resolve_opening(6, 3).unwrap();
        assert_eq!(o.first, Player::White);
        assert_eq!(o.dice, [6, 3]);
    }

    #[test]
    fn resolve_opening_black_higher_plays_higher_first() {
        let o = resolve_opening(3, 6).unwrap();
        assert_eq!(o.first, Player::Black);
        assert_eq!(o.dice, [6, 3]);
    }

    #[test]
    fn resolve_opening_tie_is_void() {
        // §9: ties re-roll; the first turn is never a double.
        assert_eq!(resolve_opening(4, 4), None);
        assert_eq!(resolve_opening(1, 1), None);
    }

    #[test]
    fn opening_moves_straight_to_moving() {
        // OpeningRoll -> Moving DIRECTLY, never PreRoll (engine-architecture
        // §6): no cube offer can occur on the opening roll.
        let mut game = Game::new(0);
        assert_eq!(game.phase(), Phase::OpeningRoll);
        let o = game.roll_opening();
        assert_eq!(
            game.phase(),
            Phase::Moving {
                dice_remaining: DiceRemaining::from_roll(o.dice)
            }
        );
        assert_eq!(game.position().to_move, o.first);
        assert!(!game.can_offer_double());
    }

    #[test]
    fn opening_is_deterministic_and_never_a_double() {
        let mut a = Game::new(123);
        let mut b = Game::new(123);
        let oa = a.roll_opening();
        let ob = b.roll_opening();
        assert_eq!(oa, ob);
        assert!(!is_double(oa.dice));
    }

    // --- cube (§7) ---

    #[test]
    fn double_allowed_centered_either_player() {
        // Cube 1, unowned: EITHER player may offer the first double (§7).
        assert!(double_allowed(&pos_with_cube(1, None, Player::White)));
        assert!(double_allowed(&pos_with_cube(1, None, Player::Black)));
    }

    #[test]
    fn double_allowed_owner_only() {
        let pos = pos_with_cube(2, Some(Player::Black), Player::White);
        assert!(!double_allowed(&pos)); // white is not the owner
        let pos = pos_with_cube(2, Some(Player::Black), Player::Black);
        assert!(double_allowed(&pos)); // owner may redouble
    }

    #[test]
    fn double_allowed_cap_at_64() {
        // ADR 0010: the owner of a 64 cube may not double.
        let pos = pos_with_cube(64, Some(Player::White), Player::White);
        assert!(!double_allowed(&pos));
    }

    #[test]
    fn cube_offer_accept_transfers_ownership_and_doubles() {
        let mut game = Game::with_position(pos_with_cube(1, None, Player::White), 7);
        assert!(game.can_offer_double());
        game.offer_double();
        assert_eq!(game.phase(), Phase::CubeOffered);
        assert!(!game.can_offer_double()); // once per turn, structurally
        game.accept_double();
        let pos = game.position();
        assert_eq!(pos.cube.value, 2);
        assert_eq!(pos.cube.owner, Some(Player::Black)); // acceptor owns
        assert_eq!(pos.to_move, Player::White); // offerer still to move
        assert_eq!(game.phase(), Phase::PreRoll);
        assert!(!game.can_offer_double()); // offered once this turn already
        game.roll(); // offerer rolls at the new value
        assert!(matches!(game.phase(), Phase::Moving { .. }));
    }

    #[test]
    fn cube_decline_scores_pre_double_value() {
        // rules.md §7: decline ends the game; the offerer wins a single game
        // at the pre-double cube value (multiplier 1, no gammon check).
        let mut game = Game::with_position(pos_with_cube(2, Some(Player::White), Player::White), 7);
        assert!(game.can_offer_double());
        game.offer_double();
        game.decline_double();
        assert_eq!(game.phase(), Phase::GameOver);
        assert_eq!(
            game.result(),
            Some(GameResult {
                winner: Player::White,
                points: 2
            })
        );
    }

    #[test]
    fn cube_window_closed_after_roll() {
        // §7 timing: the double is offered BEFORE the roll. In Moving the
        // window is closed (structural via the phase).
        let mut game = Game::with_position(Position::initial(), 7);
        game.roll();
        assert!(!game.can_offer_double());
    }

    #[test]
    fn cube_offer_refused_for_non_owner() {
        let mut game = Game::with_position(pos_with_cube(2, Some(Player::Black), Player::White), 7);
        assert!(!game.can_offer_double());
        game.roll(); // must not panic on the cube state
        assert!(matches!(game.phase(), Phase::Moving { .. }));
    }

    // --- turn flow (§5, §6) ---

    #[test]
    fn apply_moves_then_turn_passes_to_opponent() {
        let mut game = Game::with_position(Position::initial(), 7);
        game.roll();
        let plays = game.legal_plays();
        assert!(!plays.is_empty());
        // Play the first canonical play; the turn should end (maximal play
        // exhausts the dice) and pass to the opponent.
        let mover = game.position().to_move;
        let opponent = mover.opponent();
        game.apply_play(&plays[0]);
        assert_eq!(game.phase(), Phase::PreRoll);
        assert_eq!(game.position().to_move, opponent);
    }

    #[test]
    fn apply_move_refuses_unoffered_move() {
        // apply_move validates against legal_next_moves: a move that is not
        // offered (here: a plainly illegal 24->1) panics. Maximality
        // filtering itself is generate.rs's job (phase-3 tests); this pins
        // the state machine's guard.
        let bogus = Move {
            from: crate::moves::Location::Point(24),
            to: crate::moves::Location::Point(1),
            die: 3,
        };
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut g = Game::with_position(Position::initial(), 7);
            g.roll();
            g.apply_move(&bogus);
        }));
        assert!(result.is_err(), "apply_move accepted an unoffered move");
    }

    #[test]
    fn pass_turn_requires_no_legal_move() {
        // ADR 0014: pass_turn is the no-legal-move mechanism; passing while
        // a legal move exists is a violation (§5) and panics.
        let mut game = Game::with_position(Position::initial(), 7);
        game.roll();
        assert!(game.has_legal_move());
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut g = Game::with_position(Position::initial(), 7);
            g.roll();
            g.pass_turn();
        }));
        assert!(result.is_err(), "pass_turn accepted a legal roll");
    }

    #[test]
    fn game_over_scores_the_winner() {
        // White has 14 borne off and one checker on point 1; a die-1
        // bear-off finishes the game. Black has borne off none and sits on
        // 19 (black's OWN home) -> gammon, x2 at cube 1 (score.rs).
        // The roll must be a double 1: with any other roll containing a 1,
        // §5.2 would force the higher die (an oversized bear-off is always
        // legal from point 1), so only (1,1) guarantees the die-1 bear-off
        // is the offered move.
        let mut points = [0i8; 24];
        points[0] = 1; // white: last checker on point 1
        points[18] = -15; // black: all 15 on point 19
        let pos = Position {
            points,
            bar: [0, 0],
            off: [14, 0], // white: 14 borne off + 1 on board = 15
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move: Player::White,
        };
        let mut game = find_game_with_double_one(pos, 7);
        game.apply_move(&Move {
            from: crate::moves::Location::Point(1),
            to: crate::moves::Location::Off,
            die: 1,
        });
        assert_eq!(game.phase(), Phase::GameOver);
        assert_eq!(
            game.result(),
            Some(GameResult {
                winner: Player::White,
                points: 2
            })
        );
    }

    /// Build a game in `Moving` whose roll is the double 1, by seed search
    /// (rejection sampling makes the stream deterministic per seed).
    fn find_game_with_double_one(pos: Position, seed: u64) -> Game {
        for s in seed..seed + 1_000_000 {
            let mut rng = Xoshiro256ss::new(s);
            if crate::dice::roll_die(&mut rng) == 1 && crate::dice::roll_die(&mut rng) == 1 {
                let mut g = Game::with_position(pos, s);
                g.roll();
                if let Phase::Moving { dice_remaining } = g.phase() {
                    if dice_remaining.values[..usize::from(dice_remaining.len)] == [1, 1, 1, 1] {
                        return g;
                    }
                }
            }
        }
        panic!("no seed in range rolls a double 1");
    }

    // --- match (§8) ---

    #[test]
    fn match_applies_points_and_ends_at_target() {
        let mut m = Match::new(5);
        assert_eq!(
            m.apply_game(&GameResult {
                winner: Player::White,
                points: 2
            }),
            MatchOutcome::InProgress
        );
        assert_eq!(
            m.apply_game(&GameResult {
                winner: Player::White,
                points: 4
            }),
            MatchOutcome::Over(Player::White)
        );
        assert_eq!(m.score, [6, 0]);
    }

    // --- Crawford / Jacoby options (B1) ---

    #[test]
    fn crawford_game_disables_doubling() {
        let pos = pos_with_cube(1, None, Player::White);
        let crawford = Game::with_position_with_options(
            pos,
            1,
            GameOptions {
                crawford: true,
                jacoby: false,
            },
        );
        assert!(!crawford.can_offer_double());
        let normal = Game::with_position(pos, 1);
        assert!(normal.can_offer_double());
    }

    #[test]
    fn match_crawford_fires_once_after_reaching_one_away() {
        let mut m = Match::new(5);
        assert!(!m.crawford);
        m.apply_game(&GameResult {
            winner: Player::White,
            points: 3,
        });
        assert_eq!(m.score, [3, 0]);
        assert!(!m.crawford);
        m.apply_game(&GameResult {
            winner: Player::White,
            points: 1,
        });
        assert_eq!(m.score, [4, 0]);
        assert!(m.crawford, "first game after reaching 4 is Crawford");
        assert!(!m.crawford_played);
        m.apply_game(&GameResult {
            winner: Player::Black,
            points: 1,
        });
        assert_eq!(m.score, [4, 1]);
        assert!(!m.crawford, "cube returns after the Crawford game");
        assert!(m.crawford_played);
        m.apply_game(&GameResult {
            winner: Player::Black,
            points: 2,
        });
        assert_eq!(m.score, [4, 3]);
        assert!(!m.crawford, "Crawford does not fire again");
    }

    #[test]
    fn post_crawford_tie_at_score_one_away_is_not_second_crawford() {
        // Build the post-Crawford 4-4 score (match to 5) by hand: the one
        // Crawford game has already been played.
        let mut m = Match::new(5);
        m.score = [4, 4];
        m.crawford = false;
        m.crawford_played = true;
        m.apply_game(&GameResult {
            winner: Player::White,
            points: 1,
        });
        assert_eq!(m.score, [5, 4]);
        assert!(!m.crawford);
    }

    #[test]
    fn crawford_option_can_be_disabled() {
        let mut m = Match::new_with_options(
            5,
            MatchOptions {
                crawford: false,
                jacoby: false,
            },
        );
        m.apply_game(&GameResult {
            winner: Player::White,
            points: 4,
        });
        assert!(!m.crawford, "Crawford disabled keeps the cube available");
    }

    #[test]
    fn jacoby_gammon_counts_single_until_cube_turned() {
        let mut loser_points = [0i8; 24];
        loser_points[18] = -15;
        let unturned = Position {
            points: loser_points,
            bar: [0, 0],
            off: [15, 0],
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move: Player::White,
        };
        assert_eq!(
            crate::score::game_points_with_jacoby(&unturned, Player::White, true),
            1
        );
        assert_eq!(
            crate::score::game_points_with_jacoby(&unturned, Player::White, false),
            2
        );
        let turned = Position {
            cube: Cube {
                value: 2,
                owner: Some(Player::White),
            },
            ..unturned
        };
        assert_eq!(
            crate::score::game_points_with_jacoby(&turned, Player::White, true),
            4
        );
    }

    #[test]
    fn match_black_wins() {
        let mut m = Match::new(3);
        assert_eq!(
            m.apply_game(&GameResult {
                winner: Player::Black,
                points: 3
            }),
            MatchOutcome::Over(Player::Black)
        );
        assert_eq!(m.score, [0, 3]);
    }
}
