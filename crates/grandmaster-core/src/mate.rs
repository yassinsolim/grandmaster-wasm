//! Forced mates by exhaustive search: slower than the engine but with no heuristics to trust.

use crate::board::Board;
use crate::moves::Move;

/// Whether the side to move can force mate within `moves` of its own moves.
pub fn can_mate(board: &Board, moves: u32) -> bool {
    moves > 0
        && board
            .legal_moves()
            .iter()
            .any(|&m| is_lost(&board.make(m), moves - 1))
}

/// Whether the side to move is mated already, or is after every reply within `moves` enemy moves.
pub fn is_lost(board: &Board, moves: u32) -> bool {
    if moves == 0 && !board.in_check() {
        return false;
    }
    let replies = board.legal_moves();
    if replies.is_empty() {
        return board.in_check();
    }
    moves > 0 && replies.iter().all(|&m| can_mate(&board.make(m), moves))
}

/// Every first move that forces mate within `moves`.
pub fn mating_moves(board: &Board, moves: u32) -> Vec<Move> {
    board
        .legal_moves()
        .iter()
        .copied()
        .filter(|&m| is_lost(&board.make(m), moves - 1))
        .collect()
}

/// The reply that delays mate longest when the side to move is lost within `moves`.
pub fn longest_defence(board: &Board, moves: u32) -> Option<Move> {
    board.legal_moves().iter().copied().max_by_key(|&m| {
        let next = board.make(m);
        (1..=moves)
            .find(|&n| can_mate(&next, n))
            .unwrap_or(moves + 1)
    })
}
