import { expect, test, vi } from "vitest";
import { Session } from "../src/session.ts";
import { createCore, createSearcher } from "./support.ts";

async function setup() {
  const engine = await createSearcher();
  const session = new Session(await createCore(), engine, () => {}, {
    timeMs: 50,
    paceMs: 0,
    puzzleDelayMs: 1,
    random: () => 0.5,
  });
  return { session, engine };
}

const until = (condition: () => boolean) => vi.waitFor(() => expect(condition()).toBe(true), { timeout: 10_000, interval: 2 });

test("the engine answers a move and its thoughts are kept", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: 3 });
  expect(session.play("e5")).toBe(false);
  expect(session.play("a2a4")).toBe(true);
  expect(session.humanToMove).toBe(false);
  await until(() => session.state.moves.length === 2);
  expect(session.humanToMove).toBe(true);
  expect(session.telemetry!.pv[0]).toBe(session.state.moves[1]);
  expect(session.telemetryPly).toBe(1);
});

test("the engine opens when the person plays Black", async () => {
  const { session } = await setup();
  session.newGame({ w: 1, b: "human" });
  await until(() => session.humanToMove);
  expect(session.state.moves).toHaveLength(1);
  expect(session.canUndo).toBe(false);
});

test("a move made while the engine thinks for an older game never arrives", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: 1 });
  session.play("a4");
  session.newGame({ w: "human", b: 1 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(session.state.moves).toEqual([]);
});

test("undo returns to the person's turn, also while the engine thinks", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: 1 });
  session.play("a4");
  await until(() => session.humanToMove);
  session.play("h4");
  session.undo();
  expect(session.state.moves).toHaveLength(2);
  session.undo();
  expect(session.state.moves).toEqual([]);
  expect(session.canUndo).toBe(false);
});

test("looking back blocks moves and does not change the game", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: "human" });
  for (const move of ["e4", "e5", "Nf3"]) expect(session.play(move)).toBe(true);
  session.show(-5);
  expect(session.ply).toBe(0);
  expect(session.play("Nc6")).toBe(false);
  session.show(99);
  expect(session.play("Nc6")).toBe(true);
});

test("engines play each other and can be paused", async () => {
  const { session } = await setup();
  session.newGame({ w: 0, b: 1 });
  await until(() => session.state.moves.length >= 4);
  session.setPaused(true);
  const { length } = session.state.moves;
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(session.state.moves).toHaveLength(length);
  session.setPaused(false);
  await until(() => session.state.moves.length > length);
  session.setPaused(true);
});

test("hints solve all eight puzzles", async () => {
  const { session } = await setup();
  expect(session.puzzles).toHaveLength(8);
  for (let i = 0; i < 8; i++) {
    session.startPuzzle(i);
    for (let move = 0; move < session.puzzles[i]!.mateIn; move++) {
      await until(() => session.humanToMove);
      await session.suggest();
      expect(session.play(session.hint!)).toBe(true);
    }
    expect(session.puzzle!.feedback, session.puzzles[i]!.title).toBe("solved");
    expect(session.state.status).toBe("checkmate");
  }
  expect(session.solved.size).toBe(8);
});

test("a wrong puzzle move is called wrong and taken back", async () => {
  const { session } = await setup();
  session.startPuzzle(0);
  session.play("Rd7");
  expect(session.puzzle!.feedback).toBe("wrong");
  expect(session.humanToMove).toBe(false);
  await until(() => session.humanToMove);
  expect(session.state.moves).toEqual([]);
  expect(session.solved.size).toBe(0);
});

test("a bad FEN keeps the running game", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: "human" });
  session.play("e4");
  expect(session.newGame({ w: "human", b: 1 }, "nonsense")).not.toBe("");
  expect(session.state.sans).toEqual(["e4"]);
  expect(session.seats.b).toBe("human");
});

const bullet = { name: "Test", label: "", initialMs: 60_000, incrementMs: 0 };

test("the engine answers from its book at once, without a search", async () => {
  const { session, engine } = await setup();
  session.newGame({ w: "human", b: 3 });
  session.play("e4");
  expect(session.state.moves).toHaveLength(2);
  expect(session.humanToMove).toBe(true);
  expect(session.booked).toBe(true);
  expect(engine.tasks).toEqual([]);
});

test("an engine short of time thinks for less, and every level is limited", async () => {
  const { session, engine } = await setup();
  const budgets: number[] = [];
  for (const [level, initialMs] of [[3, 1_200], [3, 600], [0, 600]] as const) {
    session.newGame({ w: "human", b: level }, undefined, { ...bullet, initialMs });
    session.play("a4");
    await until(() => session.state.moves.length === 2);
    const task = engine.tasks.at(-1)!;
    budgets.push(task.kind === "think" ? task.timeMs : NaN);
  }
  expect(budgets[0]).toBeLessThanOrEqual(40);
  expect(budgets[1]).toBeLessThanOrEqual(20);
  expect(budgets[2]).toBeLessThanOrEqual(20);
});

test("running out of time loses, and nothing can be played after it", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: 1 }, undefined, { ...bullet, initialMs: 40 });
  expect(session.canUndo).toBe(false);
  await until(() => session.over);
  expect(session.state).toMatchObject({ status: "timeout", winner: "b", result: "0-1", legal: [] });
  expect(session.play("e4")).toBe(false);
  expect(session.clock!.remaining("w")).toBe(0);
  expect(session.clock!.running).toBeNull();
});

test("a bare king does not win on time", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: "human" }, "7k/8/8/8/8/8/P7/K7 w - - 0 1", { ...bullet, initialMs: 20 });
  await until(() => session.over);
  expect(session.state).toMatchObject({ status: "timeout", winner: null, result: "1/2-1/2" });
});

test("pausing stops the clock", async () => {
  const { session } = await setup();
  session.newGame({ w: 1, b: 1 }, undefined, bullet);
  session.setPaused(true);
  const side = session.state.turn;
  const left = session.clock!.remaining(side);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(session.clock!.remaining(side)).toBe(left);
  session.setPaused(false);
  expect(session.clock!.running).toBe(side);
  session.setPaused(true);
});

test("resigning while the engine thinks gives it the game", async () => {
  const { session } = await setup();
  session.newGame({ w: "human", b: 3 }, undefined, bullet);
  expect(session.canResign).toBe(false);
  session.play("a4");
  session.resign();
  expect(session.state).toMatchObject({ status: "resigned", winner: "b", result: "0-1" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(session.state.moves).toEqual(["a2a4"]);
});
