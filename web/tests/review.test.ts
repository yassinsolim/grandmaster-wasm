import { expect, test } from "vitest";
import { buildReview, classify, moveAccuracy, reviewGame } from "../src/review.ts";
import { createCore, createSearcher } from "./support.ts";

test("moves are graded by the centipawns they lose", () => {
  expect([0, 49, 50, 99, 100, 199, 200, 900].map((loss) => classify(loss, false))).toEqual([
    "good", "good", "inaccuracy", "inaccuracy", "mistake", "mistake", "blunder", "blunder",
  ]);
  expect(classify(0, true)).toBe("best");
});

test("accuracy falls as more is lost and stays within 0 and 100", () => {
  for (const before of [-600, 0, 35, 800]) {
    let previous = 100;
    expect(moveAccuracy(before, before)).toBeCloseTo(100, 3);
    for (let after = before - 20; after >= -1000; after -= 20) {
      const accuracy = moveAccuracy(before, after);
      if (previous > 0) expect(accuracy).toBeLessThan(previous);
      else expect(accuracy).toBe(0);
      expect(accuracy).toBeGreaterThanOrEqual(0);
      previous = accuracy;
    }
  }
});

test("losses count for the player who moved", async () => {
  const core = await createCore();
  core.play("e4", "e5", "Nf3");
  const other = { move: "a2a3", san: "a3" };
  const at = (cp: number) => ({ score: { cp }, best: other });
  // White drops 60; then Black, now better, drops 250; then White gains.
  const { reviewed, accuracy } = buildReview(core.state(), [at(30), at(-30), at(220), at(300)]);
  expect(reviewed.map(({ side, loss, grade }) => [side, loss, grade])).toEqual([
    ["w", 60, "inaccuracy"],
    ["b", 250, "blunder"],
    ["w", 0, "good"],
  ]);
  expect(accuracy.w!).toBeGreaterThan(accuracy.b!);
});

test("the engine finds the blunder in a short game and the move that was missed", async () => {
  const core = await createCore();
  core.play("e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#");
  const progress: number[] = [];
  const review = (await reviewGame(await createSearcher(), core.state(), new AbortController().signal, (done) => progress.push(done)))!;
  expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(review.reviewed[5]).toMatchObject({ san: "Nf6", grade: "blunder" });
  expect(review.reviewed[5]!.best!.move).not.toBe("g8f6");
  expect(review.reviewed[6]).toMatchObject({ grade: "best", loss: 0, accuracy: 100 });
  expect(review.scores.at(-1)).toEqual({ mate: 1 });
  expect(review.accuracy.w!).toBeGreaterThan(review.accuracy.b!);
});

test("a side without moves has no accuracy, and an abort gives no review", async () => {
  const core = await createCore();
  core.play("e4");
  const signal = new AbortController();
  const review = await reviewGame(await createSearcher(), core.state(), signal.signal, () => {});
  expect(review!.accuracy.b).toBeNull();
  signal.abort();
  expect(await reviewGame(await createSearcher(), core.state(), signal.signal, () => {})).toBeNull();
});
