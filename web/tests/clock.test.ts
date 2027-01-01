import { expect, test } from "vitest";
import { ChessClock, formatClock, moveBudget, TIME_CONTROLS } from "../src/clock.ts";

const blitz = TIME_CONTROLS.find(({ label }) => label === "3+2")!;

test("only the side to move loses time, and a move earns the increment", () => {
  let now = 0;
  const clock = new ChessClock(blitz, () => now);
  now = 500;
  expect(clock.remaining("w")).toBe(180_000);
  clock.start("w");
  now = 10_500;
  expect([clock.remaining("w"), clock.remaining("b")]).toEqual([170_000, 180_000]);
  clock.press();
  now = 11_500;
  expect([clock.remaining("w"), clock.remaining("b")]).toEqual([172_000, 179_000]);
  clock.stop();
  now = 99_000;
  clock.press();
  expect([clock.remaining("w"), clock.remaining("b")]).toEqual([172_000, 179_000]);
});

test("a clock never goes below zero", () => {
  let now = 0;
  const clock = new ChessClock(blitz, () => now);
  clock.start("b");
  now = 200_000;
  expect(clock.remaining("b")).toBe(0);
});

test("the engine's time shrinks with its clock and always leaves some", () => {
  for (const { incrementMs } of TIME_CONTROLS) {
    let previous = Infinity;
    for (let left = 600_000; left > 10; left *= 0.8) {
      const budget = moveBudget(left, incrementMs);
      expect(budget).toBeLessThanOrEqual(previous);
      expect(budget).toBeLessThan(left / 2);
      previous = budget;
    }
  }
  expect(moveBudget(60_000, 2_000)).toBeGreaterThan(moveBudget(60_000, 0));
});

test("clock faces", () => {
  expect(formatClock(180_000)).toEqual(["3:00", ".0"]);
  expect(formatClock(65_432.9)).toEqual(["1:05", ".4"]);
  expect(formatClock(9_007.8)).toEqual(["0:09", ".007"]);
  expect(formatClock(0)).toEqual(["0:00", ".000"]);
});
