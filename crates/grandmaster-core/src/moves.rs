use crate::board::Piece;
use std::fmt;

/// A move in 16 bits: from square, to square and a four-bit kind.
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub struct Move(u16);

const CAPTURE: u16 = 4;
const PROMOTION: u16 = 8;

impl Move {
    /// "No move": a1 to a1 can never be played.
    pub const NONE: Move = Move(0);

    pub const QUIET: u16 = 0;
    pub const DOUBLE_PUSH: u16 = 1;
    pub const CASTLE_KING: u16 = 2;
    pub const CASTLE_QUEEN: u16 = 3;
    pub const CAPTURE: u16 = CAPTURE;
    pub const EN_PASSANT: u16 = 5;

    pub const fn new(from: u8, to: u8, kind: u16) -> Self {
        Self(from as u16 | (to as u16) << 6 | kind << 12)
    }

    pub const fn promoting(from: u8, to: u8, piece: Piece, capture: bool) -> Self {
        let kind =
            PROMOTION + (piece as u16 - Piece::Knight as u16) + if capture { CAPTURE } else { 0 };
        Self::new(from, to, kind)
    }

    pub const fn from(self) -> u8 {
        (self.0 & 63) as u8
    }

    pub const fn to(self) -> u8 {
        (self.0 >> 6 & 63) as u8
    }

    pub const fn kind(self) -> u16 {
        self.0 >> 12
    }

    pub const fn is_capture(self) -> bool {
        self.kind() & CAPTURE != 0
    }

    pub const fn is_castle(self) -> bool {
        matches!(self.kind(), Self::CASTLE_KING | Self::CASTLE_QUEEN)
    }

    pub const fn is_quiet(self) -> bool {
        self.kind() < CAPTURE
    }

    pub const fn promotion(self) -> Option<Piece> {
        if self.kind() & PROMOTION == 0 {
            return None;
        }
        Some(match self.kind() & 3 {
            0 => Piece::Knight,
            1 => Piece::Bishop,
            2 => Piece::Rook,
            _ => Piece::Queen,
        })
    }
}

/// UCI notation: `e2e4`, `e7e8q`.
impl fmt::Display for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", SquareName(self.from()), SquareName(self.to()))?;
        match self.promotion() {
            Some(piece) => write!(f, "{}", piece.letter()),
            None => Ok(()),
        }
    }
}

impl fmt::Debug for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

pub struct SquareName(pub u8);

impl fmt::Display for SquareName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}{}",
            (b'a' + self.0 % 8) as char,
            (b'1' + self.0 / 8) as char
        )
    }
}

pub fn parse_square(text: &str) -> Option<u8> {
    match text.as_bytes() {
        [file @ b'a'..=b'h', rank @ b'1'..=b'8'] => Some((rank - b'1') * 8 + file - b'a'),
        _ => None,
    }
}

/// A move list on the stack. No legal position has more than 218 moves.
pub struct MoveList {
    moves: [Move; 256],
    len: usize,
}

impl Default for MoveList {
    fn default() -> Self {
        Self {
            moves: [Move::NONE; 256],
            len: 0,
        }
    }
}

impl MoveList {
    pub fn push(&mut self, m: Move) {
        self.moves[self.len] = m;
        self.len += 1;
    }
}

impl std::ops::Deref for MoveList {
    type Target = [Move];
    fn deref(&self) -> &[Move] {
        &self.moves[..self.len]
    }
}

impl std::ops::DerefMut for MoveList {
    fn deref_mut(&mut self) -> &mut [Move] {
        &mut self.moves[..self.len]
    }
}
