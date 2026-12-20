//! Deterministic local bot evaluation and search.
//!
//! The UI's Easy level keeps the original TS pip/blot heuristic. Medium uses
//! the richer static evaluator below at 1-ply; Hard adds a 2-ply expectimax
//! over the opponent's 21 possible next rolls (bounded to the top candidate
//! plays). No RNG is used: a position/play list always produces the same move.
//! The evaluator is a transparent material/position heuristic, not a rollout
//! or neural network; README/About must not claim more than that.

use crate::generate::Play;
use crate::generate::{apply_play, legal_plays};
use crate::player::Player;
use crate::position::Position;
use crate::score::{finished_winner, game_points};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BotLevel {
    Easy,
    Medium,
    Hard,
}

impl BotLevel {
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "easy" => Some(Self::Easy),
            "medium" => Some(Self::Medium),
            "hard" => Some(Self::Hard),
            _ => None,
        }
    }
}

fn own_count(value: i8, player: Player) -> i32 {
    i32::from(match player {
        Player::White => value.max(0),
        Player::Black => (-value).max(0),
    })
}

fn pip_count(pos: &Position, player: Player) -> i32 {
    let mut pips = 0;
    for (i, &v) in pos.points.iter().enumerate() {
        let point = (i + 1) as i32;
        let dist = match player {
            Player::White => point,
            Player::Black => 25 - point,
        };
        pips += own_count(v, player) * dist;
    }
    pips += i32::from(pos.bar[player.index()]) * 25;
    pips
}

fn blot_count(pos: &Position, player: Player) -> i32 {
    pos.points
        .iter()
        .filter(|&&v| match player {
            Player::White => v == 1,
            Player::Black => v == -1,
        })
        .count() as i32
}

/// Number of made points (2+ own checkers) in a player's home board.
fn home_points(pos: &Position, player: Player) -> i32 {
    let (start, end) = match player {
        Player::White => (1usize, 6usize),
        Player::Black => (19usize, 24usize),
    };
    pos.points[start - 1..end]
        .iter()
        .filter(|&&v| own_count(v, player) >= 2)
        .count() as i32
}

fn terminal_value(pos: &Position, bot: Player) -> Option<f64> {
    let winner = finished_winner(pos)?;
    let points = f64::from(game_points(pos, winner));
    Some(if winner == bot {
        10_000.0 + points * 10.0
    } else {
        -10_000.0 - points * 10.0
    })
}

/// Static heuristic for `bot` (higher is better). Exposed for hints/analysis.
/// Symmetric by construction: `evaluate(pos, white)` and `evaluate(pos, black)`
/// are negatives for non-terminal positions.
#[must_use]
pub fn evaluate(pos: &Position, bot: Player, level: BotLevel) -> f64 {
    if let Some(terminal) = terminal_value(pos, bot) {
        return terminal;
    }
    let opp = bot.opponent();
    let own_pips = pip_count(pos, bot);
    let opp_pips = pip_count(pos, opp);
    let own_blots = blot_count(pos, bot);
    let opp_blots = blot_count(pos, opp);
    let own_bar = i32::from(pos.bar[bot.index()]);
    let opp_bar = i32::from(pos.bar[opp.index()]);

    if level == BotLevel::Easy {
        // Symmetric rank heuristic; the TS UI's Easy bot keeps its own
        // pip/blot/jitter implementation. This engine variant is only for
        // deterministic bench matches.
        return f64::from(opp_pips - own_pips) - f64::from(own_blots) * 3.0
            + f64::from(opp_blots) * 3.0;
    }

    let own_home = home_points(pos, bot);
    let opp_home = home_points(pos, opp);
    // Pip count is the backbone; bars and blots are expensive; made home
    // points matter most once the race is on. Every term is antisymmetric
    // (own vs opponent), so the evaluation is zero-sum and color-symmetric.
    f64::from(opp_pips - own_pips) - f64::from(own_bar) * 18.0 + f64::from(opp_bar) * 18.0
        - f64::from(own_blots) * 4.5
        + f64::from(opp_blots) * 4.5
        + f64::from(own_home) * 4.0
        - f64::from(opp_home) * 4.0
}

fn after_play(pos: &Position, play: &Play, next_to_move: Player) -> Position {
    let mut next = apply_play(pos, play);
    next.to_move = next_to_move;
    next
}

/// Expected value for `bot` after an opponent's best reply, averaged over all
/// 36 ordered two-die rolls (21 distinct outcomes; non-doubles weighted 2).
fn expectimax_after(after: &Position, bot: Player) -> f64 {
    if terminal_value(after, bot).is_some() {
        return evaluate(after, bot, BotLevel::Medium);
    }
    let mut total = 0.0;
    let mut weight = 0.0;
    for d1 in 1..=6u8 {
        for d2 in d1..=6u8 {
            let w = if d1 == d2 { 1.0 } else { 2.0 };
            let replies = legal_plays(after, [d1, d2]);
            let mut opponent_best = f64::NEG_INFINITY;
            for reply in &replies {
                let next = after_play(after, reply, bot);
                let value = evaluate(&next, bot, BotLevel::Medium);
                if value > opponent_best {
                    opponent_best = value;
                }
            }
            if opponent_best.is_finite() {
                total += w * opponent_best;
                weight += w;
            }
        }
    }
    if weight == 0.0 {
        0.0
    } else {
        total / weight
    }
}

const HARD_CANDIDATE_LIMIT: usize = 8;

/// Pick a play from the engine's maximal legal plays. Empty plays are ignored
/// (the caller handles a no-legal-move pass).
#[must_use]
pub fn choose_play(pos: &Position, plays: &[Play], bot: Player, level: BotLevel) -> Option<Play> {
    let mut candidates: Vec<(usize, Position, f64)> = plays
        .iter()
        .enumerate()
        .filter(|(_, play)| !play.moves.is_empty())
        .map(|(index, play)| {
            let after = after_play(pos, play, bot.opponent());
            let score = evaluate(&after, bot, level);
            (index, after, score)
        })
        .collect();
    if candidates.is_empty() {
        return None;
    }

    if level != BotLevel::Hard {
        return candidates
            .iter()
            .max_by(|a, b| a.2.total_cmp(&b.2))
            .map(|(index, _, _)| plays[*index].clone());
    }

    // Hard: rank all plays with the static evaluator, then spend the 2-ply
    // opponent-roll expectation only on the top candidates. This keeps the
    // local search bounded and deterministic.
    candidates.sort_by(|a, b| b.2.total_cmp(&a.2));
    candidates.truncate(HARD_CANDIDATE_LIMIT);
    let mut best: Option<(usize, f64)> = None;
    for (index, after, static_score) in candidates {
        let value = if terminal_value(&after, bot).is_some() {
            static_score
        } else {
            expectimax_after(&after, bot)
        };
        if best.is_none_or(|(_, current)| value > current) {
            best = Some((index, value));
        }
    }
    best.map(|(index, _)| plays[index].clone())
}

/// Heuristic cube offer policy for Medium/Hard. Never used by Easy (which keeps
/// its original no-offer behaviour), and the caller must still check
/// `Game::can_offer_double` (ownership/cap/Crawford).
#[must_use]
pub fn should_offer_double(pos: &Position, bot: Player, level: BotLevel) -> bool {
    match level {
        BotLevel::Easy => false,
        BotLevel::Medium => evaluate(pos, bot, level) >= 24.0,
        BotLevel::Hard => evaluate(pos, bot, level) >= 19.0,
    }
}

/// Heuristic take/pass policy for Medium/Hard. `doubled_value` is the cube
/// value the bot would be playing at if it accepts. Easy keeps the old TS
/// pip-count response.
#[must_use]
pub fn should_take_double(
    pos: &Position,
    bot: Player,
    level: BotLevel,
    doubled_value: u16,
) -> bool {
    match level {
        BotLevel::Easy => true,
        BotLevel::Medium | BotLevel::Hard => {
            let stake = f64::from(doubled_value.max(2)).log2();
            let threshold = -(20.0 + stake * 4.0);
            evaluate(pos, bot, level) >= threshold
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::generate::legal_plays;
    use crate::position::Cube;

    fn position(points: [i8; 24], bar: [i8; 2], off: [i8; 2], to_move: Player) -> Position {
        Position {
            points,
            bar,
            off,
            cube: Cube {
                value: 1,
                owner: None,
            },
            to_move,
        }
    }

    #[test]
    fn parse_levels() {
        assert_eq!(BotLevel::parse("easy"), Some(BotLevel::Easy));
        assert_eq!(BotLevel::parse("medium"), Some(BotLevel::Medium));
        assert_eq!(BotLevel::parse("hard"), Some(BotLevel::Hard));
        assert_eq!(BotLevel::parse("grandmaster"), None);
    }

    #[test]
    fn evaluation_is_symmetric_and_prefers_being_ahead() {
        let p = Position::initial();
        let white = evaluate(&p, Player::White, BotLevel::Medium);
        let black = evaluate(&p, Player::Black, BotLevel::Medium);
        assert!((white + black).abs() < 1e-9);
        let mut ahead = Position::initial();
        ahead.points = [0i8; 24];
        ahead.points[5] = 15; // white on point 6: 90 pips
        ahead.points[17] = -15; // black on point 18: 105 pips
        assert!(evaluate(&ahead, Player::White, BotLevel::Medium) > white);
    }

    #[test]
    fn medium_chooses_the_higher_evaluated_play_deterministically() {
        let p = Position::initial();
        let plays = legal_plays(&p, [5, 3]);
        let first = choose_play(&p, &plays, Player::White, BotLevel::Medium);
        let second = choose_play(&p, &plays, Player::White, BotLevel::Medium);
        assert_eq!(first, second);
        assert!(first.is_some());
    }

    #[test]
    fn hard_returns_a_legal_play() {
        let p = Position::initial();
        let plays = legal_plays(&p, [6, 1]);
        let chosen = choose_play(&p, &plays, Player::White, BotLevel::Hard).expect("a play");
        assert!(plays.contains(&chosen));
    }

    #[test]
    fn empty_play_is_ignored() {
        let p = Position::initial();
        let empty = Play { moves: Vec::new() };
        assert_eq!(
            choose_play(&p, &[empty], Player::White, BotLevel::Medium),
            None
        );
    }

    #[test]
    fn cube_policy_is_conservative_and_level_aware() {
        let p = position(
            {
                let mut pts = [0i8; 24];
                pts[23] = 15;
                pts[0] = -15;
                pts
            },
            [0, 0],
            [0, 0],
            Player::White,
        );
        assert!(!should_offer_double(&p, Player::White, BotLevel::Easy));
        assert!(!should_offer_double(&p, Player::White, BotLevel::Medium));
        assert!(should_take_double(&p, Player::White, BotLevel::Medium, 2));

        let mut ahead = p;
        ahead.points = [0i8; 24];
        ahead.points[0] = 15; // white all on point 1 (15 pips away)
        ahead.points[12] = -15; // black all on point 13 (180 pips away)
        ahead.off = [0, 0];
        assert!(should_offer_double(&ahead, Player::White, BotLevel::Medium));
    }
}
