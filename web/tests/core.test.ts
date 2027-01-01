import { beforeEach, expect, test } from "vitest";
import { Core, type Telemetry } from "../src/core.ts";
import { START_FEN } from "../src/position.ts";
import { createCore } from "./support.ts";

let core: Core;
beforeEach(async () => {
  core = await createCore();
});

test("the WebAssembly build counts moves exactly", () => {
  expect(core.perft(4)).toBe(197_281);
  core.loadFen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
  expect(core.perft(3)).toBe(97_862);
});

test("plays SAN and UCI and stops at the first illegal move", () => {
  expect(core.play("e4", "e7e5", "Nf3", "Ke3")).toBe(3);
  const state = core.state();
  expect(state.sans).toEqual(["e4", "e5", "Nf3"]);
  expect(state.moves).toEqual(["e2e4", "e7e5", "g1f3"]);
  expect(state.positions).toHaveLength(4);
  expect(state.positions[0]!.fen).toBe(START_FEN);
  expect(state.turn).toBe("b");
});

test("a bad FEN or PGN is explained and leaves the game alone", () => {
  core.play("e4");
  expect(core.loadFen("not a position")).not.toBe("");
  expect(core.loadFen("8/8/8/8/8/8/8/K7 w - - 0 1")).not.toBe("");
  expect(core.loadPgn("1. e4 e5 2. Ke3")).not.toBe("");
  expect(core.state().sans).toEqual(["e4"]);
});

test("PGN survives a round trip, with awkward names", () => {
  core.play("f3", "e5", "g4", "Qh4");
  const pgn = core.pgn('Zoë "Z"', "Back\\slash", "2027.01.01", core.state().result);
  expect(pgn).toContain('[White "Zoë \\"Z\\""]');
  expect(pgn).toContain("2. g4 Qh4# 0-1");
  core.loadFen(START_FEN);
  expect(core.loadPgn(pgn)).toBe("");
  expect(core.state()).toMatchObject({ status: "checkmate", winner: "b", result: "0-1", sans: ["f3", "e5", "g4", "Qh4#"] });
});

test("progress deepens and the last report is the answer", () => {
  const seen: Telemetry[] = [];
  core.onProgress = (telemetry) => seen.push(telemetry);
  const found = core.analyse(7, 10_000)!;
  expect(seen.length).toBeGreaterThan(1);
  expect(seen.map((t) => t.depth)).toEqual(seen.map((t) => t.depth).toSorted((a, b) => a - b));
  expect(found.depth).toBe(7);
  expect(found.nodes).toBeGreaterThan(1000);
  expect(found.pvSan).toHaveLength(found.pv.length);
  expect(core.play(...found.pv)).toBe(found.pv.length);
});

test("scores are from White's side", () => {
  core.loadFen("6k1/5ppp/8/8/8/8/q4PPP/6K1 b - - 0 1");
  expect(core.analyse(6, 10_000)!.score).toEqual({ mate: -1 });
});

test("openings are named, also by transposition, and book moves are legal", () => {
  core.play("e4", "e5", "Nf3", "Nc6", "Bc4");
  expect(core.state().positions[5]!.opening).toEqual({ eco: "C50", name: "Italian Game" });
  core.loadFen(START_FEN);
  core.play("e4", "e5", "Bc4", "Nc6", "Nf3");
  expect(core.state().positions[5]!.opening?.name).toBe("Italian Game");

  const first = new Set<string>();
  for (let seed = 0; seed < 40; seed++) {
    core.loadFen(START_FEN);
    let plies = 0;
    for (let move = core.bookMove(seed); move; move = core.bookMove(seed * 31 + plies)) {
      if (plies === 0) first.add(move);
      expect(core.state().legal).toContain(move);
      expect(core.play(move)).toBe(1);
      plies += 1;
    }
    expect(plies).toBeGreaterThanOrEqual(4);
  }
  expect(first.size).toBeGreaterThan(1);
});
