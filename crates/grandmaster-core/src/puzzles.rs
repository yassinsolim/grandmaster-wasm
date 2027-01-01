//! Eight mating patterns. Every one is a textbook motif; the positions are composed for this set,
//! except the last, from Morphy's game at the Paris opera in 1858.

pub struct Puzzle {
    pub title: &'static str,
    pub theme: &'static str,
    pub fen: &'static str,
    /// Mate is forced in exactly this many moves of the side to move.
    pub mate_in: u32,
}

pub const PUZZLES: [Puzzle; 8] = [
    Puzzle {
        title: "The Unlocked Door",
        theme: "Back rank",
        fen: "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
        mate_in: 1,
    },
    Puzzle {
        title: "No Room to Breathe",
        theme: "Smothered mate",
        fen: "6rk/6pp/8/6N1/8/8/6PP/6K1 w - - 0 1",
        mate_in: 1,
    },
    Puzzle {
        title: "Two Guards, One Gate",
        theme: "Back rank, queen sacrifice",
        fen: "3r2k1/3q1ppp/8/8/8/8/5PPP/R2R2K1 b - - 0 1",
        mate_in: 2,
    },
    Puzzle {
        title: "The Generous Queen",
        theme: "Smothered mate, queen sacrifice",
        fen: "5r1k/6pp/7N/8/8/1Q6/6PP/6K1 w - - 0 1",
        mate_in: 2,
    },
    Puzzle {
        title: "Crossed Bishops",
        theme: "Boden's mate, queen sacrifice",
        fen: "2kr3r/pp1n1ppp/2p5/8/5B2/3B1Q2/PPP3PP/6K1 w - - 0 1",
        mate_in: 2,
    },
    Puzzle {
        title: "Philidor's Legacy",
        theme: "Double check, then smothered",
        fen: "5rk1/5Npp/8/8/2Q5/8/6PP/6K1 w - - 0 1",
        mate_in: 3,
    },
    Puzzle {
        title: "Over the Edge",
        theme: "Anastasia's mate",
        fen: "5rk1/5ppp/8/3N3Q/8/4R3/5PPP/6K1 w - - 0 1",
        mate_in: 3,
    },
    Puzzle {
        title: "A Night at the Opera",
        theme: "Morphy, Paris 1858",
        fen: "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 1",
        mate_in: 2,
    },
];
