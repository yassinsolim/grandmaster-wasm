//! The engine's WebAssembly interface, without a binding generator.
//!
//! Text crosses the boundary as UTF-8. To pass some in, call `input(len)`, write `len` bytes at the
//! address it returns, then call the function. Functions that return text return its length and leave
//! it at `output()`. An instance holds one game and one engine, and is used from a single thread.

use grandmaster_core::book::{self, Opening};
use grandmaster_core::game::{Status, Tags};
use grandmaster_core::level::Level;
use grandmaster_core::moves::SquareName;
use grandmaster_core::puzzles::PUZZLES;
use grandmaster_core::rng::Rng;
use grandmaster_core::search::{Engine, Limits, Score, Telemetry};
use grandmaster_core::{Board, Color, Game, mate, san};
use std::cell::RefCell;
use std::fmt::{Display, Write};

/// 2^20 entries of 16 bytes.
const TABLE_BITS: u32 = 20;

#[cfg(target_arch = "wasm32")]
mod host {
    #[link(wasm_import_module = "env")]
    unsafe extern "C" {
        #[link_name = "now"]
        safe fn host_now() -> f64;
        #[link_name = "progress"]
        safe fn host_progress(length: usize);
    }

    pub fn now() -> f64 {
        host_now()
    }

    pub fn progress(length: usize) {
        host_progress(length);
    }
}

/// Stand-ins so the crate also builds and tests natively.
#[cfg(not(target_arch = "wasm32"))]
mod host {
    pub fn now() -> f64 {
        use std::{sync::LazyLock, time::Instant};
        static START: LazyLock<Instant> = LazyLock::new(Instant::now);
        START.elapsed().as_secs_f64() * 1000.0
    }

    pub fn progress(_length: usize) {}
}

struct Session {
    input: Vec<u8>,
    output: String,
    game: Game,
    /// Created by the first search, so that an instance used only for rules stays small.
    engine: Option<Engine>,
}

thread_local! {
    static SESSION: RefCell<Session> = RefCell::new(Session {
        input: Vec::new(),
        output: String::new(),
        game: Game::new(),
        engine: None,
    });
}

/// Runs `f` with the session and the text passed in, and returns the length of what it wrote.
fn respond(f: impl FnOnce(&mut Session, &str)) -> usize {
    SESSION.with_borrow_mut(|session| {
        let input = String::from_utf8_lossy(&std::mem::take(&mut session.input)).into_owned();
        session.output.clear();
        f(session, &input);
        session.output.len()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn input(length: usize) -> *mut u8 {
    SESSION.with_borrow_mut(|session| {
        session.input.clear();
        session.input.resize(length, 0);
        session.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    SESSION.with_borrow(|session| session.output.as_ptr())
}

/// Starts a game from the FEN passed in. Returns an error message, empty on success.
#[unsafe(no_mangle)]
pub extern "C" fn load_fen() -> usize {
    respond(|session, fen| match Game::from_fen(fen) {
        Ok(game) => session.game = game,
        Err(error) => session.output = error.to_string(),
    })
}

/// Loads the PGN passed in. Returns an error message, empty on success.
#[unsafe(no_mangle)]
pub extern "C" fn load_pgn() -> usize {
    respond(|session, pgn| match Game::from_pgn(pgn) {
        Ok(game) => session.game = game,
        Err(error) => session.output = error.to_string(),
    })
}

/// Plays the space-separated SAN or UCI moves passed in; returns how many were legal.
#[unsafe(no_mangle)]
pub extern "C" fn play() -> usize {
    SESSION.with_borrow_mut(|session| {
        let input = String::from_utf8_lossy(&std::mem::take(&mut session.input)).into_owned();
        input
            .split_ascii_whitespace()
            .take_while(|text| session.game.play_text(text))
            .count()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn undo(count: usize) {
    SESSION.with_borrow_mut(|session| session.game.undo(count));
}

/// The game as JSON: start, moves, every position, legal moves and status.
#[unsafe(no_mangle)]
pub extern "C" fn state() -> usize {
    respond(|session, _| {
        let Session { game, output, .. } = session;
        write_state(output, game).expect("writing to a string cannot fail");
    })
}

/// The game as PGN. Pass in the names of White and Black, the date and the result, one per line.
#[unsafe(no_mangle)]
pub extern "C" fn pgn() -> usize {
    respond(|session, input| {
        let mut lines = input.lines();
        let mut line = || lines.next().unwrap_or("?");
        session.output = session.game.to_pgn(&Tags {
            white: line(),
            black: line(),
            date: line(),
            result: lines.next(),
        });
    })
}

/// A random reply from the opening book, in UCI; empty once the game has left it or is over.
#[unsafe(no_mangle)]
pub extern "C" fn book_move(seed: u32) -> usize {
    respond(|session, _| {
        if session.game.status() != Status::Playing {
            return;
        }
        if let Some(m) = book::choose(session.game.board(), &mut Rng::new(u64::from(seed))) {
            session.output = m.to_string();
        }
    })
}

/// Searches the current position as level 0 to 3, calling `env.progress` with the length of each
/// report at `output()`. Returns the final report, whose first move is the one to play; empty if the
/// game is over.
#[unsafe(no_mangle)]
pub extern "C" fn think(level: usize, time_ms: f64, seed: u32) -> usize {
    search(|engine, game, report| {
        let level = Level::ALL[level.min(Level::ALL.len() - 1)];
        level.think(engine, game, time_ms, u64::from(seed), report)
    })
}

/// Like [`think`], but always the objectively best move, to a fixed depth or time.
#[unsafe(no_mangle)]
pub extern "C" fn analyse(depth: i32, time_ms: f64) -> usize {
    search(|engine, game, report| engine.search(game, Limits { depth, time_ms }, report))
}

fn search(
    run: impl FnOnce(&mut Engine, &Game, &mut dyn FnMut(&Telemetry)) -> Option<Telemetry>,
) -> usize {
    // The session must not stay borrowed: the host reads `output()` during `progress`.
    let (game, mut engine) = SESSION.with_borrow_mut(|session| {
        session.output.clear();
        let engine = session
            .engine
            .take()
            .unwrap_or_else(|| Engine::new(TABLE_BITS, host::now));
        (session.game.clone(), engine)
    });
    if game.status() != Status::Playing {
        SESSION.with_borrow_mut(|session| session.engine = Some(engine));
        return 0;
    }
    let publish = |telemetry: &Telemetry| {
        SESSION.with_borrow_mut(|session| {
            session.output.clear();
            write_telemetry(&mut session.output, game.board(), telemetry)
                .expect("writing to a string cannot fail");
            session.output.len()
        })
    };
    let result = run(&mut engine, &game, &mut |telemetry| {
        host::progress(publish(telemetry))
    });
    SESSION.with_borrow_mut(|session| session.engine = Some(engine));
    result.map_or(0, |telemetry| publish(&telemetry))
}

/// The built-in puzzles as JSON.
#[unsafe(no_mangle)]
pub extern "C" fn puzzles() -> usize {
    respond(|session, _| {
        let list = PUZZLES.iter().map(|p| {
            format!(
                r#"{{"title":{},"theme":{},"fen":"{}","mateIn":{}}}"#,
                quote(p.title),
                quote(p.theme),
                p.fen,
                p.mate_in
            )
        });
        session.output = format!("[{}]", list.collect::<Vec<_>>().join(","));
    })
}

/// Whether the side to move is mated by force within `moves` enemy moves, proven exhaustively.
#[unsafe(no_mangle)]
pub extern "C" fn is_lost(moves: u32) -> bool {
    SESSION.with_borrow(|session| mate::is_lost(session.game.board(), moves))
}

/// The reply, in UCI, that holds out longest against a mate within `moves`.
#[unsafe(no_mangle)]
pub extern "C" fn longest_defence(moves: u32) -> usize {
    respond(|session, _| {
        if let Some(m) = mate::longest_defence(session.game.board(), moves) {
            session.output = m.to_string();
        }
    })
}

/// Counts the positions `depth` plies from the current one.
#[unsafe(no_mangle)]
pub extern "C" fn perft(depth: u32) -> f64 {
    SESSION.with_borrow(|session| session.game.board().perft(depth) as f64)
}

fn write_state(out: &mut String, game: &Game) -> std::fmt::Result {
    let board = game.board();
    let (status, winner) = match game.status() {
        Status::Playing => ("playing", None),
        Status::Checkmate { winner } => ("checkmate", Some(winner)),
        Status::Stalemate => ("stalemate", None),
        Status::Threefold => ("threefold", None),
        Status::FiftyMoves => ("fifty-moves", None),
        Status::InsufficientMaterial => ("insufficient", None),
    };
    write!(
        out,
        r#"{{"turn":"{}","status":"{status}","result":"{}""#,
        letter(board.turn()),
        game.status().result()
    )?;
    write!(
        out,
        r#","winner":{}"#,
        winner.map_or("null".into(), |w| format!("\"{}\"", letter(w)))
    )?;
    out.push_str(r#","legal":["#);
    if game.status() == Status::Playing {
        list(out, board.legal_moves().iter())?;
    }
    out.push_str(r#"],"moves":["#);
    list(out, game.moves().iter())?;
    out.push_str(r#"],"sans":["#);
    list(out, game.sans().iter())?;
    out.push_str(r#"],"positions":["#);
    for (i, board) in game.boards().iter().enumerate() {
        let check = if board.in_check() {
            format!("\"{}\"", SquareName(board.king(board.turn())))
        } else {
            "null".into()
        };
        write!(
            out,
            r#"{}{{"fen":"{}","check":{check},"opening":"#,
            if i > 0 { "," } else { "" },
            board.to_fen()
        )?;
        match book::opening(board) {
            Some(Opening { eco, name }) => {
                write!(out, r#"{{"eco":"{eco}","name":{}}}"#, quote(name))?;
            }
            None => out.push_str("null"),
        }
        out.push_str(r#","book":["#);
        list(out, book::replies(board).map(|m| san::to_san(board, m)))?;
        out.push_str("]}");
    }
    out.push_str("]}");
    Ok(())
}

/// Scores are from White's side, whoever is to move.
fn write_telemetry(out: &mut String, board: &Board, t: &Telemetry) -> std::fmt::Result {
    let sign = if board.turn() == Color::White { 1 } else { -1 };
    let (kind, value) = match t.score {
        Score::Centipawns(cp) => ("cp", cp),
        Score::Mate(moves) => ("mate", moves),
    };
    write!(
        out,
        r#"{{"depth":{},"selectiveDepth":{},"nodes":{},"timeMs":{:.1},"nps":{:.0},"ttHitRate":{:.4},"score":{{"{kind}":{}}}"#,
        t.depth,
        t.selective_depth,
        t.nodes,
        t.time_ms,
        t.nodes_per_second(),
        t.tt_hit_rate,
        value * sign
    )?;
    out.push_str(r#","pv":["#);
    list(out, t.pv.iter())?;
    out.push_str(r#"],"pvSan":["#);
    let mut board = *board;
    let sans = t.pv.iter().map(|&m| {
        let san = san::to_san(&board, m);
        board = board.make(m);
        san
    });
    list(out, sans)?;
    out.push_str("]}");
    Ok(())
}

/// Writes moves, which never need escaping, as the inside of a JSON array.
fn list(out: &mut String, items: impl Iterator<Item = impl Display>) -> std::fmt::Result {
    for (i, item) in items.enumerate() {
        write!(out, "{}\"{item}\"", if i > 0 { "," } else { "" })?;
    }
    Ok(())
}

fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

fn letter(color: Color) -> char {
    match color {
        Color::White => 'w',
        Color::Black => 'b',
    }
}
