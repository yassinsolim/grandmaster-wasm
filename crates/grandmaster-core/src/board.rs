//! A position: bitboards plus a mailbox, with hash and piece-square score kept up to date.

use crate::attacks::{self, squares};
use crate::eval::{self, Tapered};
use crate::moves::{Move, SquareName, parse_square};
use crate::zobrist;
use std::fmt;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Color {
    White,
    Black,
}

impl std::ops::Not for Color {
    type Output = Color;
    fn not(self) -> Color {
        match self {
            Color::White => Color::Black,
            Color::Black => Color::White,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[repr(u8)]
pub enum Piece {
    Pawn,
    Knight,
    Bishop,
    Rook,
    Queen,
    King,
}

impl Piece {
    pub const ALL: [Piece; 6] = [
        Piece::Pawn,
        Piece::Knight,
        Piece::Bishop,
        Piece::Rook,
        Piece::Queen,
        Piece::King,
    ];

    pub fn letter(self) -> char {
        ['p', 'n', 'b', 'r', 'q', 'k'][self as usize]
    }

    pub fn from_letter(letter: char) -> Option<Piece> {
        Piece::ALL
            .into_iter()
            .find(|p| p.letter() == letter.to_ascii_lowercase())
    }
}

pub const WHITE_KING_SIDE: u8 = 1;
pub const WHITE_QUEEN_SIDE: u8 = 2;
pub const BLACK_KING_SIDE: u8 = 4;
pub const BLACK_QUEEN_SIDE: u8 = 8;

/// Right, its FEN letter, king square and rook square.
const CASTLES: [(u8, char, u8, u8); 4] = [
    (WHITE_KING_SIDE, 'K', 4, 7),
    (WHITE_QUEEN_SIDE, 'Q', 4, 0),
    (BLACK_KING_SIDE, 'k', 60, 63),
    (BLACK_QUEEN_SIDE, 'q', 60, 56),
];

/// Rights that survive a move from or to each square.
static CASTLING_KEPT: [u8; 64] = {
    let mut kept = [15; 64];
    let mut i = 0;
    while i < 4 {
        kept[CASTLES[i].2 as usize] &= !CASTLES[i].0;
        kept[CASTLES[i].3 as usize] &= !CASTLES[i].0;
        i += 1;
    }
    kept
};

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

#[derive(Clone, Copy)]
pub struct Board {
    pieces: [u64; 6],
    colors: [u64; 2],
    squares: [Option<Piece>; 64],
    turn: Color,
    castling: u8,
    /// Set only when an en passant capture is actually legal, so equal positions hash equally.
    en_passant: Option<u8>,
    halfmove: u16,
    fullmove: u16,
    hash: u64,
    checkers: u64,
    score: Tapered,
    phase: i32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum FenError {
    Placement,
    PieceCount,
    PawnRank,
    Turn,
    Castling,
    EnPassant,
    Clock,
    KingCapturable,
}

impl fmt::Display for FenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            FenError::Placement => "the piece placement is not eight ranks of eight squares",
            FenError::PieceCount => {
                "a side has an impossible set of pieces (one king, at most 16 pieces)"
            }
            FenError::PawnRank => "a pawn stands on the first or last rank",
            FenError::Turn => "the side to move must be \"w\" or \"b\"",
            FenError::Castling => "the castling field must be \"-\" or letters from \"KQkq\"",
            FenError::EnPassant => "the en passant field must be \"-\" or a square",
            FenError::Clock => "the move counters must be numbers",
            FenError::KingCapturable => "the side to move could capture the king",
        })
    }
}

impl std::error::Error for FenError {}

impl Default for Board {
    fn default() -> Self {
        Self::from_fen(START_FEN).expect("the starting position is valid")
    }
}

impl Board {
    /// Parses a FEN. The last four fields may be missing. Castling rights without the king and rook at
    /// home, and en passant squares without a legal capture, are dropped.
    pub fn from_fen(fen: &str) -> Result<Self, FenError> {
        let mut board = Board {
            pieces: [0; 6],
            colors: [0; 2],
            squares: [None; 64],
            turn: Color::White,
            castling: 0,
            en_passant: None,
            halfmove: 0,
            fullmove: 1,
            hash: 0,
            checkers: 0,
            score: Tapered::default(),
            phase: 0,
        };
        let mut fields = fen.split_ascii_whitespace();

        let placement = fields.next().ok_or(FenError::Placement)?;
        let mut ranks = 0;
        for (row, text) in placement.split('/').enumerate() {
            let mut file = 0;
            for c in text.chars() {
                if let Some(empty @ 1..=8) = c.to_digit(10) {
                    file += empty as usize;
                    continue;
                }
                let piece = Piece::from_letter(c).ok_or(FenError::Placement)?;
                if file > 7 || row > 7 {
                    return Err(FenError::Placement);
                }
                let color = if c.is_ascii_uppercase() {
                    Color::White
                } else {
                    Color::Black
                };
                board.put(((7 - row) * 8 + file) as u8, color, piece);
                file += 1;
            }
            if file != 8 {
                return Err(FenError::Placement);
            }
            ranks += 1;
        }
        if ranks != 8 {
            return Err(FenError::Placement);
        }
        for color in [Color::White, Color::Black] {
            let count = |piece| board.of(color, piece).count_ones();
            // Every piece beyond the original set must have been a pawn once.
            let promoted = count(Piece::Queen).saturating_sub(1)
                + count(Piece::Rook).saturating_sub(2)
                + count(Piece::Bishop).saturating_sub(2)
                + count(Piece::Knight).saturating_sub(2);
            if count(Piece::King) != 1 || count(Piece::Pawn) + promoted > 8 {
                return Err(FenError::PieceCount);
            }
        }
        if board.pieces[Piece::Pawn as usize] & 0xff00_0000_0000_00ff != 0 {
            return Err(FenError::PawnRank);
        }

        board.turn = match fields.next().unwrap_or("w") {
            "w" => Color::White,
            "b" => Color::Black,
            _ => return Err(FenError::Turn),
        };
        let castling = fields.next().unwrap_or("-");
        if castling != "-" {
            for c in castling.chars() {
                let &(right, _, king, rook) = CASTLES
                    .iter()
                    .find(|castle| castle.1 == c)
                    .ok_or(FenError::Castling)?;
                let color = if c.is_ascii_uppercase() {
                    Color::White
                } else {
                    Color::Black
                };
                if board.of(color, Piece::King) & 1 << king != 0
                    && board.of(color, Piece::Rook) & 1 << rook != 0
                {
                    board.castling |= right;
                }
            }
        }
        let en_passant = match fields.next().unwrap_or("-") {
            "-" => None,
            name => Some(parse_square(name).ok_or(FenError::EnPassant)?),
        };
        board.halfmove = fields
            .next()
            .unwrap_or("0")
            .parse()
            .map_err(|_| FenError::Clock)?;
        board.fullmove = fields
            .next()
            .unwrap_or("1")
            .parse::<u16>()
            .map_err(|_| FenError::Clock)?
            .max(1);

        if board.attackers(board.king(!board.turn), board.occupied()) & board.color(board.turn) != 0
        {
            return Err(FenError::KingCapturable);
        }
        board.checkers =
            board.attackers(board.king(board.turn), board.occupied()) & board.color(!board.turn);
        if let Some(square) = en_passant {
            let behind = square ^ 8;
            let right_rank = square / 8 == if board.turn == Color::White { 5 } else { 2 };
            if right_rank
                && board.squares[square as usize].is_none()
                && board.of(!board.turn, Piece::Pawn) & 1 << behind != 0
                && board.en_passant_possible(square)
            {
                board.en_passant = en_passant;
            }
        }
        board.hash = board.computed_hash();
        Ok(board)
    }

    pub fn to_fen(&self) -> String {
        let mut fen = String::with_capacity(80);
        for rank in (0..8).rev() {
            let mut empty = 0;
            for file in 0..8 {
                match self.at(rank * 8 + file) {
                    None => empty += 1,
                    Some((color, piece)) => {
                        if empty > 0 {
                            fen.push((b'0' + empty) as char);
                            empty = 0;
                        }
                        let letter = piece.letter();
                        fen.push(if color == Color::White {
                            letter.to_ascii_uppercase()
                        } else {
                            letter
                        });
                    }
                }
            }
            if empty > 0 {
                fen.push((b'0' + empty) as char);
            }
            if rank > 0 {
                fen.push('/');
            }
        }
        fen.push_str(if self.turn == Color::White {
            " w "
        } else {
            " b "
        });
        if self.castling == 0 {
            fen.push('-');
        }
        fen.extend(
            CASTLES
                .iter()
                .filter(|castle| self.castling & castle.0 != 0)
                .map(|castle| castle.1),
        );
        match self.en_passant {
            Some(square) => fen.push_str(&format!(" {}", SquareName(square))),
            None => fen.push_str(" -"),
        }
        fen.push_str(&format!(" {} {}", self.halfmove, self.fullmove));
        fen
    }

    pub fn turn(&self) -> Color {
        self.turn
    }

    pub fn castling(&self) -> u8 {
        self.castling
    }

    pub fn en_passant(&self) -> Option<u8> {
        self.en_passant
    }

    /// Plies since the last capture or pawn move.
    pub fn halfmove(&self) -> u16 {
        self.halfmove
    }

    pub fn fullmove(&self) -> u16 {
        self.fullmove
    }

    pub fn hash(&self) -> u64 {
        self.hash
    }

    /// Enemy pieces giving check to the side to move.
    pub fn checkers(&self) -> u64 {
        self.checkers
    }

    pub fn in_check(&self) -> bool {
        self.checkers != 0
    }

    pub(crate) fn score(&self) -> Tapered {
        self.score
    }

    pub(crate) fn phase(&self) -> i32 {
        self.phase
    }

    pub fn piece_on(&self, square: u8) -> Option<Piece> {
        self.squares[square as usize]
    }

    pub fn at(&self, square: u8) -> Option<(Color, Piece)> {
        let color = if self.colors[0] & 1 << square != 0 {
            Color::White
        } else {
            Color::Black
        };
        self.squares[square as usize].map(|piece| (color, piece))
    }

    pub fn color(&self, color: Color) -> u64 {
        self.colors[color as usize]
    }

    pub fn piece(&self, piece: Piece) -> u64 {
        self.pieces[piece as usize]
    }

    pub fn of(&self, color: Color, piece: Piece) -> u64 {
        self.colors[color as usize] & self.pieces[piece as usize]
    }

    pub fn occupied(&self) -> u64 {
        self.colors[0] | self.colors[1]
    }

    pub fn king(&self, color: Color) -> u8 {
        self.of(color, Piece::King).trailing_zeros() as u8
    }

    /// Whether `color` has anything besides pawns and the king.
    pub fn has_pieces(&self, color: Color) -> bool {
        self.color(color) & !(self.piece(Piece::Pawn) | self.piece(Piece::King)) != 0
    }

    /// Pieces of both colours attacking `square`, given `occupied`.
    pub fn attackers(&self, square: u8, occupied: u64) -> u64 {
        let queens = self.piece(Piece::Queen);
        attacks::pawn(Color::Black, square) & self.of(Color::White, Piece::Pawn)
            | attacks::pawn(Color::White, square) & self.of(Color::Black, Piece::Pawn)
            | attacks::knight(square) & self.piece(Piece::Knight)
            | attacks::king(square) & self.piece(Piece::King)
            | attacks::rook(square, occupied) & (self.piece(Piece::Rook) | queens)
            | attacks::bishop(square, occupied) & (self.piece(Piece::Bishop) | queens)
    }

    /// Whether the pawn on `from` may capture en passant on `to` without exposing its king. Both pawns
    /// leave the board at once, which pin detection alone would miss.
    pub(crate) fn en_passant_safe(&self, from: u8, to: u8) -> bool {
        let captured = 1u64 << (to ^ 8);
        let occupied = self.occupied() ^ 1 << from ^ captured | 1 << to;
        self.attackers(self.king(self.turn), occupied) & self.color(!self.turn) & !captured == 0
    }

    fn en_passant_possible(&self, to: u8) -> bool {
        let pawns = attacks::pawn(!self.turn, to) & self.of(self.turn, Piece::Pawn);
        squares(pawns).any(|from| self.en_passant_safe(from, to))
    }

    fn put(&mut self, square: u8, color: Color, piece: Piece) {
        self.pieces[piece as usize] |= 1 << square;
        self.colors[color as usize] |= 1 << square;
        self.squares[square as usize] = Some(piece);
        self.hash ^= zobrist::piece(color, piece, square);
        self.score += eval::piece_square(color, piece, square);
        self.phase += eval::PHASE[piece as usize];
    }

    fn take(&mut self, square: u8, color: Color, piece: Piece) {
        self.pieces[piece as usize] ^= 1 << square;
        self.colors[color as usize] ^= 1 << square;
        self.squares[square as usize] = None;
        self.hash ^= zobrist::piece(color, piece, square);
        self.score -= eval::piece_square(color, piece, square);
        self.phase -= eval::PHASE[piece as usize];
    }

    /// The position after a legal move.
    pub fn make(&self, m: Move) -> Board {
        let mut next = *self;
        let (us, them) = (self.turn, !self.turn);
        let (from, to) = (m.from(), m.to());
        let piece = self.squares[from as usize].expect("a legal move starts on a piece");

        next.halfmove = if piece == Piece::Pawn || m.is_capture() {
            0
        } else {
            self.halfmove.saturating_add(1)
        };
        next.fullmove = self.fullmove.saturating_add(us as u16);

        if m.is_capture() {
            let square = if m.kind() == Move::EN_PASSANT {
                to ^ 8
            } else {
                to
            };
            let captured = self.squares[square as usize].expect("a capture takes a piece");
            next.take(square, them, captured);
        }
        next.take(from, us, piece);
        next.put(to, us, m.promotion().unwrap_or(piece));
        match m.kind() {
            Move::CASTLE_KING => {
                next.take(to + 1, us, Piece::Rook);
                next.put(to - 1, us, Piece::Rook);
            }
            Move::CASTLE_QUEEN => {
                next.take(to - 2, us, Piece::Rook);
                next.put(to + 1, us, Piece::Rook);
            }
            _ => {}
        }

        next.castling &= CASTLING_KEPT[from as usize] & CASTLING_KEPT[to as usize];
        next.pass_turn();
        if m.kind() == Move::DOUBLE_PUSH && next.en_passant_possible(to ^ 8) {
            next.en_passant = Some(to ^ 8);
        }
        next.hash ^= zobrist::castling(self.castling)
            ^ zobrist::castling(next.castling)
            ^ zobrist::en_passant(next.en_passant);
        next.checkers = next.attackers(next.king(them), next.occupied()) & next.color(us);
        next
    }

    /// The position after passing. Must not be used in check.
    pub(crate) fn make_null(&self) -> Board {
        let mut next = *self;
        next.halfmove = self.halfmove.saturating_add(1);
        next.pass_turn();
        next
    }

    fn pass_turn(&mut self) {
        self.turn = !self.turn;
        self.hash ^= zobrist::black_to_move() ^ zobrist::en_passant(self.en_passant.take());
    }

    /// The hash from scratch; always equal to [`Board::hash`].
    pub fn computed_hash(&self) -> u64 {
        let mut hash = zobrist::castling(self.castling) ^ zobrist::en_passant(self.en_passant);
        if self.turn == Color::Black {
            hash ^= zobrist::black_to_move();
        }
        for square in squares(self.occupied()) {
            let (color, piece) = self.at(square).expect("an occupied square has a piece");
            hash ^= zobrist::piece(color, piece, square);
        }
        hash
    }

    /// Neither side can mate by any sequence of moves: bare kings, a single knight, or bishops that all
    /// stand on one colour.
    pub fn insufficient_material(&self) -> bool {
        if self.piece(Piece::Pawn) | self.piece(Piece::Rook) | self.piece(Piece::Queen) != 0 {
            return false;
        }
        let (knights, bishops) = (self.piece(Piece::Knight), self.piece(Piece::Bishop));
        if knights != 0 {
            return bishops == 0 && knights.count_ones() == 1;
        }
        const DARK: u64 = 0xaa55_aa55_aa55_aa55;
        bishops & DARK == 0 || bishops & !DARK == 0
    }
}
