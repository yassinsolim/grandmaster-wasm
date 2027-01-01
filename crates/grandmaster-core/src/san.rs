//! Standard algebraic notation.

use crate::attacks::squares;
use crate::board::{Board, Piece};
use crate::moves::{Move, SquareName, parse_square};

/// Writes a legal move, e.g. `Nbd7`, `exd6`, `O-O`, `e8=Q#`.
pub fn to_san(board: &Board, m: Move) -> String {
    let mut san = String::with_capacity(8);
    let piece = board
        .piece_on(m.from())
        .expect("a legal move starts on a piece");
    match m.kind() {
        Move::CASTLE_KING => san.push_str("O-O"),
        Move::CASTLE_QUEEN => san.push_str("O-O-O"),
        _ => {
            if piece == Piece::Pawn {
                if m.is_capture() {
                    san.push((b'a' + m.from() % 8) as char);
                }
            } else {
                san.push(piece.letter().to_ascii_uppercase());
                push_origin(board, m, piece, &mut san);
            }
            if m.is_capture() {
                san.push('x');
            }
            san.push_str(&SquareName(m.to()).to_string());
            if let Some(promotion) = m.promotion() {
                san.push('=');
                san.push(promotion.letter().to_ascii_uppercase());
            }
        }
    }
    let next = board.make(m);
    if next.in_check() {
        san.push(if next.legal_moves().is_empty() {
            '#'
        } else {
            '+'
        });
    }
    san
}

/// The file, rank or both of the origin, when another such piece could make the same move.
fn push_origin(board: &Board, m: Move, piece: Piece, san: &mut String) {
    let (mut rivals, mut same_file, mut same_rank) = (false, false, false);
    for other in board.legal_moves().iter() {
        if other.to() == m.to()
            && other.from() != m.from()
            && board.piece_on(other.from()) == Some(piece)
        {
            rivals = true;
            same_file |= other.from() % 8 == m.from() % 8;
            same_rank |= other.from() / 8 == m.from() / 8;
        }
    }
    if rivals && (!same_file || same_rank) {
        san.push((b'a' + m.from() % 8) as char);
    }
    if same_file {
        san.push((b'1' + m.from() / 8) as char);
    }
}

/// Reads a move in SAN or UCI notation. Returns `None` if it is not legal or not unique.
pub fn parse_move(board: &Board, text: &str) -> Option<Move> {
    let text = text.trim().trim_end_matches(['+', '#', '!', '?']);
    let moves = board.legal_moves();
    if let Some(&m) = moves.iter().find(|m| m.to_string() == text) {
        return Some(m);
    }
    let castle = match text {
        "O-O" | "0-0" | "o-o" => Some(Move::CASTLE_KING),
        "O-O-O" | "0-0-0" | "o-o-o" => Some(Move::CASTLE_QUEEN),
        _ => None,
    };
    if let Some(kind) = castle {
        return moves.iter().copied().find(|m| m.kind() == kind);
    }

    if !text.is_ascii() {
        return None;
    }
    let (body, promotion) = match text.split_once('=') {
        Some((body, piece)) => (body, Some(single_piece(piece)?)),
        // "e8Q" is common in hand-written games.
        None => match text.chars().last() {
            Some(c @ ('Q' | 'R' | 'B' | 'N')) => (&text[..text.len() - 1], Piece::from_letter(c)),
            _ => (text, None),
        },
    };
    let (piece, rest) = match body.chars().next()? {
        c @ ('K' | 'Q' | 'R' | 'B' | 'N') => (Piece::from_letter(c)?, &body[1..]),
        _ => (Piece::Pawn, body),
    };
    let (origin, target) = rest.split_at_checked(rest.len().checked_sub(2)?)?;
    let to = parse_square(target)?;
    let mut from = board.of(board.turn(), piece);
    for c in origin.chars() {
        from &= match c {
            'a'..='h' => 0x0101_0101_0101_0101 << (c as u8 - b'a'),
            '1'..='8' => 0xff << ((c as u8 - b'1') * 8),
            'x' | '-' | ':' => !0,
            _ => return None,
        };
    }
    let mut candidates = squares(from)
        .flat_map(|from| moves.iter().filter(move |m| m.from() == from))
        .filter(|m| m.to() == to && m.promotion() == promotion && !m.is_castle());
    let &found = candidates.next()?;
    candidates.next().is_none().then_some(found)
}

fn single_piece(text: &str) -> Option<Piece> {
    let mut chars = text.chars();
    let piece = Piece::from_letter(chars.next()?)?;
    (chars.next().is_none() && !matches!(piece, Piece::Pawn | Piece::King)).then_some(piece)
}
