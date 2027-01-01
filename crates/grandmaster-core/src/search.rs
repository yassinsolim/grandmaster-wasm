//! Iterative-deepening alpha-beta with a transposition table.

use crate::board::Board;
use crate::eval::evaluate;
use crate::game::Game;
use crate::moves::{Move, MoveList};

const MAX_PLY: usize = 128;
const INFINITY: i32 = 32_000;
const MATE: i32 = 31_000;
/// Scores beyond this are mates.
const MATE_BOUND: i32 = MATE - MAX_PLY as i32;
/// How often the clock is read, in nodes.
const POLL_INTERVAL: u64 = 2048;
/// How often progress is reported while an iteration runs.
const REPORT_MS: f64 = 100.0;

/// A score for the side to move.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Score {
    Centipawns(i32),
    /// Mate in this many moves; negative when being mated.
    Mate(i32),
}

impl Score {
    fn new(raw: i32) -> Self {
        if raw >= MATE_BOUND {
            Score::Mate((MATE - raw + 1) / 2)
        } else if raw <= -MATE_BOUND {
            Score::Mate(-(MATE + raw) / 2)
        } else {
            Score::Centipawns(raw)
        }
    }
}

/// A snapshot of the search after a finished depth, or during one with newer counters.
#[derive(Clone, Debug)]
pub struct Telemetry {
    pub depth: i32,
    pub selective_depth: usize,
    pub nodes: u64,
    pub time_ms: f64,
    pub score: Score,
    /// Share of transposition table probes that found the position, 0 to 1.
    pub tt_hit_rate: f64,
    /// The principal variation; its first move is the best one.
    pub pv: Vec<Move>,
}

impl Telemetry {
    pub fn nodes_per_second(&self) -> f64 {
        self.nodes as f64 * 1000.0 / self.time_ms.max(0.01)
    }
}

#[derive(Clone, Copy)]
pub struct Limits {
    pub depth: i32,
    pub time_ms: f64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum Bound {
    Exact,
    Lower,
    Upper,
}

#[derive(Clone, Copy)]
struct Entry {
    key: u64,
    best: Move,
    score: i16,
    depth: i8,
    bound: Bound,
    age: u8,
}

const EMPTY: Entry = Entry {
    key: 0,
    best: Move::NONE,
    score: 0,
    depth: -1,
    bound: Bound::Upper,
    age: 0,
};

/// Memory that outlives one search: the transposition table and move-ordering history.
pub struct Engine {
    table: Vec<Entry>,
    age: u8,
    history: Box<[[[i32; 64]; 64]; 2]>,
    /// Milliseconds from any fixed origin.
    clock: fn() -> f64,
}

impl Engine {
    /// `table_bits` is the base-2 logarithm of the number of 16-byte table entries.
    pub fn new(table_bits: u32, clock: fn() -> f64) -> Self {
        Self {
            table: vec![EMPTY; 1 << table_bits],
            age: 0,
            history: Box::new([[[0; 64]; 64]; 2]),
            clock,
        }
    }

    /// The best line for the side to move, or `None` if there is no legal move.
    pub fn search(
        &mut self,
        game: &Game,
        limits: Limits,
        report: &mut dyn FnMut(&Telemetry),
    ) -> Option<Telemetry> {
        let choices = game.board().legal_moves().len();
        if choices == 0 {
            return None;
        }
        let mut run = Run::new(self, game, limits.time_ms, report);
        let mut score = 0;
        for depth in 1..=limits.depth.clamp(1, MAX_PLY as i32 / 2) {
            // The first iteration always finishes, so there is always a move to play.
            run.may_stop = depth > 1;
            let found = run.aspirate(game.board(), depth, score);
            if run.stopped {
                break;
            }
            score = found;
            run.finish_depth(depth, score);
            let mate_proven = score.abs() >= MATE_BOUND && MATE - score.abs() < depth;
            // Another iteration would take longer than everything so far.
            let out_of_time = run.elapsed() > limits.time_ms * 0.55;
            if mate_proven || out_of_time || choices == 1 && depth >= 8 {
                break;
            }
        }
        run.latest.take()
    }

    /// Searches every root move with a full window, best first. Much slower than [`Engine::search`]
    /// at the same depth, but the scores of all moves are comparable. When the time runs out, the
    /// ranking is that of the last depth finished.
    pub fn rank_moves(
        &mut self,
        game: &Game,
        limits: Limits,
        report: &mut dyn FnMut(&Telemetry),
    ) -> Vec<Telemetry> {
        let board = *game.board();
        let mut run = Run::new(self, game, limits.time_ms, report);
        let mut ranked: Vec<(i32, Vec<Move>)> = Vec::new();
        'deepening: for depth in 1..=limits.depth {
            run.may_stop = depth > 1;
            let mut scored = Vec::with_capacity(ranked.len());
            for &m in board.legal_moves().iter() {
                let score = -run.descend(&board.make(m), depth - 1, -INFINITY, INFINITY, 1, true);
                if run.stopped {
                    break 'deepening;
                }
                run.extend_pv(0, m);
                scored.push((score, run.pv[0][..run.pv_len[0]].to_vec()));
            }
            scored.sort_by_key(|&(score, _)| -score);
            ranked = scored;
            if let Some((score, line)) = ranked.first() {
                run.pv[0][..line.len()].copy_from_slice(line);
                run.pv_len[0] = line.len();
                run.finish_depth(depth, *score);
            }
        }
        let Some(latest) = run.latest.take() else {
            return Vec::new();
        };
        ranked
            .into_iter()
            .map(|(score, pv)| Telemetry {
                score: Score::new(score),
                pv,
                ..latest.clone()
            })
            .collect()
    }
}

/// The state of one search.
struct Run<'a> {
    engine: &'a mut Engine,
    report: &'a mut dyn FnMut(&Telemetry),
    started: f64,
    reported: f64,
    deadline: f64,
    may_stop: bool,
    stopped: bool,
    nodes: u64,
    probes: u64,
    hits: u64,
    selective_depth: usize,
    /// Hashes of the game so far and of the line being searched.
    path: Vec<u64>,
    killers: [[Move; 2]; MAX_PLY],
    /// `pv[ply]` is the best line found from that ply on.
    pv: Vec<[Move; MAX_PLY]>,
    pv_len: [usize; MAX_PLY + 1],
    latest: Option<Telemetry>,
}

impl<'a> Run<'a> {
    fn new(
        engine: &'a mut Engine,
        game: &Game,
        time_ms: f64,
        report: &'a mut dyn FnMut(&Telemetry),
    ) -> Self {
        engine.age = engine.age.wrapping_add(1);
        for score in engine.history.as_flattened_mut().as_flattened_mut() {
            *score /= 4;
        }
        let started = (engine.clock)();
        Run {
            engine,
            report,
            started,
            reported: started,
            deadline: started + time_ms,
            may_stop: false,
            stopped: false,
            nodes: 0,
            probes: 0,
            hits: 0,
            selective_depth: 0,
            path: game.boards().iter().map(Board::hash).collect(),
            killers: [[Move::NONE; 2]; MAX_PLY],
            pv: vec![[Move::NONE; MAX_PLY]; MAX_PLY + 1],
            pv_len: [0; MAX_PLY + 1],
            latest: None,
        }
    }

    fn elapsed(&self) -> f64 {
        (self.engine.clock)() - self.started
    }

    fn finish_depth(&mut self, depth: i32, score: i32) {
        let telemetry = Telemetry {
            depth,
            selective_depth: self.selective_depth,
            nodes: self.nodes,
            time_ms: self.elapsed(),
            score: Score::new(score),
            tt_hit_rate: self.hits as f64 / self.probes.max(1) as f64,
            pv: self.pv[0][..self.pv_len[0]].to_vec(),
        };
        (self.report)(&telemetry);
        self.reported = (self.engine.clock)();
        self.latest = Some(telemetry);
    }

    /// Counts a node and now and then looks at the clock.
    fn count_node(&mut self, ply: usize) {
        self.nodes += 1;
        self.selective_depth = self.selective_depth.max(ply);
        if !self.nodes.is_multiple_of(POLL_INTERVAL) {
            return;
        }
        let now = (self.engine.clock)();
        if self.may_stop && now >= self.deadline {
            self.stopped = true;
        } else if now - self.reported >= REPORT_MS {
            self.reported = now;
            if let Some(latest) = &mut self.latest {
                latest.nodes = self.nodes;
                latest.time_ms = now - self.started;
                latest.selective_depth = self.selective_depth;
                latest.tt_hit_rate = self.hits as f64 / self.probes.max(1) as f64;
                (self.report)(latest);
            }
        }
    }

    /// Searches near the last score first; a narrow window cuts far more.
    fn aspirate(&mut self, board: &Board, depth: i32, guess: i32) -> i32 {
        if depth < 5 || guess.abs() >= MATE_BOUND {
            return self.negamax(board, depth, -INFINITY, INFINITY, 0, false);
        }
        let mut margin = 25;
        let (mut alpha, mut beta) = (guess - margin, guess + margin);
        loop {
            let score = self.negamax(board, depth, alpha, beta, 0, false);
            if self.stopped || alpha < score && score < beta {
                return score;
            }
            margin = if margin > 400 { INFINITY } else { margin * 3 };
            if score <= alpha {
                alpha = (score - margin).max(-INFINITY);
            } else {
                beta = (score + margin).min(INFINITY);
            }
        }
    }

    fn descend(
        &mut self,
        next: &Board,
        depth: i32,
        alpha: i32,
        beta: i32,
        ply: usize,
        null_allowed: bool,
    ) -> i32 {
        self.path.push(next.hash());
        let score = self.negamax(next, depth, alpha, beta, ply, null_allowed);
        self.path.pop();
        score
    }

    /// Makes `m` followed by the line of the next ply the best line at `ply`.
    fn extend_pv(&mut self, ply: usize, m: Move) {
        let len = self.pv_len[ply + 1].min(MAX_PLY - 1);
        let (head, tail) = self.pv.split_at_mut(ply + 1);
        head[ply][0] = m;
        head[ply][1..=len].copy_from_slice(&tail[0][..len]);
        self.pv_len[ply] = len + 1;
    }

    /// Whether this position already occurred, in the game or on the way here.
    fn repeated(&self, board: &Board) -> bool {
        let reversible = board.halfmove() as usize;
        self.path
            .iter()
            .rev()
            .take(reversible + 1)
            .skip(2)
            .step_by(2)
            .any(|&hash| hash == board.hash())
    }

    fn negamax(
        &mut self,
        board: &Board,
        depth: i32,
        alpha: i32,
        beta: i32,
        ply: usize,
        null_allowed: bool,
    ) -> i32 {
        self.pv_len[ply] = 0;
        let (mut alpha, mut beta) = (alpha, beta);
        let in_check = board.in_check();
        if ply > 0 {
            if board.insufficient_material() || self.repeated(board) {
                return 0;
            }
            // Mate on the hundredth ply still counts.
            if board.halfmove() >= 100 && !(in_check && board.legal_moves().is_empty()) {
                return 0;
            }
            // A shorter mate found elsewhere cannot be improved on here.
            alpha = alpha.max(ply as i32 - MATE);
            beta = beta.min(MATE - ply as i32 - 1);
            if alpha >= beta {
                return alpha;
            }
        }
        if ply >= MAX_PLY - 1 {
            return evaluate(board);
        }
        let depth = depth + i32::from(in_check);
        if depth <= 0 {
            return self.quiesce(board, alpha, beta, ply);
        }
        self.count_node(ply);
        if self.stopped {
            return 0;
        }

        let pv_node = beta - alpha > 1;
        let slot = board.hash() as usize & (self.engine.table.len() - 1);
        let entry = self.engine.table[slot];
        self.probes += 1;
        let mut table_move = Move::NONE;
        if entry.key == board.hash() && entry.depth >= 0 {
            self.hits += 1;
            table_move = entry.best;
            let score = from_table(i32::from(entry.score), ply);
            let usable = match entry.bound {
                Bound::Exact => true,
                Bound::Lower => score >= beta,
                Bound::Upper => score <= alpha,
            };
            if !pv_node && i32::from(entry.depth) >= depth && usable {
                return score;
            }
        }

        if !pv_node && !in_check && beta.abs() < MATE_BOUND {
            let standing = evaluate(board);
            // So far ahead that a shallow search will not change the verdict.
            if depth <= 5 && standing - 85 * depth >= beta {
                return standing;
            }
            // If passing still holds beta, a real move will too. Zugzwang is the exception, hence the
            // need for pieces.
            if null_allowed && depth >= 3 && standing >= beta && board.has_pieces(board.turn()) {
                let reduced = depth - 3 - depth / 4;
                let score =
                    -self.descend(&board.make_null(), reduced, -beta, 1 - beta, ply + 1, false);
                if self.stopped {
                    return 0;
                }
                if score >= beta {
                    return if score >= MATE_BOUND { beta } else { score };
                }
            }
        }

        let mut moves = board.legal_moves();
        if moves.is_empty() {
            return if in_check { ply as i32 - MATE } else { 0 };
        }
        let mut order = self.order(board, &moves, table_move, ply);

        let original_alpha = alpha;
        let (mut best, mut best_move) = (-INFINITY, Move::NONE);
        for i in 0..moves.len() {
            let m = pick(&mut moves, &mut order, i);
            let next = board.make(m);
            let quiet = m.is_quiet();
            let gives_check = next.in_check();
            // Late quiet moves near the leaves almost never matter.
            if !pv_node && !in_check && !gives_check && quiet && depth <= 3 && best > -MATE_BOUND {
                let enough = 5 + 3 * (depth * depth) as usize;
                if i >= enough {
                    continue;
                }
            }

            let mut score;
            if i == 0 {
                score = -self.descend(&next, depth - 1, -beta, -alpha, ply + 1, true);
            } else {
                let mut reduction = 0;
                if depth >= 3 && i >= 3 && quiet && !in_check && !gives_check {
                    reduction =
                        1 + i32::from(i >= 6) + i32::from(i >= 14) + depth / 8 - i32::from(pv_node);
                    reduction = reduction.clamp(0, depth - 2);
                }
                score = -self.descend(
                    &next,
                    depth - 1 - reduction,
                    -alpha - 1,
                    -alpha,
                    ply + 1,
                    true,
                );
                if score > alpha && reduction > 0 {
                    score = -self.descend(&next, depth - 1, -alpha - 1, -alpha, ply + 1, true);
                }
                if score > alpha && score < beta {
                    score = -self.descend(&next, depth - 1, -beta, -alpha, ply + 1, true);
                }
            }
            if self.stopped {
                return 0;
            }

            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    best_move = m;
                    self.extend_pv(ply, m);
                }
                if score >= beta {
                    if quiet {
                        self.reward(board, &moves[..i], m, depth, ply);
                    }
                    break;
                }
            }
        }

        let entry = self.engine.table[slot];
        if entry.key != board.hash()
            || entry.age != self.engine.age
            || depth >= i32::from(entry.depth) - 2
        {
            let bound = if best >= beta {
                Bound::Lower
            } else if best > original_alpha {
                Bound::Exact
            } else {
                Bound::Upper
            };
            self.engine.table[slot] = Entry {
                key: board.hash(),
                best: if best_move == Move::NONE {
                    table_move
                } else {
                    best_move
                },
                score: to_table(best, ply) as i16,
                depth: depth as i8,
                bound,
                age: self.engine.age,
            };
        }
        best
    }

    /// Plays out captures so that no position is judged in the middle of an exchange.
    fn quiesce(&mut self, board: &Board, alpha: i32, beta: i32, ply: usize) -> i32 {
        self.pv_len[ply] = 0;
        self.count_node(ply);
        if self.stopped {
            return 0;
        }
        let in_check = board.in_check();
        let mut alpha = alpha;
        let mut best = if in_check {
            ply as i32 - MATE
        } else {
            evaluate(board)
        };
        if ply >= MAX_PLY - 1 {
            return evaluate(board);
        }
        if best >= beta {
            return best;
        }
        alpha = alpha.max(best);
        let standing = best;

        let mut moves = if in_check {
            board.legal_moves()
        } else {
            board.forcing_moves()
        };
        let mut order = self.order(board, &moves, Move::NONE, ply);
        for i in 0..moves.len() {
            let m = pick(&mut moves, &mut order, i);
            if !in_check {
                // Losing exchanges are ordered last.
                if order[i] < 0 {
                    break;
                }
                let gain = board.piece_on(m.to()).map_or(100, |p| GAIN[p as usize]);
                if m.promotion().is_none() && standing + gain + 180 <= alpha {
                    continue;
                }
            }
            let score = -self.quiesce(&board.make(m), -beta, -alpha, ply + 1);
            if self.stopped {
                return 0;
            }
            if score > best {
                best = score;
                if score > alpha {
                    alpha = score;
                    self.extend_pv(ply, m);
                }
                if score >= beta {
                    break;
                }
            }
        }
        best
    }

    /// Ordering scores: table move, good captures by victim then attacker, killers, history, bad captures.
    fn order(&self, board: &Board, moves: &MoveList, table_move: Move, ply: usize) -> [i32; 256] {
        let mut order = [0; 256];
        let history = &self.engine.history[board.turn() as usize];
        for (score, &m) in order.iter_mut().zip(moves.iter()) {
            *score = if m == table_move {
                i32::MAX
            } else if !m.is_quiet() {
                let victim = board.piece_on(m.to()).map_or(0, |p| p as i32);
                let attacker = board.piece_on(m.from()).map_or(0, |p| p as i32);
                let promotion = m.promotion().map_or(0, |p| p as i32 * 20);
                let value = victim * 10 - attacker + promotion;
                if board.exchange_holds(m) {
                    2_000_000 + value
                } else {
                    value - 2_000_000
                }
            } else if m == self.killers[ply][0] {
                1_900_000
            } else if m == self.killers[ply][1] {
                1_800_000
            } else {
                history[m.from() as usize][m.to() as usize]
            };
        }
        order
    }

    /// Remembers a quiet move that refuted the position, and that the quiet moves before it did not.
    fn reward(&mut self, board: &Board, tried: &[Move], m: Move, depth: i32, ply: usize) {
        if self.killers[ply][0] != m {
            self.killers[ply][1] = self.killers[ply][0];
            self.killers[ply][0] = m;
        }
        const LIMIT: i32 = 16_384;
        let bonus = (depth * depth * 16).min(1600);
        let history = &mut self.engine.history[board.turn() as usize];
        let mut shift = |m: Move, bonus: i32| {
            let score = &mut history[m.from() as usize][m.to() as usize];
            *score += bonus - *score * bonus.abs() / LIMIT;
        };
        shift(m, bonus);
        for &other in tried.iter().filter(|other| other.is_quiet()) {
            shift(other, -bonus);
        }
    }
}

/// What a capture can win at most, for skipping hopeless ones.
const GAIN: [i32; 6] = [100, 320, 340, 510, 1000, 0];

/// Brings the best remaining move to position `i`. Cheaper than sorting, as most nodes cut early.
fn pick(moves: &mut MoveList, order: &mut [i32; 256], i: usize) -> Move {
    let mut best = i;
    for j in i + 1..moves.len() {
        if order[j] > order[best] {
            best = j;
        }
    }
    moves.swap(i, best);
    order.swap(i, best);
    moves[i]
}

/// Mates are stored as distance from the position, not from the root.
fn to_table(score: i32, ply: usize) -> i32 {
    if score >= MATE_BOUND {
        score + ply as i32
    } else if score <= -MATE_BOUND {
        score - ply as i32
    } else {
        score
    }
}

fn from_table(score: i32, ply: usize) -> i32 {
    if score >= MATE_BOUND {
        score - ply as i32
    } else if score <= -MATE_BOUND {
        score + ply as i32
    } else {
        score
    }
}
