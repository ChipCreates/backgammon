//! `Player` and helpers (engine-architecture §2.2).
//!
//! Two distinct indexings exist; do not conflate them:
//! - Point indexing is player-independent: the 0-based array index of point
//!   `p` is `p - 1` (a free helper, NOT a `Player` method).
//! - Bar/off indexing is colour-indexed: `Position::bar`/`off` are
//!   `[white, black]`, so [`Player::index`] selects the slot.

/// The two sides. White moves 24→1; Black moves 1→24 (docs/rules.md §1).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Player {
    White,
    Black,
}

impl Player {
    /// The other side.
    pub fn opponent(self) -> Player {
        match self {
            Player::White => Player::Black,
            Player::Black => Player::White,
        }
    }

    /// -1 for White (moves 24→1), +1 for Black (moves 1→24).
    pub fn direction(self) -> i8 {
        match self {
            Player::White => -1,
            Player::Black => 1,
        }
    }

    /// True if `point` (1..=24) is in this player's home board:
    /// White 1..=6, Black 19..=24 (docs/rules.md §1).
    pub fn is_home(self, point: u8) -> bool {
        match self {
            Player::White => (1..=6).contains(&point),
            Player::Black => (19..=24).contains(&point),
        }
    }

    /// Array index into the `bar`/`off` `[white, black]` arrays:
    /// White = 0, Black = 1. Used ONLY for bar/off, never for points.
    pub fn index(self) -> usize {
        match self {
            Player::White => 0,
            Player::Black => 1,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opponent_is_an_involution() {
        for p in [Player::White, Player::Black] {
            assert_eq!(p.opponent().opponent(), p);
            assert_ne!(p.opponent(), p);
        }
    }

    #[test]
    fn directions_are_pinned() {
        assert_eq!(Player::White.direction(), -1);
        assert_eq!(Player::Black.direction(), 1);
    }

    #[test]
    fn home_boards_are_pinned() {
        // White home: points 1..=6; Black home: points 19..=24.
        for p in 1..=6u8 {
            assert!(Player::White.is_home(p));
            assert!(!Player::Black.is_home(p));
        }
        for p in 19..=24u8 {
            assert!(Player::Black.is_home(p));
            assert!(!Player::White.is_home(p));
        }
        for p in 7..=18u8 {
            assert!(!Player::White.is_home(p));
            assert!(!Player::Black.is_home(p));
        }
    }

    #[test]
    fn bar_off_index_is_pinned() {
        assert_eq!(Player::White.index(), 0);
        assert_eq!(Player::Black.index(), 1);
    }
}
