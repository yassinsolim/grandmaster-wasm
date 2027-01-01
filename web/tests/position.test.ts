import { expect, test } from "vitest";
import { formatCount, formatScore, numberedLine, whiteShare } from "../src/format.ts";
import { materialBalance, placementOf, START_FEN, transition } from "../src/position.ts";
import { createCore } from "./support.ts";

async function change(fen: string, move: string) {
  const core = await createCore();
  expect(core.loadFen(fen)).toBe("");
  expect(core.play(move)).toBe(1);
  const [before, after] = core.state().positions.map((p) => placementOf(p.fen));
  return {
    forwards: transition(before!, after!, move),
    backwards: transition(after!, before!, move),
  };
}

test("castling moves king and rook", async () => {
  const { forwards, backwards } = await change("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1");
  expect(forwards.glides).toEqual(expect.arrayContaining([{ from: "e1", to: "g1" }, { from: "h1", to: "f1" }]));
  expect(forwards.removed).toEqual([]);
  expect(backwards.glides).toEqual(expect.arrayContaining([{ from: "g1", to: "e1" }, { from: "f1", to: "h1" }]));
});

test("en passant removes the pawn that was passed", async () => {
  const { forwards, backwards } = await change("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1", "e5d6");
  expect(forwards).toEqual({ glides: [{ from: "e5", to: "d6" }], removed: ["d5"], added: [] });
  expect(backwards).toEqual({ glides: [{ from: "d6", to: "e5" }], removed: [], added: [["d5", "bP"]] });
});

test("a capturing promotion changes the piece, and back", async () => {
  const { forwards, backwards } = await change("1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a7b8q");
  expect(forwards).toEqual({ glides: [{ from: "a7", to: "b8", become: "wQ" }], removed: ["b8"], added: [] });
  expect(backwards).toEqual({ glides: [{ from: "b8", to: "a7", become: "wP" }], removed: [], added: [["b8", "bN"]] });
});

test("the piece named by the move goes, not a nearer twin", async () => {
  const { forwards } = await change("4k3/8/8/8/8/8/8/R2RK3 w - - 0 1", "a1c1");
  expect(forwards.glides).toEqual([{ from: "a1", to: "c1" }]);
});

test("material", () => {
  expect(materialBalance(placementOf(START_FEN))).toEqual({ white: [], black: [], lead: 0 });
  expect(materialBalance(placementOf("rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBN1 w - - 0 1"))).toEqual({
    white: ["Q"],
    black: ["R", "R"],
    lead: -1,
  });
});

test("numbers as shown", () => {
  expect([40, -130, 4, -4, 0].map((cp) => formatScore({ cp }))).toEqual(["+0.4", "-1.3", "0.0", "0.0", "0.0"]);
  expect([2, -3].map((mate) => formatScore({ mate }))).toEqual(["M2", "-M3"]);
  expect([950, 1500, 9_960, 999_499, 999_500, 1_234_567].map(formatCount)).toEqual(["950", "1.5k", "10k", "999k", "1.00M", "1.23M"]);
  expect(whiteShare({ cp: 0 })).toBeCloseTo(0.5);
  expect(whiteShare({ mate: -1 })).toBe(0);
  expect(whiteShare({ cp: 9000 })).toBeLessThan(whiteShare({ mate: 5 }));
});

test("lines are numbered from either side", () => {
  expect(numberedLine("8/8/8/8/8/8/8/8 b - - 0 12", ["Nf6", "Bg5", "h6"])).toBe("12... Nf6 13. Bg5 h6");
  expect(numberedLine("8/8/8/8/8/8/8/8 w - - 0 3", ["Nf3", "d6", "d4"])).toBe("3. Nf3 d6 4. d4");
});
