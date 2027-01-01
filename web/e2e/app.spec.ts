import { expect, type Page, test } from "@playwright/test";
import type { GameState } from "../src/core.ts";

interface Handle {
  locate(square: string, height?: number): { x: number; y: number };
  settled(): boolean;
  frames(): number;
  state(): GameState;
}
declare global {
  interface Window {
    grandmaster: Handle;
  }
}

const shots = process.env.SHOT_DIR ?? "shots";
const prefix = process.env.SHOT_PREFIX ?? "local";
const problems: string[] = [];

test.beforeEach(async ({ page }) => {
  problems.length = 0;
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      // Software rendering is slow to read pixels back for screenshots, and Chromium says so.
      if (!/GPU stall due to ReadPixels/.test(message.text())) problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("requestfailed", (request) => problems.push(`failed: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  await page.goto("./");
  await page.waitForFunction(() => window.grandmaster?.frames() > 0);
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

const shoot = async (page: Page, name: string) => {
  await settled(page);
  await page.screenshot({ path: `${shots}/${prefix}-${name}.png` });
};
const settled = (page: Page) => page.waitForFunction(() => window.grandmaster.settled());
const state = (page: Page) => page.evaluate(() => window.grandmaster.state());
const at = (page: Page, square: string, height = 0) =>
  page.evaluate(([s, h]) => window.grandmaster.locate(s, h), [square, height] as const);

async function clickMove(page: Page, from: string, to: string): Promise<void> {
  await settled(page);
  const a = await at(page, from, 0.25);
  await page.mouse.click(a.x, a.y);
  const b = await at(page, to);
  await page.mouse.click(b.x, b.y);
}

/** How many clearly different colours the board's picture has. */
async function colours(page: Page): Promise<number> {
  await settled(page);
  const png = (await page.locator("#board").screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) seen.add(((pixels[i]! >> 4) << 8) | ((pixels[i + 1]! >> 4) << 4) | (pixels[i + 2]! >> 4));
    return seen.size;
  }, png);
}

test("plays b4 on the 3D board and the engine answers with its thoughts on show", async ({ page }) => {
  expect(await page.evaluate(() => document.querySelector("canvas")!.getContext("webgl2") !== null)).toBe(true);
  expect(await colours(page)).toBeGreaterThan(60);
  await shoot(page, "marble");

  await page.locator(".opponent", { hasText: "Grandmaster WASM" }).click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await clickMove(page, "b2", "b4"); // not in its book, so it has to think
  await expect.poll(async () => (await state(page)).moves[0]).toBe("b2b4");
  await expect(page.locator("#status")).toHaveText("Grandmaster WASM is thinking.");
  await expect(page.locator("#depth")).toHaveText(/^\d+\/\d+$/);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${shots}/${prefix}-thinking.png` });

  await expect.poll(async () => (await state(page)).moves.length).toBe(2);
  expect((await state(page)).moves[1]).toMatch(/^(([a-h])7\2[65]|b8[ac]6|g8[fh]6)$/);
  expect(Number((await page.locator("#depth").textContent())!.split("/")[0])).toBeGreaterThanOrEqual(6);
  await expect(page.locator("#nps")).toHaveText(/^[\d.]+[kM]$/);
  await expect(page.locator("#tt")).toHaveText(/^\d+%$/);
  await expect(page.locator("#pv")).toHaveText(/^1\.\.\. \S+ 2\. \S+/);
  await expect(page.locator("#eval-text")).toHaveText(/^([+-]\d+\.\d|0\.0)$/);
  await expect(page.locator("#status")).toHaveText("Your move.");
});

test("flat view: drag a piece, themes, flip, history and undo", async ({ page }) => {
  await page.keyboard.press("2");
  await expect(page.locator("#flat")).toHaveAttribute("aria-pressed", "true");
  await settled(page);
  // Truly flat: every square is the same size on screen.
  const [a1, b1, a8, b8] = [await at(page, "a1"), await at(page, "b1"), await at(page, "a8"), await at(page, "b8")];
  expect(b1.x - a1.x).toBeCloseTo(b8.x - a8.x, 0);
  expect(a1.y - a8.y).toBeCloseTo((b1.x - a1.x) * 7, 0);

  const [from, to] = [await at(page, "g1"), await at(page, "f3")];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).moves.length).toBe(2);
  expect((await state(page)).sans[0]).toBe("Nf3");
  await shoot(page, "flat-marble");

  await page.locator("#theme").selectOption("obsidian");
  await shoot(page, "flat-obsidian");
  await page.locator("#flat").click();
  await expect(page.locator("#flat")).toHaveAttribute("aria-pressed", "false");
  expect(await colours(page)).toBeGreaterThan(40);
  await shoot(page, "obsidian");
  await page.locator("#theme").selectOption("neon");
  expect(await colours(page)).toBeGreaterThan(40);
  await shoot(page, "neon");

  const before = await at(page, "a1");
  await page.locator("#flip").click();
  await settled(page);
  expect((await at(page, "h8")).x).toBeCloseTo(before.x, 0);
  await shoot(page, "flipped");

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#status")).toHaveText("Looking back at move 1 of 2.");
  await page.keyboard.press("End");
  await page.locator("#undo").click();
  await expect.poll(async () => (await state(page)).moves.length).toBe(0);
});

test("a dropped piece goes back when the move is not allowed", async ({ page }) => {
  await page.keyboard.press("2");
  await settled(page);
  const [from, to] = [await at(page, "e2"), await at(page, "e5")];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await settled(page);
  expect((await state(page)).moves).toEqual([]);
  await clickMove(page, "e2", "e4");
  await expect.poll(async () => (await state(page)).moves[0]).toBe("e2e4");
});

test("tactics: a wrong move, a hint, then mate", async ({ page }) => {
  await page.getByRole("tab", { name: "Tactics" }).click();
  await expect(page.locator("#puzzles button")).toHaveCount(8);
  await page.getByRole("button", { name: /The Unlocked Door/ }).click();
  await expect(page.locator("#status")).toHaveText("White to move and mate in 1.");
  await clickMove(page, "d1", "d7");
  await expect(page.locator("#status")).toHaveText(/Not this one/);
  await expect(page.locator("#status")).toHaveText("White to move and mate in 1.");
  await page.locator("#hint").click();
  await expect(page.locator("#eval-text")).toHaveText("M1");
  await page.locator("#hint").click();
  await page.waitForTimeout(500);
  await shoot(page, "puzzle-hint");
  await clickMove(page, "d1", "d8");
  await expect(page.locator("#status")).toHaveText("Solved. That is mate.");
  await expect(page.locator("#puzzles .solved")).toHaveCount(1);
  await shoot(page, "puzzle-solved");
  await page.getByRole("button", { name: "Next puzzle" }).click();
  await expect(page.locator("#puzzles [aria-current]")).toContainText("No Room to Breathe");
});

test("studio: FEN in, promotion, PGN out and in again", async ({ page }) => {
  await page.getByRole("tab", { name: "Studio" }).click();
  await page.locator("#fen").fill("8/8/8/8 w - - 0 1");
  await page.getByRole("button", { name: "Load position" }).click();
  await expect(page.locator("#studio-note")).toHaveText(/^Not loaded: /);

  await page.locator("#fen").fill("7k/P7/8/8/8/8/8/K7 w - - 0 1");
  await page.getByRole("button", { name: "Load position" }).click();
  await expect(page.locator("#studio-note")).toHaveText("Position loaded.");
  await clickMove(page, "a7", "a8");
  await expect(page.locator("#promotion")).toBeVisible();
  await page.screenshot({ path: `${shots}/${prefix}-promotion.png` });
  await page.getByRole("button", { name: "Rook" }).click();
  await expect.poll(async () => (await state(page)).sans.length).toBe(2);
  expect((await state(page)).sans[0]).toBe("a8=R+");

  await page.getByRole("button", { name: "Show current" }).click();
  const pgn = await page.locator("#pgn").inputValue();
  expect(pgn).toContain('[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]');
  expect(pgn).toContain("1. a8=R+ K");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("grandmaster.pgn");

  await page.locator("#pgn").fill("1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0");
  await page.getByRole("button", { name: "Load game" }).click();
  await expect(page.locator("#banner-text")).toHaveText("Checkmate. White wins.");
  await expect(page.locator("#eval-text")).toHaveText("1-0");
  await shoot(page, "checkmate");
});

test("engines play each other; the rules check counts 4,865,609", async ({ page }) => {
  await page.locator("#perft").click();
  await expect(page.locator("#perft-result")).toContainText("4,865,609 sequences");
  await page.getByText("Watch", { exact: true }).click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await expect.poll(async () => (await state(page)).moves.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(6);
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.locator("#status")).toHaveText("Paused.");
  await shoot(page, "watch");
});

const milliseconds = async (page: Page, side: "w" | "b") => {
  const [minutes, seconds] = (await page.locator(`#time-${side}`).textContent())!.split(":").map(Number);
  return (minutes! * 60 + seconds!) * 1000 + Number(await page.locator(`#fraction-${side}`).textContent()) * 1000;
};

test("names the opening while it is played and takes moves from the book", async ({ page }) => {
  // A loaded game leaves both sides to the person.
  await page.getByRole("tab", { name: "Studio" }).click();
  await page.locator("#pgn").fill("1. e4");
  await page.getByRole("button", { name: "Load game" }).click();
  await expect(page.locator("#opening-line")).toHaveText("B00 King's Pawn Opening");
  await clickMove(page, "e7", "e5");
  await clickMove(page, "g1", "f3");
  await clickMove(page, "b8", "c6");
  await clickMove(page, "f1", "c4");
  await expect(page.locator("#opening-line")).toHaveText("C50 Italian Game");
  expect((await state(page)).sans).toEqual(["e4", "e5", "Nf3", "Nc6", "Bc4"]);
  await shoot(page, "italian-game");
  await page.locator("#book").getByRole("button", { name: "Bc5" }).click();
  await expect(page.locator("#opening-line")).toHaveText("C50 Italian Game: Giuoco Piano");
  await page.locator("#previous").click();
  await expect(page.locator("#opening-line")).toHaveText("C50 Italian Game");
});

test("answers from the book at once", async ({ page }) => {
  await page.getByRole("button", { name: "New game" }).first().click();
  const plies = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("#move-text")!;
    input.value = "e4";
    input.form!.requestSubmit();
    return window.grandmaster.state().moves.length;
  });
  expect(plies).toBe(2);
  await expect(page.locator("#pv")).toHaveText("Played from its opening book.");
});

test("blitz: clocks tick, moves earn two seconds, and resigning ends it", async ({ page }) => {
  await page.getByText("Blitz").click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await expect(page.locator("#clock-w")).toHaveClass(/running/);
  const started = await milliseconds(page, "w");
  await page.waitForTimeout(3000);
  const waited = await milliseconds(page, "w");
  expect(started - waited).toBeGreaterThan(2500);
  await page.locator("#move-text").fill("b4");
  await page.locator("#move-text").press("Enter");
  // White's clock stands still now, two seconds richer than when the move was made.
  const earned = await milliseconds(page, "w");
  expect(earned).toBeGreaterThan(waited);
  expect(earned).toBeLessThanOrEqual(waited + 2000);
  await expect.poll(async () => (await state(page)).moves.length).toBe(2);
  await expect(page.locator("#clock-w")).toHaveClass(/running/);
  expect(await milliseconds(page, "b")).toBeGreaterThan(178_000);
  await shoot(page, "blitz");
  await page.locator("#resign").click();
  await expect(page.locator("#banner-text")).toHaveText("White resigned. Black wins.");
  await expect(page.locator("#clock-w")).not.toHaveClass(/running/);
});

test("analyzes a game: graph, accuracy, grades and the missed move", async ({ page }) => {
  await page.getByRole("tab", { name: "Studio" }).click();
  await page.locator("#pgn").fill("1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0");
  await page.getByRole("button", { name: "Load game" }).click();
  await page.locator("#banner-review").click();
  await expect(page.locator("#review-result")).toBeVisible();
  for (const side of ["w", "b"]) await expect(page.locator(`#accuracy-${side}`)).toHaveText(/^\d+\.\d%$/);
  const [white, black] = await Promise.all(["w", "b"].map((side) => page.locator(`#accuracy-${side}`).textContent()));
  expect(parseFloat(white!)).toBeGreaterThan(parseFloat(black!));

  const graph = (await page.locator("#graph").boundingBox())!;
  await page.mouse.click(graph.x + (graph.width * 6) / 7, graph.y + graph.height / 2);
  await expect(page.locator("#status")).toHaveText("Looking back at move 6 of 7.");
  await expect(page.locator("#review-verdict")).toHaveText("3... Nf6 is a blunder.");
  await expect(page.locator("#review-advice")).toHaveText(/^Best was \S+\. Evaluation .+ to M1\.$/);
  await expect(page.locator(".moves [aria-current]")).toHaveText("Nf6??");
  await shoot(page, "review");

  await page.getByRole("tab", { name: "Play" }).click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await expect(page.locator("#review-result")).toHaveCSS("display", "none");
});

test("fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Rapid").click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await clickMove(page, "e2", "e4");
  await expect.poll(async () => (await state(page)).moves.length).toBe(2);
  await settled(page);
  await page.screenshot({ path: `${shots}/${prefix}-phone.png`, fullPage: true });
});

test("holds 60 FPS while the engine searches", async ({ page }) => {
  test.skip(process.env.GPU !== "1", "needs a graphics card");
  await page.locator(".opponent", { hasText: "Grandmaster WASM" }).click();
  await page.getByRole("button", { name: "New game" }).first().click();
  await clickMove(page, "b2", "b4");
  await expect(page.locator("#depth")).toHaveText(/^\d+\/\d+$/);
  const fps = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const [frames, started] = [window.grandmaster.frames(), performance.now()];
        setTimeout(() => resolve(((window.grandmaster.frames() - frames) * 1000) / (performance.now() - started)), 1500);
      }),
  );
  console.log(`${fps.toFixed(1)} FPS at ${await page.locator("#nps").textContent()} nodes per second`);
  expect(fps).toBeGreaterThan(57);
});
