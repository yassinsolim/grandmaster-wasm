use grandmaster_core::level::Level;
use grandmaster_core::mate::{can_mate, longest_defence, mating_moves};
use grandmaster_core::puzzles::PUZZLES;
use grandmaster_core::search::{Engine, Limits, Score, Telemetry};
use grandmaster_core::{Game, Status};
use std::sync::LazyLock;
use std::time::Instant;

static START: LazyLock<Instant> = LazyLock::new(Instant::now);

fn engine() -> Engine {
    Engine::new(18, || START.elapsed().as_secs_f64() * 1000.0)
}

fn search(game: &Game, depth: i32) -> Telemetry {
    engine()
        .search(
            game,
            Limits {
                depth,
                time_ms: f64::INFINITY,
            },
            &mut |_| {},
        )
        .unwrap()
}

/// Plays a line out, failing on any illegal move.
fn follow(game: &Game, line: &Telemetry) -> Game {
    let mut game = game.clone();
    for m in &line.pv {
        assert!(
            game.play_text(&m.to_string()),
            "{m} in {}",
            game.board().to_fen()
        );
    }
    game
}

#[test]
fn puzzles_have_one_solution_of_the_stated_length() {
    for puzzle in &PUZZLES {
        let game = Game::from_fen(puzzle.fen).unwrap();
        assert!(
            !can_mate(game.board(), puzzle.mate_in - 1),
            "{} is shorter",
            puzzle.title
        );
        let solutions = mating_moves(game.board(), puzzle.mate_in);
        assert_eq!(solutions.len(), 1, "{}: {solutions:?}", puzzle.title);
    }
}

#[test]
fn engine_solves_every_puzzle() {
    for puzzle in &PUZZLES {
        let game = Game::from_fen(puzzle.fen).unwrap();
        let line = search(&game, 64);
        assert_eq!(
            line.score,
            Score::Mate(puzzle.mate_in as i32),
            "{}",
            puzzle.title
        );
        assert_eq!(
            line.pv[0],
            mating_moves(game.board(), puzzle.mate_in)[0],
            "{}",
            puzzle.title
        );
        assert_eq!(
            line.pv.len() as u32,
            puzzle.mate_in * 2 - 1,
            "{}: {:?}",
            puzzle.title,
            line.pv
        );
        assert!(
            matches!(follow(&game, &line).status(), Status::Checkmate { .. }),
            "{}",
            puzzle.title
        );
    }
}

#[test]
fn defence_lasts_as_long_as_possible() {
    for puzzle in &PUZZLES {
        let mut game = Game::from_fen(puzzle.fen).unwrap();
        for left in (1..=puzzle.mate_in).rev() {
            game.play(mating_moves(game.board(), left)[0]);
            if left > 1 {
                game.play(longest_defence(game.board(), left - 1).unwrap());
                assert!(!can_mate(game.board(), left - 2), "{}", puzzle.title);
            }
        }
        assert!(matches!(game.status(), Status::Checkmate { .. }));
    }
}

#[test]
fn sees_being_mated() {
    let mut game = Game::from_fen(PUZZLES[5].fen).unwrap();
    game.play_text("Nh6+");
    assert_eq!(search(&game, 12).score, Score::Mate(-2));
}

#[test]
fn telemetry_is_consistent() {
    let game = Game::new();
    let mut depths = Vec::new();
    let line = engine()
        .search(
            &game,
            Limits {
                depth: 8,
                time_ms: f64::INFINITY,
            },
            &mut |info| {
                depths.push(info.depth);
                assert!((0.0..=1.0).contains(&info.tt_hit_rate) && info.nodes > 0);
                follow(&Game::new(), info);
            },
        )
        .unwrap();
    assert_eq!((line.depth, depths.last()), (8, Some(&8)));
    assert!(depths.is_sorted());
    assert!(line.pv.len() >= 4 && line.tt_hit_rate > 0.0);
}

#[test]
fn a_winning_side_avoids_repetition_and_a_losing_side_seeks_it() {
    // Black has perpetual check and nothing better.
    let game = Game::from_fen("6k1/5ppp/8/8/8/1Q6/q4PPP/2R3K1 b - - 0 1").unwrap();
    let Score::Centipawns(_) = search(&game, 6).score else {
        panic!("no mate here")
    };
    let mut shuffled = Game::from_fen("7k/8/8/8/8/8/1R6/K7 w - - 0 1").unwrap();
    for m in ["Rb1", "Kg8", "Rb2", "Kh8", "Rb1", "Kg8"] {
        assert!(shuffled.play_text(m));
    }
    assert_ne!(
        search(&shuffled, 6).pv[0].to_string(),
        "b1b2",
        "a third repetition throws away the win"
    );
}

#[test]
fn respects_the_clock() {
    let started = Instant::now();
    let line = engine()
        .search(
            &Game::new(),
            Limits {
                depth: 64,
                time_ms: 150.0,
            },
            &mut |_| {},
        )
        .unwrap();
    assert!(
        started.elapsed().as_millis() < 2000,
        "{:?}",
        started.elapsed()
    );
    assert!(line.depth >= 4);
}

#[test]
fn every_level_respects_the_clock() {
    let fen = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
    let game = Game::from_fen(fen).unwrap();
    for level in Level::ALL {
        let mut engine = engine();
        let started = Instant::now();
        let line = level.think(&mut engine, &game, 5.0, 1, &mut |_| {});
        let spent = started.elapsed().as_millis();
        assert!(spent < 250, "{level:?} took {spent} ms");
        assert!(game.board().legal_moves().contains(&line.unwrap().pv[0]));
    }
}

#[test]
fn mates_a_bare_king() {
    for fen in [
        "8/8/3k4/8/8/3K4/8/7Q w - - 0 1",
        "8/8/3k4/8/8/3K4/8/7R w - - 0 1",
    ] {
        let mut game = Game::from_fen(fen).unwrap();
        let mut engine = engine();
        while game.status() == Status::Playing {
            let limits = Limits {
                depth: 10,
                time_ms: f64::INFINITY,
            };
            let line = engine.search(&game, limits, &mut |_| {}).unwrap();
            game.play(line.pv[0]);
        }
        assert!(
            matches!(game.status(), Status::Checkmate { .. }),
            "{fen}: {:?}",
            game.status()
        );
    }
}

#[test]
fn every_level_plays_legally_and_repeatably() {
    let fen = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
    for level in Level::ALL {
        let mut game = Game::from_fen(fen).unwrap();
        let choose = |game: &Game, seed| {
            level
                .think(&mut engine(), game, 60_000.0, seed, &mut |_| {})
                .unwrap()
                .pv[0]
        };
        if level != Level::Grandmaster {
            assert_eq!(choose(&game, 5), choose(&game, 5), "{level:?}");
            let m = choose(&game, 5);
            assert!(game.play_text(&m.to_string()));
        }
    }
    let game = Game::from_fen(fen).unwrap();
    let varied: std::collections::HashSet<String> = (0..40)
        .map(|seed| {
            Level::Casual
                .think(&mut engine(), &game, 1.0, seed, &mut |_| {})
                .unwrap()
                .pv[0]
                .to_string()
        })
        .collect();
    assert!(
        varied.len() > 1,
        "the casual player always plays {varied:?}"
    );
}
