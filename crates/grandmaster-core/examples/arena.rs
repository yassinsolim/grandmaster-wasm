//! Matches between neighbouring personalities, to check that each is stronger than the one below:
//! `cargo run --release -p grandmaster-core --example arena -- [pairs of games] [ms per move]`

use grandmaster_core::level::Level;
use grandmaster_core::rng::Rng;
use grandmaster_core::search::Engine;
use grandmaster_core::{Color, Game, Status};
use std::sync::LazyLock;
use std::time::Instant;

static START: LazyLock<Instant> = LazyLock::new(Instant::now);

/// Four random plies, so that games differ.
fn opening(rng: &mut Rng) -> Game {
    let mut game = Game::new();
    for _ in 0..4 {
        let moves = game.board().legal_moves();
        game.play(moves[(rng.next() % moves.len() as u64) as usize]);
    }
    game
}

/// Points for `white`: 1, 0.5 or 0.
fn play(mut game: Game, white: Level, black: Level, time_ms: f64, rng: &mut Rng) -> f64 {
    let clock = || START.elapsed().as_secs_f64() * 1000.0;
    let mut engines = [Engine::new(20, clock), Engine::new(20, clock)];
    while game.status() == Status::Playing {
        let side = game.board().turn() as usize;
        let level = [white, black][side];
        let line = level.think(&mut engines[side], &game, time_ms, rng.next(), &mut |_| {});
        game.play(line.expect("the game goes on").pv[0]);
    }
    match game.status() {
        Status::Checkmate {
            winner: Color::White,
        } => 1.0,
        Status::Checkmate {
            winner: Color::Black,
        } => 0.0,
        _ => 0.5,
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let pairs: u64 = args
        .next()
        .map_or(10, |a| a.parse().expect("pairs of games"));
    let time_ms: f64 = args
        .next()
        .map_or(300.0, |a| a.parse().expect("milliseconds per move"));
    std::thread::scope(|scope| {
        for pair in Level::ALL.windows(2) {
            scope.spawn(move || {
                let (weak, strong) = (pair[0], pair[1]);
                let mut points = 0.0;
                for seed in 0..pairs {
                    let mut rng = Rng::new(seed);
                    let game = opening(&mut rng);
                    points += play(game.clone(), strong, weak, time_ms, &mut rng);
                    points += 1.0 - play(game, weak, strong, time_ms, &mut rng);
                }
                println!(
                    "{strong:?} scored {points} of {} against {weak:?}",
                    pairs * 2
                );
            });
        }
    });
}
