// The review tab: progress, evaluation graph, accuracy and the move on show.
import type { GameState, Score } from "./core.ts";
import { formatScore, numberedLine } from "./format.ts";
import { boundedCp, type Grade, GRADES, LIMIT_CP, type Review, type ReviewedMove, reviewGame } from "./review.ts";
import type { EngineClient } from "./worker/client.ts";

const WIDTH = 360;
const HEIGHT = 130;
const MARKS: Record<Grade, string> = { best: "Best", good: "Good", inaccuracy: "?!", mistake: "?", blunder: "??" };
const PHRASES: Record<Grade, string> = {
  best: "is the best move",
  good: "is good",
  inaccuracy: "is an inaccuracy",
  mistake: "is a mistake",
  blunder: "is a blunder",
};

const $ = (id: string) => document.getElementById(id)!;

export class ReviewPanel {
  private review: Review | null = null;
  private run: { start: string; moves: string[]; abort(): void } | null = null;
  private plies = 0;

  constructor(
    private readonly createEngine: () => EngineClient,
    private readonly show: (ply: number) => void,
    /** A review was finished. */
    private readonly changed: () => void,
  ) {
    const graph = $("graph");
    const pick = (event: PointerEvent) => {
      const { left, width } = graph.getBoundingClientRect();
      const share = Math.max(0, Math.min(1, (event.clientX - left) / width));
      this.show(Math.round(share * this.plies));
    };
    graph.addEventListener("pointerdown", (event) => {
      graph.setPointerCapture(event.pointerId);
      pick(event);
    });
    graph.addEventListener("pointermove", (event) => {
      if (event.buttons & 1) pick(event);
    });
  }

  get running(): boolean {
    return this.run !== null;
  }

  async start(state: GameState): Promise<void> {
    this.run?.abort();
    this.review = null;
    const controller = new AbortController();
    const engine = this.createEngine();
    const run = {
      start: state.positions[0]!.fen,
      moves: state.moves,
      abort: () => {
        controller.abort();
        engine.cancel();
      },
    };
    this.run = run;
    const progress = $("review-progress") as HTMLProgressElement;
    progress.value = 0;
    $("review-note").textContent = "Analyzing every move…";
    try {
      const review = await reviewGame(engine, state, controller.signal, (done, total) => {
        if (this.run !== run) return;
        progress.max = total;
        progress.value = done;
      });
      if (this.run !== run) return;
      this.review = review;
      this.draw();
    } catch (error) {
      if (this.run !== run) return;
      $("review-note").textContent = `The analysis failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      engine.close();
      if (this.run === run) {
        this.run = null;
        this.changed();
      }
    }
  }

  /** The best move the player of this ply missed, in UCI. */
  missed(ply: number): string | null {
    const move = this.move(ply);
    return move && move.grade !== "best" ? (move.best?.move ?? null) : null;
  }

  score(ply: number): Score | null {
    return this.review?.scores[ply] ?? null;
  }

  grade(ply: number): Grade | null {
    return this.move(ply)?.grade ?? null;
  }

  private move(ply: number): ReviewedMove | null {
    return this.review?.reviewed[ply - 1] ?? null;
  }

  /** Call before asking about a ply: drops a review of another game. */
  sync(state: GameState): void {
    const belongs = (to: { start: string; moves: string[] }) =>
      to.start === state.positions[0]!.fen && to.moves.every((move, i) => move === state.moves[i]);
    if (this.review && !belongs(this.review)) this.review = null;
    if (this.run && !belongs(this.run)) {
      const { run } = this;
      this.run = null;
      run.abort();
    }
  }

  render(state: GameState, ply: number): void {
    const { review, running } = this;
    $("review-progress").hidden = !running;
    $("review-result").hidden = !review;
    $("review-note").hidden = review !== null;
    if (!review) {
      if (!running && !$("review-note").textContent!.startsWith("The analysis failed")) {
        $("review-note").textContent = "Analyze a game to see where it was won and lost.";
      }
      return;
    }
    const at = Math.min(ply, this.plies);
    const x = (at / this.plies) * WIDTH;
    const cursor = $("graph-cursor");
    cursor.setAttribute("x1", String(x));
    cursor.setAttribute("x2", String(x));
    const graph = $("graph");
    graph.setAttribute("aria-valuemax", String(this.plies));
    graph.setAttribute("aria-valuenow", String(at));

    const move = this.move(ply);
    const verdict = $("review-verdict");
    const advice = $("review-advice");
    graph.setAttribute("aria-valuetext", move ? `${move.san} ${PHRASES[move.grade]}` : `Position ${at}`);
    if (!move) {
      verdict.textContent = ply === 0 ? "Starting position" : "Played after this analysis";
      verdict.dataset.grade = "";
      advice.textContent = "Click the graph or a move.";
      return;
    }
    verdict.textContent = `${numberedLine(state.positions[ply - 1]!.fen, [move.san])} ${PHRASES[move.grade]}.`;
    verdict.dataset.grade = move.grade;
    const change = move.san.endsWith("#")
      ? "Checkmate."
      : `Evaluation ${formatScore(review.scores[ply - 1]!)} to ${formatScore(review.scores[ply]!)}.`;
    advice.textContent = move.grade !== "best" && move.best ? `Best was ${move.best.san}. ${change}` : change;
  }

  private draw(): void {
    const review = this.review;
    if (!review) return;
    this.plies = review.moves.length;
    const points = review.scores.map((score, i) => {
      const x = (i / this.plies) * WIDTH;
      const y = ((LIMIT_CP - boundedCp(score)) / (2 * LIMIT_CP)) * HEIGHT;
      return [Number(x.toFixed(2)), Number(y.toFixed(2))] as const;
    });
    const line = points.map(([x, y]) => `${x},${y}`).join(" ");
    const dots = review.reviewed.map((move, i) => {
      if (move.grade === "best" || move.grade === "good") return "";
      const [x, y] = points[i + 1]!;
      return `<circle class="dot" data-grade="${move.grade}" cx="${x}" cy="${y}" r="4.5"/>`;
    });
    $("graph").innerHTML = `
      <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true">
        <polygon class="white" points="0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}"/>
        <line class="zero" x1="0" x2="${WIDTH}" y1="${HEIGHT / 2}" y2="${HEIGHT / 2}"/>
        <polyline class="curve" points="${line}"/>
        <line class="cursor" id="graph-cursor" y1="0" y2="${HEIGHT}"/>
        ${dots.join("")}
      </svg>`;
    for (const side of ["w", "b"] as const) {
      const accuracy = review.accuracy[side];
      $(`accuracy-${side}`).textContent = accuracy === null ? "–" : `${accuracy.toFixed(1)}%`;
      const own = review.reviewed.filter((move) => move.side === side);
      const cells = GRADES.map((grade) => {
        const cell = document.createElement("td");
        cell.textContent = String(own.filter((move) => move.grade === grade).length);
        cell.dataset.grade = grade;
        return cell;
      });
      const row = $(`accuracy-${side}`).parentElement!;
      row.replaceChildren(...[...row.children].slice(0, 2), ...cells);
    }
  }
}

/** The annotation a move gets in the move list; none for good moves. */
export const markOf = (grade: Grade | null): string => (grade && grade !== "best" && grade !== "good" ? MARKS[grade] : "");
