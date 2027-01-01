use grandmaster_core::board::START_FEN;
use grandmaster_core::game::{PgnError, Tags};
use grandmaster_core::rng::Rng;
use grandmaster_core::san::{parse_move, to_san};
use grandmaster_core::{Board, Color, Game, Status};

fn game(fen: &str, moves: &str) -> Game {
    let mut game = Game::from_fen(fen).unwrap();
    for text in moves.split_whitespace() {
        assert!(game.play_text(text), "{text} in {}", game.board().to_fen());
    }
    game
}

fn legal(fen: &str) -> Vec<String> {
    Board::from_fen(fen)
        .unwrap()
        .legal_moves()
        .iter()
        .map(|m| m.to_string())
        .collect()
}

#[test]
fn en_passant_may_not_uncover_a_rook_along_the_rank() {
    // Both pawns leave the fourth rank at once, which would expose the king to the rook.
    assert!(!legal("8/8/8/8/k2Pp2Q/8/8/3K4 b - d3 0 1").contains(&"e4d3".into()));
    assert!(legal("8/8/8/8/k2Pp3/8/8/3K4 b - d3 0 1").contains(&"e4d3".into()));
}

#[test]
fn en_passant_may_capture_a_checking_pawn() {
    assert!(legal("8/8/8/2k5/3Pp3/8/8/4K3 b - d3 0 1").contains(&"e4d3".into()));
}

#[test]
fn castling_needs_a_safe_path() {
    let castles = |fen| {
        legal(fen)
            .into_iter()
            .filter(|m| m == "e1g1" || m == "e1c1")
            .collect::<Vec<_>>()
    };
    assert_eq!(castles("4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1").len(), 2);
    assert_eq!(
        castles("4k3/8/8/8/8/5r2/8/R3K2R w KQ - 0 1"),
        ["e1c1"],
        "through check"
    );
    assert_eq!(
        castles("4k3/8/8/8/8/6r1/8/R3K2R w KQ - 0 1"),
        ["e1c1"],
        "into check"
    );
    assert!(
        castles("4k3/8/8/8/8/4r3/8/R3K2R w KQ - 0 1").is_empty(),
        "out of check"
    );
    assert_eq!(
        castles("4k3/8/8/8/8/1r6/8/R3K2R w KQ - 0 1").len(),
        2,
        "only the rook passes b1"
    );
    assert!(
        castles("4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1").is_empty(),
        "blocked"
    );
}

#[test]
fn capturing_a_rook_removes_its_castling_right() {
    let game = game("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "Rxa8+");
    assert_eq!(game.board().to_fen(), "R3k2r/8/8/8/8/8/8/4K2R b Kk - 0 1");
}

#[test]
fn draws() {
    assert_eq!(
        game(START_FEN, "Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1").status(),
        Status::Playing
    );
    assert_eq!(
        game(START_FEN, "Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8").status(),
        Status::Threefold
    );
    assert_eq!(
        game("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", "").status(),
        Status::Stalemate
    );
    assert_eq!(
        game("7k/8/6K1/8/8/8/8/R7 w - - 98 80", "Rb1").status(),
        Status::Playing
    );
    assert_eq!(
        game("7k/8/6K1/8/8/8/8/R7 w - - 99 80", "Rb1").status(),
        Status::FiftyMoves
    );
    let mate = Status::Checkmate {
        winner: Color::White,
    };
    assert_eq!(
        game("7k/8/6K1/8/8/8/8/R7 w - - 99 80", "Ra8#").status(),
        mate,
        "mate comes first"
    );
}

#[test]
fn repetition_counts_rights_not_just_pieces() {
    // The rook's first trip gives up castling, so the first position does not count.
    let shuffle = "Ra2 Kd8 Ra1 Ke8 Ra2 Kd8 Ra1 Ke8";
    assert_eq!(
        game("4k3/8/8/8/8/8/8/R3K3 w Q - 0 1", shuffle).status(),
        Status::Playing
    );
    assert_eq!(
        game("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", shuffle).status(),
        Status::Threefold
    );
}

#[test]
fn insufficient_material() {
    for (fen, drawn) in [
        ("8/8/4k3/8/8/3K4/8/8 w - - 0 1", true),
        ("8/8/4k3/8/8/3KN3/8/8 w - - 0 1", true),
        ("8/8/4k3/8/8/3KB3/8/8 w - - 0 1", true),
        ("8/8/4kb2/8/8/3K4/3B4/8 w - - 0 1", true),
        ("8/8/4kb2/8/8/3K4/4B3/8 w - - 0 1", false),
        ("8/8/4k3/8/8/3KNN2/8/8 w - - 0 1", false),
        ("8/8/4k3/8/8/3KP3/8/8 w - - 0 1", false),
    ] {
        assert_eq!(
            Board::from_fen(fen).unwrap().insufficient_material(),
            drawn,
            "{fen}"
        );
    }
}

#[test]
fn random_games_keep_hash_fen_and_san_consistent() {
    let mut rng = Rng::new(2027);
    let mut played = 0;
    while played < 1_000 {
        let mut game = Game::new();
        while game.status() == Status::Playing && game.moves().len() < 200 {
            let board = *game.board();
            let moves = board.legal_moves();
            for &m in moves.iter() {
                assert_eq!(
                    parse_move(&board, &to_san(&board, m)),
                    Some(m),
                    "{m} in {}",
                    board.to_fen()
                );
            }
            let forcing = moves
                .iter()
                .filter(|m| m.is_capture() && m.promotion().is_none())
                .count();
            let listed = board
                .forcing_moves()
                .iter()
                .filter(|m| m.is_capture() && m.promotion().is_none())
                .count();
            assert_eq!(forcing, listed, "captures in {}", board.to_fen());

            game.play(moves[(rng.next() % moves.len() as u64) as usize]);
            let board = game.board();
            assert_eq!(board.hash(), board.computed_hash(), "{}", board.to_fen());
            let reread = Board::from_fen(&board.to_fen()).unwrap();
            assert_eq!(reread.to_fen(), board.to_fen());
            assert_eq!(reread.hash(), board.hash());
            assert_eq!(reread.checkers(), board.checkers());
            played += 1;
        }
    }
}

#[test]
fn san_disambiguates() {
    let san = |fen: &str, uci: &str| {
        let board = Board::from_fen(fen).unwrap();
        to_san(&board, parse_move(&board, uci).unwrap())
    };
    assert_eq!(san("4k3/8/8/8/8/8/3K4/R6R w - - 0 1", "a1d1"), "Rad1");
    assert_eq!(san("R7/8/8/8/8/8/3K3k/R7 w - - 0 1", "a1a4"), "R1a4");
    assert_eq!(san("6k1/8/8/8/4Q2Q/8/8/K6Q w - - 0 1", "h4e1"), "Qh4e1");
    assert_eq!(
        san("4k3/8/8/b7/8/2N5/8/4K1N1 w - - 0 1", "g1e2"),
        "Ne2",
        "the other knight is pinned"
    );
    assert_eq!(san("3nk3/4P3/8/8/8/8/8/4K3 w - - 0 1", "e7d8q"), "exd8=Q+");
    assert_eq!(san("6k1/5ppp/8/8/8/8/8/3RK3 w - - 0 1", "d1d8"), "Rd8#");
    assert_eq!(san("4k3/8/8/8/8/8/8/R3K3 w Q - 0 1", "e1c1"), "O-O-O");
}

#[test]
fn fen_errors() {
    for fen in [
        "",
        "8/8/8/8/8/8/8/8 w - - 0 1",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1",
        "rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - zero 1",
        "P3k3/8/8/8/8/8/8/4K3 w - - 0 1",
        "4k3/8/8/8/8/8/4R3/4K3 w - - 0 1",
        "QQQQkQQQ/QQQQQQQQ/8/8/8/8/8/K7 b - - 0 1",
    ] {
        assert!(Board::from_fen(fen).is_err(), "{fen:?}");
    }
    // Rights that the position contradicts are dropped, not trusted.
    let board = Board::from_fen("4k3/8/8/8/8/8/8/4K2R w KQkq e3 0 1").unwrap();
    assert_eq!(board.to_fen(), "4k3/8/8/8/8/8/8/4K2R w K - 0 1");
}

#[test]
fn pgn_round_trip() {
    let played = game(
        START_FEN,
        "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5 Nb3 Qxd1 Rxd1",
    );
    let pgn = played.to_pgn(&Tags {
        white: "A \"B\"",
        black: "C",
        date: "2027.01.01",
        result: None,
    });
    assert!(pgn.contains("[White \"A \\\"B\\\"\"]"));
    assert!(pgn.ends_with("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O f6 6. d4 exd4 7. Nxd4 c5 8.\nNb3 Qxd1 9. Rxd1 *\n"), "{pgn}");
    assert_eq!(
        Game::from_pgn(&pgn).unwrap().board().to_fen(),
        played.board().to_fen()
    );

    let from_black = game("6k1/8/8/8/8/8/5PPP/r5K1 w - - 0 31", "");
    assert_eq!(
        from_black.status(),
        Status::Checkmate {
            winner: Color::Black
        }
    );
    let set_up = game("r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 30", "Ra1#");
    let pgn = set_up.to_pgn(&Tags {
        white: "A",
        black: "B",
        date: "????.??.??",
        result: None,
    });
    assert!(
        pgn.contains("[FEN \"r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 30\"]")
            && pgn.ends_with("30... Ra1# 0-1\n"),
        "{pgn}"
    );
    assert_eq!(Game::from_pgn(&pgn).unwrap().sans(), set_up.sans());
}

#[test]
fn pgn_from_elsewhere() {
    let pgn = "\u{feff}[Event \"x [y]\"]\r\n\r\n1.e4 {best by test} e5 $1 2. Nf3 (2. f4 exf4 (2... d5) 3. Nf3) 2... Nc6!? ; rest\r\n3.0-0?? ";
    assert_eq!(
        Game::from_pgn(pgn).err(),
        Some(PgnError::Move("0-0??".into(), 5))
    );
    assert_eq!(
        Game::from_pgn(&pgn.replace("0-0??", "Bb5 1-0 [Event \"next\"] 1. d4"))
            .unwrap()
            .moves()
            .len(),
        5
    );
    assert_eq!(
        Game::from_pgn("1. e4 {oops").err(),
        Some(PgnError::Unclosed('{'))
    );
    assert_eq!(Game::from_pgn(" ").err(), Some(PgnError::Empty));
}
