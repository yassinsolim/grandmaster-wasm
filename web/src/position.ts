// Squares and piece placement as the board view needs them. The rules live in the engine.
import type { Side } from "./core.ts";

/** Colour and kind, e.g. "wN". */
export type PieceCode = `${Side}${Kind}`;
export type Kind = "P" | "N" | "B" | "R" | "Q" | "K";
export type Placement = Map<string, PieceCode>;

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export const squareName = (file: number, rank: number): string => "abcdefgh"[file]! + (rank + 1);
export const fileOf = (square: string): number => square.charCodeAt(0) - 97;
export const rankOf = (square: string): number => square.charCodeAt(1) - 49;

export function placementOf(fen: string): Placement {
  const placement: Placement = new Map();
  fen.split(" ")[0]!.split("/").forEach((row, i) => {
    let file = 0;
    for (const c of row) {
      if (c >= "1" && c <= "8") {
        file += Number(c);
        continue;
      }
      const side = c === c.toUpperCase() ? "w" : "b";
      placement.set(squareName(file, 7 - i), `${side}${c.toUpperCase() as Kind}`);
      file += 1;
    }
  });
  return placement;
}

export const turnOf = (fen: string): Side => (fen.split(" ")[1] === "b" ? "b" : "w");

export interface Glide {
  from: string;
  to: string;
  /** What the piece turns into on arrival: a promotion, or one taken back. */
  become?: PieceCode;
}

export interface Transition {
  glides: Glide[];
  removed: string[];
  added: [square: string, piece: PieceCode][];
}

const distance = (a: string, b: string): number =>
  Math.hypot(fileOf(a) - fileOf(b), rankOf(a) - rankOf(b));

/** How pieces travel from one position to another. `move` (UCI) decides which of two equal pieces went. */
export function transition(before: Placement, after: Placement, move?: string): Transition {
  const left = [...before].filter(([square, piece]) => after.get(square) !== piece);
  let arrived = [...after].filter(([square, piece]) => before.get(square) !== piece);
  const glides: Glide[] = [];
  const ends = move ? [move.slice(0, 2), move.slice(2, 4)] : [];

  const settle = (fits: (from: string, piece: PieceCode, to: string, target: PieceCode) => boolean) => {
    arrived = arrived.filter(([to, target]) => {
      const candidates = left.filter(([from, piece]) => fits(from, piece, to, target));
      if (candidates.length === 0) return true;
      const best = candidates.reduce((a, b) => (distance(b[0], to) < distance(a[0], to) ? b : a));
      left.splice(left.indexOf(best), 1);
      glides.push(best[1] === target ? { from: best[0], to } : { from: best[0], to, become: target });
      return false;
    });
  };
  // The move itself, forwards or taken back, including a promotion.
  settle((from, piece, to, target) => from !== to && ends.includes(from) && ends.includes(to) && piece[0] === target[0]);
  settle((_, piece, __, target) => piece === target);
  return { glides, removed: left.map(([square]) => square), added: arrived };
}

const VALUES: Record<Kind, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

/** Pieces each side has more of, strongest first, and White's lead in points. */
export function materialBalance(placement: Placement): { white: Kind[]; black: Kind[]; lead: number } {
  const surplus: Record<Kind, number> = { Q: 0, R: 0, B: 0, N: 0, P: 0, K: 0 };
  for (const piece of placement.values()) surplus[piece[1] as Kind] += piece[0] === "w" ? 1 : -1;
  const white: Kind[] = [];
  const black: Kind[] = [];
  let lead = 0;
  for (const [kind, count] of Object.entries(surplus) as [Kind, number][]) {
    (count > 0 ? white : black).push(...Array<Kind>(Math.abs(count)).fill(kind));
    lead += count * VALUES[kind];
  }
  return { white, black, lead };
}
