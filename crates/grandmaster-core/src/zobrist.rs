//! Random keys whose XOR identifies a position.

use crate::board::{Color, Piece};
use crate::rng::Rng;

struct Keys {
    pieces: [[[u64; 64]; 6]; 2],
    castling: [u64; 16],
    ep_file: [u64; 8],
    black_to_move: u64,
}

static KEYS: Keys = generate();

const fn generate() -> Keys {
    let mut rng = Rng::new(0x6772_616e_646d_6173);
    let mut keys = Keys {
        pieces: [[[0; 64]; 6]; 2],
        castling: [0; 16],
        ep_file: [0; 8],
        black_to_move: rng.next(),
    };
    let mut i = 0;
    while i < 2 * 6 * 64 {
        keys.pieces[i / 384][i / 64 % 6][i % 64] = rng.next();
        i += 1;
    }
    i = 0;
    while i < 16 {
        keys.castling[i] = rng.next();
        i += 1;
    }
    i = 0;
    while i < 8 {
        keys.ep_file[i] = rng.next();
        i += 1;
    }
    keys
}

pub fn piece(color: Color, piece: Piece, square: u8) -> u64 {
    KEYS.pieces[color as usize][piece as usize][square as usize]
}

pub fn castling(rights: u8) -> u64 {
    KEYS.castling[rights as usize]
}

pub fn en_passant(square: Option<u8>) -> u64 {
    square.map_or(0, |s| KEYS.ep_file[s as usize % 8])
}

pub fn black_to_move() -> u64 {
    KEYS.black_to_move
}
