//! Static evaluation: every term has a middlegame and an endgame value, blended by the material left.
//!
//! The tables and weights are written by hand for this engine, in centipawns.

use crate::attacks::{self, squares};
use crate::board::{Board, Color, Piece};
use std::ops::{AddAssign, SubAssign};

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub struct Tapered {
    pub mg: i32,
    pub eg: i32,
}

const fn t(mg: i32, eg: i32) -> Tapered {
    Tapered { mg, eg }
}

impl AddAssign for Tapered {
    fn add_assign(&mut self, other: Tapered) {
        self.mg += other.mg;
        self.eg += other.eg;
    }
}

impl SubAssign for Tapered {
    fn sub_assign(&mut self, other: Tapered) {
        self.mg -= other.mg;
        self.eg -= other.eg;
    }
}

impl Tapered {
    fn add(&mut self, term: Tapered, times: i32) {
        self.mg += term.mg * times;
        self.eg += term.eg * times;
    }
}

/// How much each piece keeps the game in the middlegame.
pub const PHASE: [i32; 6] = [0, 1, 1, 2, 4, 0];
const FULL_PHASE: i32 = 24;

const MATERIAL: [Tapered; 6] = [
    t(85, 105),
    t(335, 285),
    t(355, 305),
    t(480, 525),
    t(1020, 950),
    t(0, 0),
];

/// Files a to d, mirrored onto h to e. The first row is the eighth rank from White's side.
type Half = [[i32; 4]; 8];

const MG: [Half; 6] = [
    [
        [0, 0, 0, 0],
        [60, 70, 70, 80],
        [12, 20, 30, 36],
        [0, 8, 10, 24],
        [-8, 0, 10, 24],
        [-8, -2, 2, 8],
        [-6, 6, 0, -16],
        [0, 0, 0, 0],
    ],
    [
        [-120, -60, -40, -30],
        [-50, -30, 30, 20],
        [-20, 30, 40, 50],
        [-5, 10, 25, 40],
        [-10, 5, 16, 20],
        [-18, -2, 12, 14],
        [-25, -35, -4, 2],
        [-70, -18, -30, -20],
    ],
    [
        [-25, -10, -40, -30],
        [-20, 5, -5, -8],
        [-5, 18, 22, 20],
        [-4, 6, 16, 30],
        [-2, 10, 12, 24],
        [4, 14, 14, 12],
        [6, 16, 12, 6],
        [-20, -4, -12, -10],
    ],
    [
        [20, 24, 20, 32],
        [18, 22, 36, 40],
        [-4, 14, 16, 22],
        [-16, -6, 8, 14],
        [-24, -14, -8, 0],
        [-28, -14, -10, -6],
        [-30, -12, -10, -4],
        [-14, -10, 2, 12],
    ],
    [
        [-18, 0, 14, 20],
        [-18, -30, 0, 4],
        [-8, -6, 8, 14],
        [-16, -14, -8, -6],
        [-8, -12, -6, -6],
        [-10, 2, -4, -4],
        [-18, -4, 8, 4],
        [-8, -14, -8, 8],
    ],
    [
        [-50, -30, -30, -45],
        [-30, -20, -25, -35],
        [-20, -10, -15, -35],
        [-25, -20, -30, -45],
        [-40, -20, -35, -50],
        [-15, -10, -25, -45],
        [5, 10, -12, -40],
        [12, 30, 2, -12],
    ],
];

const EG: [Half; 6] = [
    [
        [0, 0, 0, 0],
        [120, 115, 105, 100],
        [65, 60, 50, 45],
        [28, 22, 14, 10],
        [12, 10, 4, 2],
        [4, 4, 0, 4],
        [6, 6, 6, 8],
        [0, 0, 0, 0],
    ],
    [
        [-50, -35, -20, -20],
        [-25, -10, -8, 0],
        [-20, -5, 8, 12],
        [-12, 5, 18, 24],
        [-12, 0, 14, 22],
        [-20, -4, 2, 12],
        [-30, -18, -10, -4],
        [-40, -45, -20, -15],
    ],
    [
        [-14, -12, -8, -6],
        [-8, -2, 2, -4],
        [0, 0, 2, 2],
        [-2, 6, 8, 10],
        [-5, 2, 8, 10],
        [-8, -2, 6, 8],
        [-12, -10, -4, 0],
        [-18, -8, -14, -6],
    ],
    [
        [10, 10, 12, 10],
        [10, 10, 8, 4],
        [6, 6, 4, 4],
        [4, 4, 6, 2],
        [4, 4, 4, 0],
        [-2, 0, -4, -4],
        [-4, -4, -2, -4],
        [-6, -2, 0, -4],
    ],
    [
        [-5, 14, 16, 22],
        [-8, 18, 26, 36],
        [-6, 10, 20, 38],
        [8, 22, 26, 40],
        [0, 22, 24, 36],
        [-8, -10, 14, 12],
        [-20, -22, -18, -12],
        [-28, -28, -24, -20],
    ],
    [
        [-55, -30, -15, -15],
        [-15, 12, 15, 16],
        [5, 22, 26, 24],
        [-8, 20, 26, 30],
        [-18, 0, 20, 28],
        [-20, 0, 12, 20],
        [-26, -8, 4, 12],
        [-52, -32, -18, -22],
    ],
];

/// Material plus placement for each colour, piece and square, positive for White.
static PIECE_SQUARE: [[[Tapered; 64]; 6]; 2] = {
    let mut table = [[[t(0, 0); 64]; 6]; 2];
    let mut i = 0;
    while i < 6 * 64 {
        let (piece, square) = (i / 64, i % 64);
        let file = if square % 8 < 4 {
            square % 8
        } else {
            7 - square % 8
        };
        let row = 7 - square / 8;
        let mg = MATERIAL[piece].mg + MG[piece][row][file];
        let eg = MATERIAL[piece].eg + EG[piece][row][file];
        table[0][piece][square] = t(mg, eg);
        table[1][piece][square ^ 56] = t(-mg, -eg);
        i += 1;
    }
    table
};

pub(crate) fn piece_square(color: Color, piece: Piece, square: u8) -> Tapered {
    PIECE_SQUARE[color as usize][piece as usize][square as usize]
}

const FILE_A: u64 = 0x0101_0101_0101_0101;

const PASSED: [Tapered; 8] = [
    t(0, 0),
    t(2, 8),
    t(4, 14),
    t(10, 34),
    t(28, 64),
    t(55, 110),
    t(90, 175),
    t(0, 0),
];
const ISOLATED: Tapered = t(-12, -14);
const DOUBLED: Tapered = t(-8, -18);
const BISHOP_PAIR: Tapered = t(28, 48);
const ROOK_OPEN_FILE: Tapered = t(26, 8);
const ROOK_HALF_OPEN_FILE: Tapered = t(12, 6);
const TEMPO: i32 = 12;

/// Per reachable square above or below the usual number, for knight, bishop, rook and queen.
const MOBILITY: [(Tapered, i32); 4] = [(t(4, 4), 4), (t(4, 5), 6), (t(2, 4), 7), (t(1, 3), 13)];
/// Weight of each attacked square next to the enemy king, for the same pieces.
const KING_ATTACK: [i32; 4] = [2, 2, 3, 5];

/// The score in centipawns for the side to move.
pub fn evaluate(board: &Board) -> i32 {
    let mut total = board.score();
    let white = side_terms(board, Color::White);
    let black = side_terms(board, Color::Black);
    total += white;
    total -= black;

    let phase = board.phase().min(FULL_PHASE);
    let mut score = (total.mg * phase + total.eg * (FULL_PHASE - phase)) / FULL_PHASE;
    score += bare_king(board, Color::White) - bare_king(board, Color::Black);
    // Nothing happens for 50 moves on the way to a draw, so the score fades with the counter.
    score -= score * i32::from(board.halfmove().min(100)) / 200;
    if board.turn() == Color::White {
        score + TEMPO
    } else {
        TEMPO - score
    }
}

fn files_around(file: u8) -> u64 {
    let middle = FILE_A << file;
    middle | (middle & !FILE_A) >> 1 | (middle & !(FILE_A << 7)) << 1
}

/// Every square on a higher rank than `square`, seen from `color`.
fn ahead(color: Color, square: u8) -> u64 {
    match color {
        Color::White => (!0u64 << 7 << (square / 8 * 8)) << 1,
        Color::Black => (1u64 << (square / 8 * 8)) - 1,
    }
}

fn side_terms(board: &Board, us: Color) -> Tapered {
    let them = !us;
    let mut score = Tapered::default();
    let ours = board.color(us);
    let occupied = board.occupied();
    let (pawns, enemy_pawns) = (board.of(us, Piece::Pawn), board.of(them, Piece::Pawn));

    for square in squares(pawns) {
        let file = FILE_A << (square % 8);
        let around = files_around(square % 8);
        let front = ahead(us, square);
        if pawns & front & file != 0 {
            score.add(DOUBLED, 1);
        } else if enemy_pawns & front & around == 0 {
            let rank = if us == Color::White {
                square / 8
            } else {
                7 - square / 8
            };
            score.add(PASSED[rank as usize], 1);
        }
        if pawns & around & !file == 0 {
            score.add(ISOLATED, 1);
        }
    }

    let guarded = match them {
        Color::White => (enemy_pawns & !FILE_A) << 7 | (enemy_pawns & !(FILE_A << 7)) << 9,
        Color::Black => (enemy_pawns & !FILE_A) >> 9 | (enemy_pawns & !(FILE_A << 7)) >> 7,
    };
    let free = !ours & !guarded;
    let enemy_king = board.king(them);
    let king_zone = attacks::king(enemy_king) | 1 << enemy_king;
    let (mut attackers, mut pressure) = (0, 0);
    for (i, piece) in [Piece::Knight, Piece::Bishop, Piece::Rook, Piece::Queen]
        .into_iter()
        .enumerate()
    {
        for square in squares(board.of(us, piece)) {
            let reach = match piece {
                Piece::Knight => attacks::knight(square),
                Piece::Bishop => attacks::bishop(square, occupied),
                Piece::Rook => attacks::rook(square, occupied),
                _ => attacks::rook(square, occupied) | attacks::bishop(square, occupied),
            };
            let (weight, usual) = MOBILITY[i];
            score.add(weight, (reach & free).count_ones() as i32 - usual);
            let hits = (reach & king_zone).count_ones() as i32;
            if hits > 0 {
                attackers += 1;
                pressure += hits * KING_ATTACK[i];
            }
            if piece == Piece::Rook {
                let file = FILE_A << (square % 8);
                if pawns & file == 0 {
                    score.add(
                        if enemy_pawns & file == 0 {
                            ROOK_OPEN_FILE
                        } else {
                            ROOK_HALF_OPEN_FILE
                        },
                        1,
                    );
                }
            }
        }
    }
    // A lone attacker rarely mates; several together are worth far more than their sum.
    if attackers > 1 {
        score.mg += (pressure * pressure / 5).min(350);
    }

    if board.of(us, Piece::Bishop).count_ones() > 1 {
        score.add(BISHOP_PAIR, 1);
    }

    let king = board.king(us);
    let front = ahead(us, king) & files_around(king % 8);
    let near = front & (attacks::king(king));
    let far = front
        & !near
        & !ahead(
            us,
            if us == Color::White {
                (king + 16).min(63)
            } else {
                king.saturating_sub(16)
            },
        );
    score.mg += (pawns & near).count_ones() as i32 * 11 + (pawns & far).count_ones() as i32 * 5;
    for file in (king % 8).saturating_sub(1)..=(king % 8 + 1).min(7) {
        if pawns & FILE_A << file == 0 {
            score.mg -= 16;
        }
    }
    score
}

/// Against a bare king with enough to mate: drive it to the edge and bring our king along.
fn bare_king(board: &Board, us: Color) -> i32 {
    let them = !us;
    if board.color(them).count_ones() > 1 || board.color(us).count_ones() == 1 {
        return 0;
    }
    let (ours, theirs) = (i32::from(board.king(us)), i32::from(board.king(them)));
    let (file, rank) = (theirs % 8, theirs / 8);
    let from_centre = (3 - file).max(file - 4) + (3 - rank).max(rank - 4);
    let apart = (ours % 8 - file).abs() + (ours / 8 - rank).abs();
    from_centre * 12 + (14 - apart) * 5
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirrored_positions_score_the_same() {
        for (fen, mirrored) in [
            (
                "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
                "r3k2r/pppbbppp/2n2q1P/1P2p3/3pn3/BN2PNP1/P1PPQPB1/R3K2R b KQkq - 0 1",
            ),
            (
                "8/5k2/8/2P5/8/1K6/6p1/8 w - - 4 9",
                "8/6P1/1k6/8/2p5/8/5K2/8 b - - 4 9",
            ),
        ] {
            assert_eq!(
                evaluate(&Board::from_fen(fen).unwrap()),
                evaluate(&Board::from_fen(mirrored).unwrap())
            );
        }
    }
}
