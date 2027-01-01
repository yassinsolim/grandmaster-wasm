//! Strictly legal move generation: pins and checks are resolved up front, nothing is tried and undone.

use crate::attacks::{self, squares};
use crate::board::{
    BLACK_KING_SIDE, BLACK_QUEEN_SIDE, Board, Color, Piece, WHITE_KING_SIDE, WHITE_QUEEN_SIDE,
};
use crate::moves::{Move, MoveList};

const PROMOTIONS: [Piece; 4] = [Piece::Queen, Piece::Knight, Piece::Rook, Piece::Bishop];

impl Board {
    pub fn legal_moves(&self) -> MoveList {
        self.generate::<false>()
    }

    /// Captures and queen promotions, the moves that change material.
    pub fn forcing_moves(&self) -> MoveList {
        self.generate::<true>()
    }

    fn generate<const FORCING: bool>(&self) -> MoveList {
        let mut list = MoveList::default();
        let (us, them) = (self.turn(), !self.turn());
        let (ours, theirs) = (self.color(us), self.color(them));
        let occupied = ours | theirs;
        let king = self.king(us);
        let wanted = if FORCING { theirs } else { !ours };

        // The king must not hide behind itself, so it is lifted off the board first.
        let without_king = occupied ^ 1 << king;
        for to in squares(attacks::king(king) & wanted) {
            if self.attackers(to, without_king) & theirs == 0 {
                list.push(Move::new(king, to, capture(theirs, to)));
            }
        }
        let checkers = self.checkers();
        if checkers.count_ones() > 1 {
            return list;
        }
        // In check every other move has to capture the checker or step in between.
        let resolves = if checkers == 0 {
            !0
        } else {
            checkers | attacks::between(king, checkers.trailing_zeros() as u8)
        };
        let pinned = self.pinned(king);
        let allowed = |from: u8| {
            if pinned & 1 << from != 0 {
                resolves & attacks::line(king, from)
            } else {
                resolves
            }
        };

        for piece in [Piece::Knight, Piece::Bishop, Piece::Rook, Piece::Queen] {
            for from in squares(self.of(us, piece)) {
                let reach = match piece {
                    Piece::Knight => attacks::knight(from),
                    Piece::Bishop => attacks::bishop(from, occupied),
                    Piece::Rook => attacks::rook(from, occupied),
                    _ => attacks::rook(from, occupied) | attacks::bishop(from, occupied),
                };
                for to in squares(reach & wanted & allowed(from)) {
                    list.push(Move::new(from, to, capture(theirs, to)));
                }
            }
        }

        let (forward, home, last) = match us {
            Color::White => (8i8, 1, 7),
            Color::Black => (-8, 6, 0),
        };
        for from in squares(self.of(us, Piece::Pawn)) {
            let allowed = allowed(from);
            let mut add = |to: u8, kind: u16| {
                if allowed & 1 << to == 0 {
                    return;
                }
                if to / 8 != last {
                    list.push(Move::new(from, to, kind));
                    return;
                }
                for &piece in if FORCING {
                    &PROMOTIONS[..1]
                } else {
                    &PROMOTIONS[..]
                } {
                    list.push(Move::promoting(from, to, piece, kind == Move::CAPTURE));
                }
            };
            for to in squares(attacks::pawn(us, from) & theirs) {
                add(to, Move::CAPTURE);
            }
            let step = from.wrapping_add_signed(forward);
            if occupied & 1 << step == 0 && (!FORCING || step / 8 == last) {
                add(step, Move::QUIET);
                let double = step.wrapping_add_signed(forward);
                if from / 8 == home && occupied & 1 << double == 0 {
                    add(double, Move::DOUBLE_PUSH);
                }
            }
        }
        if let Some(to) = self.en_passant() {
            for from in squares(attacks::pawn(them, to) & self.of(us, Piece::Pawn)) {
                if self.en_passant_safe(from, to) {
                    list.push(Move::new(from, to, Move::EN_PASSANT));
                }
            }
        }

        if !FORCING && checkers == 0 {
            let (king_side, queen_side) = match us {
                Color::White => (WHITE_KING_SIDE, WHITE_QUEEN_SIDE),
                Color::Black => (BLACK_KING_SIDE, BLACK_QUEEN_SIDE),
            };
            let safe = |square: u8| self.attackers(square, occupied) & theirs == 0;
            if self.castling() & king_side != 0
                && occupied & 0b11 << (king + 1) == 0
                && safe(king + 1)
                && safe(king + 2)
            {
                list.push(Move::new(king, king + 2, Move::CASTLE_KING));
            }
            if self.castling() & queen_side != 0
                && occupied & 0b111 << (king - 3) == 0
                && safe(king - 1)
                && safe(king - 2)
            {
                list.push(Move::new(king, king - 2, Move::CASTLE_QUEEN));
            }
        }
        list
    }

    /// Pieces of the side to move that shield their king from a slider.
    fn pinned(&self, king: u8) -> u64 {
        let (us, them) = (self.turn(), !self.turn());
        let queens = self.piece(Piece::Queen);
        let snipers = (attacks::rook(king, 0) & (self.piece(Piece::Rook) | queens)
            | attacks::bishop(king, 0) & (self.piece(Piece::Bishop) | queens))
            & self.color(them);
        let mut pinned = 0;
        for sniper in squares(snipers) {
            let blockers = attacks::between(king, sniper) & self.occupied();
            if blockers.count_ones() == 1 {
                pinned |= blockers & self.color(us);
            }
        }
        pinned
    }

    /// The number of move sequences of exactly `depth` plies.
    pub fn perft(&self, depth: u32) -> u64 {
        if depth == 0 {
            return 1;
        }
        let moves = self.legal_moves();
        if depth == 1 {
            return moves.len() as u64;
        }
        moves.iter().map(|&m| self.make(m).perft(depth - 1)).sum()
    }

    /// Whether the exchange started by capture `m` does not lose material.
    pub fn exchange_holds(&self, m: Move) -> bool {
        const VALUE: [i32; 6] = [100, 320, 330, 500, 950, 20_000];
        let value = |piece: Option<Piece>| piece.map_or(0, |p| VALUE[p as usize]);
        if m.kind() == Move::EN_PASSANT || m.promotion().is_some() {
            return true;
        }
        let (from, to) = (m.from(), m.to());
        // `balance` is what the side about to recapture has to make up for.
        let mut balance = value(self.piece_on(to)) - value(self.piece_on(from));
        if balance >= 0 {
            return true;
        }
        let diagonal = self.piece(Piece::Bishop) | self.piece(Piece::Queen);
        let straight = self.piece(Piece::Rook) | self.piece(Piece::Queen);
        let mut occupied = self.occupied() ^ 1 << from;
        let mut side = !self.turn();
        loop {
            // X-rays appear as pieces leave, so sliders are looked up again each round.
            let attackers = (self.attackers(to, occupied)
                | attacks::bishop(to, occupied) & diagonal
                | attacks::rook(to, occupied) & straight)
                & occupied;
            let Some(piece) = Piece::ALL
                .into_iter()
                .find(|&p| attackers & self.of(side, p) != 0)
            else {
                break;
            };
            if piece == Piece::King && attackers & self.color(!side) != 0 {
                break;
            }
            let least = attackers & self.of(side, piece);
            occupied ^= least.isolate_lowest_one();
            side = !side;
            balance = -balance - 1 - VALUE[piece as usize];
            if balance >= 0 {
                break;
            }
        }
        // Whoever has to move now has run out of good recaptures.
        side != self.turn()
    }
}

fn capture(theirs: u64, to: u8) -> u16 {
    if theirs & 1 << to != 0 {
        Move::CAPTURE
    } else {
        Move::QUIET
    }
}
