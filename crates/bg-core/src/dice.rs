//! Dice: uniform draws from the game RNG (rules.md §5; ADR 0013).
//!
//! ADR 0013 pins the draw mechanics as part of the determinism contract:
//! rejection sampling (never modulo), and a fixed draw order — the opening
//! roll draws WHITE's die first, then BLACK's; a turn roll draws die 1, then
//! die 2; re-rolls follow the same white-then-black order. The fast engine,
//! the brute enumerator, and replays must all agree.

use crate::rng::Xoshiro256ss;

/// Rejection threshold (ADR 0013): 2^64 is not a multiple of 6
/// (`2^64 mod 6 = 4`), so the top 4 draws are rejected: `x >= u64::MAX - 3`
/// (u64::MAX = 2^64 - 1; 2^64 itself does not fit in a u64). The accepted
/// count, `2^64 - 4`, is divisible by 6, so `x % 6` is uniform.
const REJECT_ABOVE: u64 = u64::MAX - 3;

/// Draw one uniform die, 1..=6.
///
/// Rejection sampling: draws `>= u64::MAX - 3` are discarded and redrawn
/// (probability 4/2^64 per draw). The accepted remainder is uniform, so
/// `(x % 6) + 1` is uniform over 1..=6. Never modulo the raw draw without
/// rejection — that would bias the low faces.
pub fn roll_die(rng: &mut Xoshiro256ss) -> u8 {
    loop {
        let x = rng.next_u64();
        if x < REJECT_ABOVE {
            return (x % 6 + 1) as u8;
        }
    }
}

/// Roll the two dice for a turn: die 1, then die 2 (ADR 0013 draw order).
///
/// The opening roll (§9) uses the same helper with the same pinned order:
/// the first draw is WHITE's die, the second is BLACK's.
pub fn roll_pair(rng: &mut Xoshiro256ss) -> [u8; 2] {
    [roll_die(rng), roll_die(rng)]
}

/// True when the roll is a double (rules.md §5: a double carries FOUR
/// applications of the same value).
pub fn is_double(dice: [u8; 2]) -> bool {
    dice[0] == dice[1]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rolls_are_in_one_to_six() {
        let mut rng = Xoshiro256ss::new(12345);
        for _ in 0..10_000 {
            let d = roll_die(&mut rng);
            assert!((1..=6).contains(&d), "die out of range: {d}");
        }
    }

    #[test]
    fn faces_are_roughly_uniform() {
        // Catches a broken mapping (wrong modulus / off-by-one). Modulo bias
        // from the rejection window itself is ~4/2^64 and undetectable here;
        // the arithmetic is pinned by `rejection_threshold_is_divisible`.
        let mut rng = Xoshiro256ss::new(777);
        let n = 60_000u32;
        let mut counts = [0u32; 7];
        for _ in 0..n {
            counts[roll_die(&mut rng) as usize] += 1;
        }
        // Expected n/6 = 10_000, sigma ~91; +-1_000 is ~11 sigma, and still
        // tight enough to reject a %5 (12_000/face) or %7 (8_571/face) bug.
        for (face, &count) in counts.iter().enumerate().skip(1) {
            assert!(
                count > n / 6 - 1_000 && count < n / 6 + 1_000,
                "face {face} drew {count} of {n}"
            );
        }
    }

    #[test]
    fn same_seed_produces_identical_rolls() {
        let mut a = Xoshiro256ss::new(42);
        let mut b = Xoshiro256ss::new(42);
        let seq_a: Vec<[u8; 2]> = (0..500).map(|_| roll_pair(&mut a)).collect();
        let seq_b: Vec<[u8; 2]> = (0..500).map(|_| roll_pair(&mut b)).collect();
        assert_eq!(seq_a, seq_b);
    }

    #[test]
    fn rejection_threshold_is_divisible() {
        // Accepted draws are 0..=u64::MAX-4, i.e. 2^64 - 4 values (ADR 0013).
        // 2^64 mod 6 = 4, so the accepted count is a multiple of 6 and
        // x % 6 is uniform. Computed in u128 because 2^64 overflows u64.
        let accepted = u128::from(u64::MAX) + 1 - 4;
        assert_eq!(accepted % 6, 0);
        // The rejected window is exactly the top 4 draws.
        assert_eq!(u128::from(u64::MAX) + 1 - u128::from(REJECT_ABOVE), 4);
    }

    #[test]
    fn is_double_detects_doubles() {
        assert!(is_double([3, 3]));
        assert!(is_double([6, 6]));
        assert!(!is_double([3, 4]));
        assert!(!is_double([6, 1]));
    }
}
