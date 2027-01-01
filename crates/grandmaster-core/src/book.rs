//! A small opening book: names with their ECO codes, and replies for the engine.
//!
//! Positions are looked up, not move orders, so transpositions are recognised.

use crate::board::Board;
use crate::moves::Move;
use crate::rng::Rng;
use crate::san;
use std::collections::BTreeMap;
use std::sync::LazyLock;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Opening {
    pub eco: &'static str,
    pub name: &'static str,
}

/// Code, name and moves from the start. The position at the `|`, or at the end without one, carries
/// the name; what follows only extends the book.
pub const LINES: &[(&str, &str, &str)] = &[
    // Open games
    ("B00", "King's Pawn Opening", "e4"),
    ("C20", "King's Pawn Game", "e4 e5"),
    ("C40", "King's Knight Opening", "e4 e5 Nf3"),
    ("C25", "Vienna Game", "e4 e5 Nc3 | Nf6 f4 d5"),
    ("C30", "King's Gambit", "e4 e5 f4 | exf4 Nf3 g5"),
    ("C41", "Philidor Defense", "e4 e5 Nf3 d6 | d4 exd4 Nxd4 Nf6"),
    (
        "C42",
        "Petrov's Defense",
        "e4 e5 Nf3 Nf6 | Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3",
    ),
    (
        "C47",
        "Four Knights Game",
        "e4 e5 Nf3 Nc6 Nc3 Nf6 | Bb5 Bb4 O-O O-O",
    ),
    ("C50", "Italian Game", "e4 e5 Nf3 Nc6 Bc4"),
    (
        "C50",
        "Italian Game: Giuoco Piano",
        "e4 e5 Nf3 Nc6 Bc4 Bc5 | O-O Nf6 d3 d6",
    ),
    (
        "C54",
        "Italian Game: Giuoco Pianissimo",
        "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 | d6 O-O O-O",
    ),
    (
        "C51",
        "Italian Game: Evans Gambit",
        "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 | Bxb4 c3 Ba5 d4",
    ),
    (
        "C55",
        "Italian Game: Two Knights Defense",
        "e4 e5 Nf3 Nc6 Bc4 Nf6 | d3 Be7 O-O O-O",
    ),
    (
        "C58",
        "Italian Game: Two Knights, Polerio Defense",
        "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 | Bb5+ c6 dxc6 bxc6",
    ),
    ("C44", "Scotch Game", "e4 e5 Nf3 Nc6 d4 | exd4 Nxd4"),
    (
        "C45",
        "Scotch Game: Classical Variation",
        "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 | Be3 Qf6 c3 Nge7",
    ),
    (
        "C45",
        "Scotch Game: Mieses Variation",
        "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 | Qe7 Qe2 Nd5",
    ),
    ("C60", "Ruy Lopez", "e4 e5 Nf3 Nc6 Bb5"),
    (
        "C65",
        "Ruy Lopez: Berlin Defense",
        "e4 e5 Nf3 Nc6 Bb5 Nf6 | O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5",
    ),
    (
        "C68",
        "Ruy Lopez: Exchange Variation",
        "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 | dxc6 O-O f6",
    ),
    (
        "C84",
        "Ruy Lopez: Closed",
        "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 | Re1 b5 Bb3 d6 c3 O-O h3",
    ),
    (
        "C89",
        "Ruy Lopez: Marshall Attack",
        "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 | exd5 Nxd5 Nxe5 Nxe5 Rxe5 c6",
    ),
    // Semi-open games
    ("B20", "Sicilian Defense", "e4 c5"),
    (
        "B90",
        "Sicilian Defense: Najdorf Variation",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 | Be2 e5 Nb3 Be7",
    ),
    (
        "B90",
        "Sicilian Defense: Najdorf, English Attack",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 | e5 Nb3 Be6 f3",
    ),
    (
        "B70",
        "Sicilian Defense: Dragon Variation",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 | Be2 Bg7 O-O O-O",
    ),
    (
        "B76",
        "Sicilian Defense: Dragon, Yugoslav Attack",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O | Qd2 Nc6",
    ),
    (
        "B80",
        "Sicilian Defense: Scheveningen Variation",
        "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 | Be2 Be7 O-O O-O",
    ),
    (
        "B33",
        "Sicilian Defense: Sveshnikov Variation",
        "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 | Ndb5 d6 Bg5 a6 Na3 b5",
    ),
    (
        "B22",
        "Sicilian Defense: Alapin Variation",
        "e4 c5 c3 | d5 exd5 Qxd5 d4 Nf6 Nf3",
    ),
    (
        "B23",
        "Sicilian Defense: Closed",
        "e4 c5 Nc3 | Nc6 g3 g6 Bg2 Bg7",
    ),
    ("C00", "French Defense", "e4 e6 | d4 d5"),
    (
        "C02",
        "French Defense: Advance Variation",
        "e4 e6 d4 d5 e5 | c5 c3 Nc6 Nf3 Qb6",
    ),
    (
        "C03",
        "French Defense: Tarrasch Variation",
        "e4 e6 d4 d5 Nd2 | Nf6 e5 Nfd7 Bd3 c5",
    ),
    (
        "C11",
        "French Defense: Classical Variation",
        "e4 e6 d4 d5 Nc3 Nf6 | Bg5 Be7 e5 Nfd7",
    ),
    (
        "C15",
        "French Defense: Winawer Variation",
        "e4 e6 d4 d5 Nc3 Bb4 | e5 c5 a3 Bxc3+ bxc3 Ne7",
    ),
    ("B10", "Caro-Kann Defense", "e4 c6 | d4 d5"),
    (
        "B12",
        "Caro-Kann Defense: Advance Variation",
        "e4 c6 d4 d5 e5 | Bf5 Nf3 e6 Be2",
    ),
    (
        "B13",
        "Caro-Kann Defense: Exchange Variation",
        "e4 c6 d4 d5 exd5 cxd5 | Bd3 Nc6 c3 Nf6",
    ),
    (
        "B18",
        "Caro-Kann Defense: Classical Variation",
        "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 | Ng3 Bg6 h4 h6",
    ),
    (
        "B01",
        "Scandinavian Defense",
        "e4 d5 | exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3",
    ),
    (
        "B01",
        "Scandinavian Defense: Modern Variation",
        "e4 d5 exd5 Nf6 | d4 Nxd5 Nf3",
    ),
    ("B02", "Alekhine's Defense", "e4 Nf6 | e5 Nd5 d4 d6 Nf3"),
    ("B07", "Pirc Defense", "e4 d6 d4 Nf6 | Nc3 g6 Nf3 Bg7"),
    // Queen's pawn
    ("A40", "Queen's Pawn Opening", "d4"),
    ("D00", "Queen's Pawn Game", "d4 d5"),
    ("A45", "Indian Defense", "d4 Nf6"),
    ("D00", "London System", "d4 d5 Bf4 | Nf6 e3 c5 c3 Nc6"),
    ("D02", "London System", "d4 d5 Nf3 Nf6 Bf4 | c5 e3 Nc6 c3"),
    (
        "A48",
        "London System",
        "d4 Nf6 Nf3 g6 Bf4 | Bg7 e3 O-O Be2 d6",
    ),
    ("A45", "Trompowsky Attack", "d4 Nf6 Bg5 | e6 e4 h6"),
    ("D06", "Queen's Gambit", "d4 d5 c4"),
    (
        "D20",
        "Queen's Gambit Accepted",
        "d4 d5 c4 dxc4 | Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6",
    ),
    (
        "D30",
        "Queen's Gambit Declined",
        "d4 d5 c4 e6 | Nc3 Nf6 Bg5 Be7 e3 O-O Nf3",
    ),
    (
        "D35",
        "Queen's Gambit Declined: Exchange Variation",
        "d4 d5 c4 e6 Nc3 Nf6 cxd5 | exd5 Bg5 c6 e3 Be7",
    ),
    ("D10", "Slav Defense", "d4 d5 c4 c6 | Nf3 Nf6"),
    (
        "D17",
        "Slav Defense: Czech Variation",
        "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 | e3 e6 Bxc4 Bb4",
    ),
    (
        "D43",
        "Semi-Slav Defense",
        "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 | e3 Nbd7 Bd3 dxc4 Bxc4 b5",
    ),
    (
        "E60",
        "King's Indian Defense",
        "d4 Nf6 c4 g6 | Nc3 Bg7 e4 d6",
    ),
    (
        "E81",
        "King's Indian Defense: Sämisch Variation",
        "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O | Be3 e5",
    ),
    (
        "E92",
        "King's Indian Defense: Classical Variation",
        "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 | O-O Nc6 d5 Ne7",
    ),
    (
        "D80",
        "Grünfeld Defense",
        "d4 Nf6 c4 g6 Nc3 d5 | cxd5 Nxd5 e4 Nxc3 bxc3 Bg7",
    ),
    (
        "E20",
        "Nimzo-Indian Defense",
        "d4 Nf6 c4 e6 Nc3 Bb4 | e3 O-O Bd3 d5",
    ),
    (
        "E12",
        "Queen's Indian Defense",
        "d4 Nf6 c4 e6 Nf3 b6 | g3 Bb7 Bg2 Be7",
    ),
    (
        "E00",
        "Catalan Opening",
        "d4 Nf6 c4 e6 g3 | d5 Bg2 Be7 Nf3 O-O",
    ),
    (
        "A60",
        "Benoni Defense: Modern Variation",
        "d4 Nf6 c4 c5 d5 e6 | Nc3 exd5 cxd5 d6 e4 g6",
    ),
    ("A80", "Dutch Defense", "d4 f5 | g3 Nf6 Bg2 g6"),
    // Flank openings
    ("A10", "English Opening", "c4"),
    (
        "A20",
        "English Opening: King's English",
        "c4 e5 | Nc3 Nf6 Nf3 Nc6 g3 d5",
    ),
    (
        "A30",
        "English Opening: Symmetrical Variation",
        "c4 c5 | Nc3 Nc6 g3 g6 Bg2 Bg7",
    ),
    ("A04", "Réti Opening", "Nf3 | d5 c4 e6 g3 Nf6"),
    (
        "A07",
        "King's Indian Attack",
        "Nf3 d5 g3 | Nf6 Bg2 e6 O-O Be7 d3",
    ),
];

#[derive(Default)]
struct Node {
    opening: Option<Opening>,
    /// Each reply with the number of lines that play it here.
    replies: Vec<(Move, u32)>,
}

static BOOK: LazyLock<BTreeMap<u64, Node>> = LazyLock::new(|| {
    let mut book: BTreeMap<u64, Node> = BTreeMap::new();
    for &(eco, name, line) in LINES {
        let opening = Some(Opening { eco, name });
        let mut board = Board::default();
        let mut named = false;
        for word in line.split(' ') {
            let node = book.entry(board.hash()).or_default();
            if word == "|" {
                node.opening = opening;
                named = true;
                continue;
            }
            let m = san::parse_move(&board, word)
                .unwrap_or_else(|| panic!("{word} is illegal in {eco} {name}"));
            match node.replies.iter_mut().find(|(known, _)| *known == m) {
                Some((_, lines)) => *lines += 1,
                None => node.replies.push((m, 1)),
            }
            board = board.make(m);
        }
        let end = book.entry(board.hash()).or_default();
        if !named {
            end.opening = opening;
        }
    }
    book
});

/// The opening that gets its name in exactly this position.
pub fn opening(board: &Board) -> Option<Opening> {
    BOOK.get(&board.hash())?.opening
}

/// The book's replies, in the order of its lines.
pub fn replies(board: &Board) -> impl Iterator<Item = Move> {
    let node = BOOK.get(&board.hash());
    node.into_iter()
        .flat_map(|node| node.replies.iter().map(|&(m, _)| m))
}

/// A reply at random, likelier the more lines play it; `None` once the game has left the book.
pub fn choose(board: &Board, rng: &mut Rng) -> Option<Move> {
    let replies = &BOOK.get(&board.hash())?.replies;
    let total: u32 = replies.iter().map(|(_, lines)| lines).sum();
    let mut ticket = (rng.unit() * f64::from(total)) as u32;
    replies
        .iter()
        .find(|(_, lines)| {
            let chosen = ticket < *lines;
            ticket = ticket.saturating_sub(*lines);
            chosen
        })
        .map(|&(m, _)| m)
}
