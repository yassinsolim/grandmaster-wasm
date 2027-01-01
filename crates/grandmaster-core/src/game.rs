//! A game: its positions, moves and result, with PGN in and out.

use crate::board::{Board, Color, FenError, START_FEN};
use crate::moves::Move;
use crate::san;
use std::fmt;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Playing,
    Checkmate { winner: Color },
    Stalemate,
    Threefold,
    FiftyMoves,
    InsufficientMaterial,
}

impl Status {
    /// The PGN result token.
    pub fn result(self) -> &'static str {
        match self {
            Status::Playing => "*",
            Status::Checkmate {
                winner: Color::White,
            } => "1-0",
            Status::Checkmate {
                winner: Color::Black,
            } => "0-1",
            _ => "1/2-1/2",
        }
    }
}

#[derive(Clone, Default)]
pub struct Game {
    /// `boards[n]` is the position after `n` moves.
    boards: Vec<Board>,
    moves: Vec<Move>,
    sans: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PgnError {
    Fen(FenError),
    /// The move text that is not legal, and its ply counted from 1.
    Move(String, usize),
    Unclosed(char),
    Empty,
}

impl fmt::Display for PgnError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PgnError::Fen(error) => write!(f, "the FEN tag is invalid: {error}"),
            PgnError::Move(text, ply) => {
                write!(
                    f,
                    "move {}{} \"{text}\" is not legal",
                    ply.div_ceil(2),
                    if ply % 2 == 1 { "." } else { "..." }
                )
            }
            PgnError::Unclosed(c) => write!(f, "a \"{c}\" is never closed"),
            PgnError::Empty => f.write_str("there are no moves in this PGN"),
        }
    }
}

impl std::error::Error for PgnError {}

pub struct Tags<'a> {
    pub white: &'a str,
    pub black: &'a str,
    /// `YYYY.MM.DD`
    pub date: &'a str,
    /// How the game ended, where the board alone does not show it: a resignation or a lost clock.
    pub result: Option<&'a str>,
}

impl Game {
    pub fn new() -> Self {
        Self::from_board(Board::default())
    }

    pub fn from_board(board: Board) -> Self {
        Self {
            boards: vec![board],
            moves: Vec::new(),
            sans: Vec::new(),
        }
    }

    pub fn from_fen(fen: &str) -> Result<Self, FenError> {
        Board::from_fen(fen).map(Self::from_board)
    }

    pub fn board(&self) -> &Board {
        self.boards.last().expect("a game always has a position")
    }

    pub fn boards(&self) -> &[Board] {
        &self.boards
    }

    pub fn moves(&self) -> &[Move] {
        &self.moves
    }

    pub fn sans(&self) -> &[String] {
        &self.sans
    }

    /// Plays a move that must be legal.
    pub fn play(&mut self, m: Move) {
        let board = *self.board();
        self.sans.push(san::to_san(&board, m));
        self.moves.push(m);
        self.boards.push(board.make(m));
    }

    /// Plays a move in SAN or UCI notation; false if it is not legal or the game is over.
    pub fn play_text(&mut self, text: &str) -> bool {
        if self.status() != Status::Playing {
            return false;
        }
        match san::parse_move(self.board(), text) {
            Some(m) => {
                self.play(m);
                true
            }
            None => false,
        }
    }

    /// Takes back up to `count` moves.
    pub fn undo(&mut self, count: usize) {
        let keep = self.moves.len().saturating_sub(count);
        self.moves.truncate(keep);
        self.sans.truncate(keep);
        self.boards.truncate(keep + 1);
    }

    pub fn status(&self) -> Status {
        let board = self.board();
        if board.legal_moves().is_empty() {
            return if board.in_check() {
                Status::Checkmate {
                    winner: !board.turn(),
                }
            } else {
                Status::Stalemate
            };
        }
        if board.insufficient_material() {
            Status::InsufficientMaterial
        } else if board.halfmove() >= 100 {
            Status::FiftyMoves
        } else if self
            .boards
            .iter()
            .filter(|b| b.hash() == board.hash())
            .count()
            >= 3
        {
            Status::Threefold
        } else {
            Status::Playing
        }
    }

    pub fn to_pgn(&self, tags: &Tags) -> String {
        let start = &self.boards[0];
        let result = tags.result.unwrap_or_else(|| self.status().result());
        let mut pgn = String::new();
        let mut tag = |name: &str, value: &str| {
            let value = value.replace('\\', "\\\\").replace('"', "\\\"");
            pgn.push_str(&format!("[{name} \"{value}\"]\n"));
        };
        tag("Event", "Casual game");
        tag("Site", "GRANDMASTER WASM");
        tag("Date", tags.date);
        tag("Round", "-");
        tag("White", tags.white);
        tag("Black", tags.black);
        tag("Result", result);
        let fen = start.to_fen();
        if fen != START_FEN {
            tag("SetUp", "1");
            tag("FEN", &fen);
        }
        pgn.push('\n');

        let mut line = 0;
        let mut word = |text: &str| {
            if line > 0 && line + 1 + text.len() > 80 {
                pgn.push('\n');
                line = 0;
            } else if line > 0 {
                pgn.push(' ');
                line += 1;
            }
            pgn.push_str(text);
            line += text.len();
        };
        for (i, san) in self.sans.iter().enumerate() {
            let board = &self.boards[i];
            if board.turn() == Color::White {
                word(&format!("{}.", board.fullmove()));
            } else if i == 0 {
                word(&format!("{}...", board.fullmove()));
            }
            word(san);
        }
        word(result);
        pgn.push('\n');
        pgn
    }

    /// Reads the main line of the first game; comments, variations and annotations are skipped.
    pub fn from_pgn(pgn: &str) -> Result<Self, PgnError> {
        let mut game = Self::new();
        let mut rest = pgn.trim_start_matches('\u{feff}').trim_start();
        while let Some(tag) = rest.strip_prefix('[') {
            let end = tag
                .find("\"]")
                .map(|i| i + 1)
                .or_else(|| tag.find(']'))
                .ok_or(PgnError::Unclosed('['))?;
            if let Some(value) = tag[..end].strip_prefix("FEN ") {
                game = Self::from_fen(value.trim().trim_matches('"')).map_err(PgnError::Fen)?;
            }
            rest = tag[end + 1..].trim_start();
        }

        let mut depth = 0;
        while let Some(c) = rest.chars().next() {
            let skip = match c {
                '{' => rest.find('}').ok_or(PgnError::Unclosed('{'))? + 1,
                ';' => rest.find('\n').unwrap_or(rest.len()),
                '(' => {
                    depth += 1;
                    1
                }
                ')' => {
                    depth -= 1;
                    1
                }
                c if c.is_whitespace() => c.len_utf8(),
                _ => {
                    let end = rest
                        .find(|c: char| c.is_whitespace() || "{}();".contains(c))
                        .unwrap_or(rest.len())
                        .max(1);
                    let word = &rest[..end];
                    if depth == 0 && !word.starts_with('$') {
                        if matches!(word, "1-0" | "0-1" | "1/2-1/2" | "*") {
                            break;
                        }
                        // "12.", "12..." and "12.e4" all start with a move number.
                        let text = match word.trim_start_matches(|c: char| c.is_ascii_digit()) {
                            tail if tail.starts_with('.') => tail.trim_start_matches('.'),
                            "" => "",
                            _ => word,
                        };
                        if !text.trim_matches(['!', '?']).is_empty() {
                            let m = san::parse_move(game.board(), text).ok_or_else(|| {
                                PgnError::Move(text.to_owned(), game.moves.len() + 1)
                            })?;
                            game.play(m);
                        }
                    }
                    end
                }
            };
            rest = &rest[skip..];
        }
        if depth > 0 {
            return Err(PgnError::Unclosed('('));
        }
        if game.moves.is_empty() && pgn.trim().is_empty() {
            return Err(PgnError::Empty);
        }
        Ok(game)
    }
}
