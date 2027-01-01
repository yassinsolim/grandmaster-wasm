import type { GameState, Score } from "./core.ts";

/** "+0.4", "-1.3", "0.0", "M2" or "-M2", from White's side. */
export function formatScore(score: Score): string {
  if ("mate" in score) return score.mate < 0 ? `-M${-score.mate}` : `M${score.mate}`;
  const pawns = (score.cp / 100).toFixed(1);
  if (Number(pawns) === 0) return "0.0";
  return score.cp > 0 ? `+${pawns}` : pawns;
}

/** White's part of the evaluation bar, 0 to 1. */
export function whiteShare(score: Score): number {
  if ("mate" in score) return score.mate > 0 ? 1 : 0;
  return 0.03 + 0.94 / (1 + Math.exp(-score.cp / 250));
}

export function formatCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${(n / 1000).toFixed(n < 9_950 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(n < 9_950_000 ? 2 : 1)}M`;
}

export function describeEnd(state: GameState): string {
  switch (state.status) {
    case "playing":
      return "";
    case "checkmate":
      return `Checkmate. ${state.winner === "w" ? "White" : "Black"} wins.`;
    case "stalemate":
      return "Draw by stalemate.";
    case "threefold":
      return "Draw: the position occurred three times.";
    case "fifty-moves":
      return "Draw: fifty moves without a capture or pawn move.";
    case "insufficient":
      return "Draw: neither side can give mate.";
    case "timeout":
      return state.winner
        ? `${state.winner === "w" ? "White" : "Black"} wins on time.`
        : "Draw: time ran out, but a bare king cannot win.";
    case "resigned":
      return state.winner === "w" ? "Black resigned. White wins." : "White resigned. Black wins.";
  }
}

/** Numbered line, e.g. "12... Nf6 13. Bg5", for a position with this FEN. */
export function numberedLine(fen: string, sans: string[]): string {
  const fields = fen.split(" ");
  let number = Number(fields[5] ?? 1);
  let black = fields[1] === "b";
  const words: string[] = [];
  sans.forEach((san, i) => {
    if (!black) words.push(`${number}.`);
    else if (i === 0) words.push(`${number}...`);
    words.push(san);
    if (black) number += 1;
    black = !black;
  });
  return words.join(" ");
}
