use grandmaster_core::book::{self, LINES};
use grandmaster_core::rng::Rng;
use grandmaster_core::{Board, Game};
use std::collections::HashSet;

fn after(moves: &str) -> Game {
    let mut game = Game::new();
    for text in moves.split(' ') {
        assert!(game.play_text(text), "{text} in {moves}");
    }
    game
}

fn name(moves: &str) -> Option<(&'static str, &'static str)> {
    book::opening(after(moves).board()).map(|o| (o.eco, o.name))
}

#[test]
fn every_line_is_legal_and_keeps_its_own_name() {
    for &(eco, title, line) in LINES {
        let named = line.split(" | ").next().unwrap();
        assert_eq!(
            name(named),
            Some((eco, title)),
            "another line names the same position"
        );
        after(&line.replace(" | ", " "));
    }
}

#[test]
fn transpositions_are_recognised() {
    let usual = name("d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5");
    assert_eq!(
        usual,
        Some(("E92", "King's Indian Defense: Classical Variation"))
    );
    assert_eq!(name("c4 g6 Nc3 Bg7 d4 Nf6 Nf3 O-O e4 d6 Be2 e5"), usual);
    assert_eq!(name("a4 a5"), None);
}

#[test]
fn replies_are_legal_and_varied_until_the_book_ends() {
    let mut openings = HashSet::new();
    for seed in 0..300 {
        let mut rng = Rng::new(seed);
        let mut game = Game::new();
        while let Some(m) = book::choose(game.board(), &mut rng) {
            assert!(game.board().legal_moves().contains(&m));
            assert!(book::replies(game.board()).any(|known| known == m));
            game.play(m);
        }
        assert!(game.moves().len() >= 4, "{:?}", game.sans());
        openings.insert(game.sans()[..4].join(" "));
    }
    assert!(openings.len() > 15, "only {openings:?}");

    let odd = Board::from_fen("8/8/3k4/8/8/3K4/8/7Q w - - 0 1").unwrap();
    assert_eq!(book::choose(&odd, &mut Rng::new(1)), None);
}
