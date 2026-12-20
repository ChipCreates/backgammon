//! Bot-vs-bot match benchmark (fixed seed set, deterministic).
//!
//! Usage: cargo run -p bg-core --example bot_matches -- [matches=12] [target=5]
//! Each pairing plays both color assignments for every seed. The reported
//! percentage is the first-listed level's match win rate.

use bg_core::{
    choose_bot_play, should_offer_double, should_take_double, BotLevel, Game, GameOptions, Match,
    MatchOutcome, Phase, Player,
};

fn parse_level(index: usize) -> BotLevel {
    match index {
        0 => BotLevel::Easy,
        1 => BotLevel::Medium,
        _ => BotLevel::Hard,
    }
}

fn play_game(seed: u64, target: u16, levels: [BotLevel; 2]) -> (Player, u16) {
    let mut match_state = Match::new(target);
    loop {
        let crawford = match_state.crawford;
        let jacoby = match_state.options.jacoby;
        let mut game = Game::new_with_options(
            seed.wrapping_add(
                u64::from(match_state.score[0]) * 1_000_003 + u64::from(match_state.score[1]) * 7,
            ),
            GameOptions { crawford, jacoby },
        );
        let mut guard = 0u64;
        loop {
            guard += 1;
            assert!(guard < 2_000_000, "bot game did not finish");
            match game.phase() {
                Phase::OpeningRoll => {
                    game.roll_opening();
                }
                Phase::PreRoll => {
                    let pos = game.position();
                    let player = pos.to_move;
                    let level = levels[player.index()];
                    if game.can_offer_double() && should_offer_double(&pos, player, level) {
                        game.offer_double();
                    } else {
                        game.roll();
                    }
                }
                Phase::CubeOffered => {
                    let pos = game.position();
                    let taker = pos.to_move.opponent();
                    let doubled = pos.cube.value * 2;
                    if should_take_double(&pos, taker, levels[taker.index()], doubled) {
                        game.accept_double();
                    } else {
                        game.decline_double();
                    }
                }
                Phase::Moving { .. } => {
                    let pos = game.position();
                    let player = pos.to_move;
                    let plays = game.legal_plays();
                    match choose_bot_play(&pos, &plays, player, levels[player.index()]) {
                        Some(play) => game.apply_play(&play),
                        None => game.pass_turn(),
                    }
                }
                Phase::GameOver => {
                    let result = game.result().expect("game result");
                    let outcome = match_state.apply_game(&result);
                    if let MatchOutcome::Over(_) = outcome {
                        return (result.winner, match_state.score[0] + match_state.score[1]);
                    }
                    break; // next game in the match
                }
            }
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let matches: usize = args.first().and_then(|s| s.parse().ok()).unwrap_or(12);
    let target: u16 = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(5);
    println!("level vs level, {matches} matches each, to {target} points, seeds 1..{matches}");
    for (a, b) in [(0usize, 1usize), (1, 2), (0, 2)] {
        let level_a = parse_level(a);
        let level_b = parse_level(b);
        let mut wins_a = 0usize;
        let mut total_matches = 0usize;
        for seed in 1..=matches as u64 {
            for swap in [false, true] {
                let levels = if swap {
                    [level_b, level_a]
                } else {
                    [level_a, level_b]
                };
                let (winner, _) = play_game(seed, target, levels);
                let a_is_white = !swap;
                let a_won = (winner == Player::White) == a_is_white;
                if a_won {
                    wins_a += 1;
                }
                total_matches += 1;
            }
        }
        let pct = if total_matches == 0 {
            0.0
        } else {
            100.0 * wins_a as f64 / total_matches as f64
        };
        println!("{level_a:?} vs {level_b:?}: {wins_a}/{total_matches} ({pct:.1}%)");
    }
}
