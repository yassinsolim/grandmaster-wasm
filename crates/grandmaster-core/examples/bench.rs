//! Perft and search speed: `cargo run --release -p grandmaster-core --example bench`

use grandmaster_core::{
    Board, Game,
    search::{Engine, Limits},
};
use std::sync::LazyLock;
use std::time::Instant;

static START: LazyLock<Instant> = LazyLock::new(Instant::now);

fn main() {
    let clock = || START.elapsed().as_secs_f64() * 1000.0;
    let board = Board::default();
    let t = clock();
    board.perft(1);
    println!("first use of the attack tables: {:.1} ms", clock() - t);
    let t = clock();
    let nodes = board.perft(6);
    println!(
        "perft 6: {nodes} nodes, {:.0}M nodes/s",
        nodes as f64 / (clock() - t) / 1000.0
    );
    for fen in [
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    ] {
        let game = Game::from_fen(fen).unwrap();
        let line = Engine::new(20, clock)
            .search(
                &game,
                Limits {
                    depth: 64,
                    time_ms: 2500.0,
                },
                &mut |_| {},
            )
            .unwrap();
        println!(
            "depth {:2}/{:2}  {:8} nodes  {:.2}M nodes/s  TT {:.0}%  {:?}  {:?}",
            line.depth,
            line.selective_depth,
            line.nodes,
            line.nodes_per_second() / 1e6,
            line.tt_hit_rate * 100.0,
            line.score,
            line.pv
        );
    }
}
