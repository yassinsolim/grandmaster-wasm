// Judges every move of a game by what it cost against the engine's choice.
import type { GameState, Score, Side } from "./core.ts";
import { turnOf } from "./position.ts";
import type { Searcher } from "./worker/client.ts";

export const GRADES = ["best", "good", "inaccuracy", "mistake", "blunder"] as const;
export type Grade = (typeof GRADES)[number];

/** Evaluations stop counting here, so that winning by less is no blunder. Mates count as this much. */
export const LIMIT_CP = 1000;

export interface ReviewedMove {
  side: Side;
  san: string;
  grade: Grade;
  /** Centipawns lost against the best move. */
  loss: number;
  /** 0 to 100. */
  accuracy: number;
  /** The engine's choice in UCI and SAN; null where the game was already drawn. */
  best: { move: string; san: string } | null;
}

export interface Review {
  start: string;
  moves: string[];
  /** The evaluation of every position, one more than `moves`. */
  scores: Score[];
  reviewed: ReviewedMove[];
  /** Mean accuracy; null for a side that has not moved. */
  accuracy: Record<Side, number | null>;
}

/** From White's side, within ±`LIMIT_CP`. */
export function boundedCp(score: Score): number {
  if ("mate" in score) return score.mate > 0 ? LIMIT_CP : -LIMIT_CP;
  return Math.max(-LIMIT_CP, Math.min(LIMIT_CP, score.cp));
}

export function classify(loss: number, isBest: boolean): Grade {
  if (isBest) return "best";
  if (loss < 50) return "good";
  if (loss < 100) return "inaccuracy";
  return loss < 200 ? "mistake" : "blunder";
}

/** Chance to win in percent for the side this evaluation favours; the curve Lichess fitted to its games. */
const winChance = (cp: number): number => 100 / (1 + Math.exp(-0.00368208 * cp));

/** Accuracy of a move in percent, from the evaluation before and after it, both for its player. */
export function moveAccuracy(before: number, after: number): number {
  const lost = Math.max(0, winChance(before) - winChance(after));
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * lost) - 3.1668));
}

export interface Evaluation {
  score: Score;
  best: { move: string; san: string } | null;
}

/** `evaluations` has one entry per position of the game. */
export function buildReview(state: GameState, evaluations: Evaluation[]): Review {
  const reviewed = state.moves.map((move, i): ReviewedMove => {
    const side = turnOf(state.positions[i]!.fen);
    const sign = side === "w" ? 1 : -1;
    const { score, best } = evaluations[i]!;
    const san = state.sans[i]!;
    const isBest = move === best?.move || san.endsWith("#");
    const before = sign * boundedCp(score);
    // A search can rate the position after its own choice a little lower; that is no mistake.
    const after = isBest ? before : Math.min(before, sign * boundedCp(evaluations[i + 1]!.score));
    const loss = before - after;
    return { side, san, grade: classify(loss, isBest), loss, accuracy: moveAccuracy(before, after), best };
  });
  const mean = (side: Side) => {
    const own = reviewed.filter((move) => move.side === side);
    return own.length === 0 ? null : own.reduce((sum, move) => sum + move.accuracy, 0) / own.length;
  };
  return {
    start: state.positions[0]!.fen,
    moves: state.moves,
    scores: evaluations.map(({ score }) => score),
    reviewed,
    accuracy: { w: mean("w"), b: mean("b") },
  };
}

/** Evaluates every position of the game; null if `signal` aborts it. */
export async function reviewGame(
  engine: Searcher,
  state: GameState,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<Review | null> {
  const total = state.positions.length;
  const evaluations = new Array<Evaluation>(total);
  // Backwards, so that the hash table already knows what each move led to.
  for (let i = total - 1; i >= 0; i--) {
    const last = i === total - 1;
    if (last && state.status === "checkmate") {
      evaluations[i] = { score: { mate: state.winner === "w" ? 1 : -1 }, best: null };
    } else if (last && ["stalemate", "threefold", "fifty-moves", "insufficient"].includes(state.status)) {
      evaluations[i] = { score: { cp: 0 }, best: null };
    } else {
      // Without the moves before it: an imported game may go on after a repetition nobody claimed.
      const line = { start: state.positions[i]!.fen, moves: [] };
      const found = await engine.search(line, { kind: "analyse", depth: 14, timeMs: 250 }, () => {});
      if (signal.aborted) return null;
      evaluations[i] = found
        ? { score: found.score, best: { move: found.pv[0]!, san: found.pvSan[0]! } }
        : { score: { cp: 0 }, best: null };
    }
    onProgress(total - i, total);
  }
  return buildReview(state, evaluations);
}
