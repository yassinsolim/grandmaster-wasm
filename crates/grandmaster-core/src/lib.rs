//! Chess rules on bitboards, an alpha-beta search and the personalities built on it.
//!
//! Squares are numbered a1 = 0, b1 = 1, ... h8 = 63.

pub mod attacks;
pub mod board;
pub mod book;
pub mod eval;
pub mod game;
pub mod level;
pub mod mate;
pub mod movegen;
pub mod moves;
pub mod puzzles;
pub mod rng;
pub mod san;
pub mod search;
mod zobrist;

pub use board::{Board, Color, Piece};
pub use game::{Game, Status};
pub use moves::Move;
