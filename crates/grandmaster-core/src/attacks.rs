//! Attack sets. Leapers come from constant tables, sliders from magic bitboards found at start-up.

use crate::board::Color;
use crate::rng::Rng;
use std::sync::LazyLock;

const KNIGHT_STEPS: [(i32, i32); 8] = [
    (1, 2),
    (2, 1),
    (2, -1),
    (1, -2),
    (-1, -2),
    (-2, -1),
    (-2, 1),
    (-1, 2),
];
const KING_STEPS: [(i32, i32); 8] = [
    (0, 1),
    (1, 1),
    (1, 0),
    (1, -1),
    (0, -1),
    (-1, -1),
    (-1, 0),
    (-1, 1),
];
const ROOK_STEPS: [(i32, i32); 4] = [(0, 1), (1, 0), (0, -1), (-1, 0)];
const BISHOP_STEPS: [(i32, i32); 4] = [(1, 1), (1, -1), (-1, -1), (-1, 1)];

static KNIGHT: [u64; 64] = leaper(&KNIGHT_STEPS);
static KING: [u64; 64] = leaper(&KING_STEPS);
static PAWN: [[u64; 64]; 2] = [leaper(&[(-1, 1), (1, 1)]), leaper(&[(-1, -1), (1, -1)])];

const fn leaper(steps: &[(i32, i32)]) -> [u64; 64] {
    let mut table = [0; 64];
    let mut square = 0;
    while square < 64 {
        let mut i = 0;
        while i < steps.len() {
            let file = square % 8 + steps[i].0;
            let rank = square / 8 + steps[i].1;
            if file >= 0 && file < 8 && rank >= 0 && rank < 8 {
                table[square as usize] |= 1 << (rank * 8 + file);
            }
            i += 1;
        }
        square += 1;
    }
    table
}

/// Squares seen from `square` along `steps`, including the first blocker in each direction.
fn slide(square: u8, occupied: u64, steps: &[(i32, i32)]) -> u64 {
    let mut seen = 0;
    for &(df, dr) in steps {
        let (mut file, mut rank) = (i32::from(square % 8) + df, i32::from(square / 8) + dr);
        while (0..8).contains(&file) && (0..8).contains(&rank) {
            let bit = 1u64 << (rank * 8 + file);
            seen |= bit;
            if occupied & bit != 0 {
                break;
            }
            file += df;
            rank += dr;
        }
    }
    seen
}

#[derive(Clone, Copy, Default)]
struct Magic {
    mask: u64,
    factor: u64,
    shift: u32,
    offset: u32,
}

impl Magic {
    fn index(&self, occupied: u64) -> usize {
        self.offset as usize
            + ((occupied & self.mask).wrapping_mul(self.factor) >> self.shift) as usize
    }
}

struct Sliders {
    rook: [Magic; 64],
    bishop: [Magic; 64],
    attacks: Vec<u64>,
    between: [[u64; 64]; 64],
    line: [[u64; 64]; 64],
}

static SLIDERS: LazyLock<Box<Sliders>> = LazyLock::new(|| {
    let mut attacks = Vec::with_capacity(107_648);
    let mut rng = Rng::new(0x3a5f_90c2);
    let rook = std::array::from_fn(|s| find_magic(s as u8, &ROOK_STEPS, &mut attacks, &mut rng));
    let bishop =
        std::array::from_fn(|s| find_magic(s as u8, &BISHOP_STEPS, &mut attacks, &mut rng));
    let mut tables = Box::new(Sliders {
        rook,
        bishop,
        attacks,
        between: [[0; 64]; 64],
        line: [[0; 64]; 64],
    });
    for a in 0..64u8 {
        for steps in [&ROOK_STEPS, &BISHOP_STEPS] {
            for b in squares(slide(a, 0, steps)) {
                let (bit_a, bit_b) = (1u64 << a, 1u64 << b);
                tables.between[a as usize][b as usize] =
                    slide(a, bit_b, steps) & slide(b, bit_a, steps);
                tables.line[a as usize][b as usize] =
                    slide(a, 0, steps) & slide(b, 0, steps) | bit_a | bit_b;
            }
        }
    }
    tables
});

fn find_magic(square: u8, steps: &[(i32, i32)], attacks: &mut Vec<u64>, rng: &mut Rng) -> Magic {
    // A blocker on the far edge never changes the attack set.
    let (file, rank) = (square % 8, square / 8);
    let file_edges = 0x8181_8181_8181_8181 & !(0x0101_0101_0101_0101 << file);
    let rank_edges = 0xff00_0000_0000_00ff & !(0xff << (rank * 8));
    let mask = slide(square, 0, steps) & !(file_edges | rank_edges);
    let size = 1usize << mask.count_ones();

    let mut cases = Vec::with_capacity(size);
    let mut subset = 0u64;
    loop {
        cases.push((subset, slide(square, subset, steps)));
        subset = subset.wrapping_sub(mask) & mask;
        if subset == 0 {
            break;
        }
    }

    let offset = attacks.len();
    attacks.resize(offset + size, 0);
    let table = &mut attacks[offset..];
    let mut magic = Magic {
        mask,
        factor: 0,
        shift: 64 - mask.count_ones(),
        offset: offset as u32,
    };
    'search: loop {
        magic.factor = rng.next() & rng.next() & rng.next();
        if (mask.wrapping_mul(magic.factor) >> 56).count_ones() < 6 {
            continue;
        }
        // No attack set is empty, so zero marks an unused slot.
        table.fill(0);
        for &(occupied, seen) in &cases {
            let slot = &mut table[magic.index(occupied) - offset];
            if *slot != 0 && *slot != seen {
                continue 'search;
            }
            *slot = seen;
        }
        return magic;
    }
}

pub fn knight(square: u8) -> u64 {
    KNIGHT[square as usize]
}

pub fn king(square: u8) -> u64 {
    KING[square as usize]
}

/// Squares a pawn of `color` on `square` attacks.
pub fn pawn(color: Color, square: u8) -> u64 {
    PAWN[color as usize][square as usize]
}

pub fn rook(square: u8, occupied: u64) -> u64 {
    let t = &**SLIDERS;
    t.attacks[t.rook[square as usize].index(occupied)]
}

pub fn bishop(square: u8, occupied: u64) -> u64 {
    let t = &**SLIDERS;
    t.attacks[t.bishop[square as usize].index(occupied)]
}

/// Squares strictly between two squares on a common line, otherwise empty.
pub fn between(a: u8, b: u8) -> u64 {
    SLIDERS.between[a as usize][b as usize]
}

/// The whole rank, file or diagonal through two squares, otherwise empty.
pub fn line(a: u8, b: u8) -> u64 {
    SLIDERS.line[a as usize][b as usize]
}

/// The squares in a set, lowest first.
pub fn squares(mut set: u64) -> impl Iterator<Item = u8> {
    std::iter::from_fn(move || {
        if set == 0 {
            return None;
        }
        let square = set.trailing_zeros() as u8;
        set &= set - 1;
        Some(square)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magic_lookups_match_ray_scans() {
        let mut rng = Rng::new(7);
        for square in 0..64 {
            for _ in 0..500 {
                let occupied = rng.next() & rng.next();
                assert_eq!(rook(square, occupied), slide(square, occupied, &ROOK_STEPS));
                assert_eq!(
                    bishop(square, occupied),
                    slide(square, occupied, &BISHOP_STEPS)
                );
            }
        }
    }
}
