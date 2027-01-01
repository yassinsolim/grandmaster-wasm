//! Four personalities on top of the same search.

use crate::attacks;
use crate::board::Board;
use crate::eval::evaluate;
use crate::game::Game;
use crate::moves::Move;
use crate::rng::Rng;
use crate::search::{Engine, Limits, Score, Telemetry};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Level {
    /// Looks three plies ahead, picks loosely among good moves and sometimes forgets the reply.
    Casual,
    /// Looks five plies ahead and prefers checks, captures and pressure on the king.
    Tactician,
    /// A clean search to a fixed depth.
    Master,
    /// As deep as the time allows.
    Grandmaster,
}

impl Level {
    pub const ALL: [Level; 4] = [
        Level::Casual,
        Level::Tactician,
        Level::Master,
        Level::Grandmaster,
    ];

    /// Chooses a move within `time_ms`; the first move of the returned line.
    pub fn think(
        self,
        engine: &mut Engine,
        game: &Game,
        time_ms: f64,
        seed: u64,
        report: &mut dyn FnMut(&Telemetry),
    ) -> Option<Telemetry> {
        match self {
            Level::Casual => casual(
                engine.rank_moves(game, Limits { depth: 3, time_ms }, report),
                game.board(),
                &mut Rng::new(seed),
            ),
            Level::Tactician => sharpest(
                engine.rank_moves(game, Limits { depth: 5, time_ms }, report),
                game.board(),
            ),
            Level::Master => engine.search(game, Limits { depth: 9, time_ms }, report),
            Level::Grandmaster => engine.search(
                game,
                Limits {
                    depth: i32::MAX,
                    time_ms,
                },
                report,
            ),
        }
    }
}

/// Mates count as very large scores, nearer ones larger.
fn centipawns(score: Score) -> f64 {
    match score {
        Score::Centipawns(cp) => f64::from(cp),
        Score::Mate(n) if n > 0 => f64::from(30_000 - n),
        Score::Mate(n) => f64::from(-30_000 - n),
    }
}

fn casual(mut ranked: Vec<Telemetry>, board: &Board, rng: &mut Rng) -> Option<Telemetry> {
    const BLUNDER_CHANCE: f64 = 0.12;
    const CANDIDATES: usize = 4;
    const TEMPERATURE: f64 = 45.0;

    if rng.unit() < BLUNDER_CHANCE {
        // A human blunder: the move looks best on the board, but the answer to it was not considered.
        let greedy = |line: &Telemetry| -evaluate(&board.make(line.pv[0]));
        let chosen = (0..ranked.len()).max_by_key(|&i| greedy(&ranked[i]))?;
        return Some(ranked.swap_remove(chosen));
    }
    ranked.truncate(CANDIDATES);
    let best = centipawns(ranked.first()?.score);
    let weights: Vec<f64> = ranked
        .iter()
        .map(|line| ((centipawns(line.score) - best) / TEMPERATURE).exp())
        .collect();
    let mut ticket = rng.unit() * weights.iter().sum::<f64>();
    let chosen = weights.iter().position(|weight| {
        ticket -= weight;
        ticket < 0.0
    });
    Some(ranked.swap_remove(chosen.unwrap_or(0)))
}

fn sharpest(mut ranked: Vec<Telemetry>, board: &Board) -> Option<Telemetry> {
    const TOLERANCE: f64 = 35.0;
    let best = centipawns(ranked.first()?.score);
    let enemy_king = board.king(!board.turn());
    let appeal = |line: &Telemetry| {
        let m: Move = line.pv[0];
        let mut appeal = centipawns(line.score);
        if board.make(m).in_check() {
            appeal += 24.0;
        }
        if m.is_capture() {
            appeal += 12.0;
        }
        if attacks::king(enemy_king) & 1 << m.to() != 0 {
            appeal += 10.0;
        }
        appeal
    };
    let chosen = (0..ranked.len())
        .take_while(|&i| best - centipawns(ranked[i].score) <= TOLERANCE)
        .max_by(|&a, &b| {
            appeal(&ranked[a])
                .total_cmp(&appeal(&ranked[b]))
                .then(b.cmp(&a))
        })?;
    Some(ranked.swap_remove(chosen))
}
