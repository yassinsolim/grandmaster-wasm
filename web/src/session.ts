// What is being played and by whom. Knows nothing about the page, so tests can drive it directly.
import type { Core, GameState, Puzzle, Side, Telemetry } from "./core.ts";
import { START_FEN, turnOf } from "./position.ts";
import type { Searcher } from "./worker/client.ts";
import type { Line, Task } from "./worker/protocol.ts";

/** A person, or an engine level from 0 to 3. */
export type Seat = "human" | number;

export const LEVELS = [
  { name: "Club Casual", rating: "~1000", style: "Plays loosely and sometimes misses your reply." },
  { name: "Tactician", rating: "~1500", style: "Goes for checks, captures and your king." },
  { name: "Master", rating: "~1900", style: "Calculates cleanly and gives little away." },
  { name: "Grandmaster WASM", rating: "Max", style: "Searches as deep as its time allows." },
] as const;

export interface PuzzleRun {
  index: number;
  feedback: "ready" | "right" | "wrong" | "solved";
  hintLevel: 0 | 1 | 2;
}

export type SessionEvent =
  /** The board or anything around it changed. */
  | { type: "change" }
  | { type: "move"; san: string }
  | { type: "telemetry" };

export interface SessionOptions {
  /** Thinking time of the strongest level. */
  timeMs: number;
  /** Shortest time an engine takes over a move, so that its thoughts can be seen. */
  paceMs: number;
  /** Pause before a puzzle's reply, or before a wrong move is taken back. */
  puzzleDelayMs: number;
  random(): number;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class Session {
  seats: Record<Side, Seat> = { w: "human", b: 1 };
  state: GameState;
  /** The position on show; `state.moves.length` is the current one. */
  ply = 0;
  thinking = false;
  paused = false;
  analysing = false;
  telemetry: Telemetry | null = null;
  /** The ply `telemetry` was computed at. */
  telemetryPly = 0;
  /** Suggested move in UCI. */
  hint: string | null = null;
  puzzle: PuzzleRun | null = null;
  readonly solved = new Set<number>();
  readonly puzzles: Puzzle[];
  error: string | null = null;
  /** Changes whenever running work becomes outdated. */
  private epoch = 0;

  constructor(
    private readonly core: Core,
    private readonly engine: Searcher,
    private readonly emit: (event: SessionEvent) => void,
    private readonly options: SessionOptions,
  ) {
    this.puzzles = core.puzzles();
    core.loadFen(START_FEN);
    this.state = core.state();
  }

  get live(): boolean {
    return this.ply === this.state.moves.length;
  }

  get over(): boolean {
    return this.state.status !== "playing";
  }

  /** Whether the person at the board may move now. */
  get humanToMove(): boolean {
    if (!this.live || this.over) return false;
    if (this.puzzle) return this.puzzle.feedback === "ready" || (this.puzzle.feedback === "right" && !this.thinking);
    return this.seats[this.state.turn] === "human";
  }

  get watching(): boolean {
    return !this.puzzle && this.seats.w !== "human" && this.seats.b !== "human";
  }

  newGame(seats: Record<Side, Seat>, fen = START_FEN): string {
    const error = this.core.loadFen(fen);
    if (error) return error;
    this.seats = seats;
    this.begin();
    return "";
  }

  /** Replaces the game by a PGN and hands both sides to the person, to look through it. */
  loadPgn(pgn: string): string {
    const error = this.core.loadPgn(pgn);
    if (error) return error;
    this.seats = { w: "human", b: "human" };
    this.begin();
    return "";
  }

  private begin(): void {
    this.interrupt();
    this.puzzle = null;
    this.paused = false;
    this.telemetry = null;
    this.refresh();
    void this.advance();
  }

  startPuzzle(index: number): void {
    this.interrupt();
    this.core.loadFen(this.puzzles[index]!.fen);
    this.puzzle = { index, feedback: "ready", hintLevel: 0 };
    this.telemetry = null;
    this.analysing = false;
    this.refresh();
  }

  /** Plays a move of the person at the board, in UCI or SAN; false if it is not allowed. */
  play(move: string): boolean {
    if (!this.humanToMove || this.core.play(move) !== 1) return false;
    this.interrupt();
    this.refresh(true);
    void (this.puzzle ? this.judge(this.puzzle) : this.advance());
    return true;
  }

  private async judge(puzzle: PuzzleRun): Promise<void> {
    const epoch = this.epoch;
    const mine = Math.ceil(this.state.moves.length / 2);
    const left = this.puzzles[puzzle.index]!.mateIn - mine;
    if (!this.core.isLost(left)) {
      puzzle.feedback = "wrong";
      this.emit({ type: "change" });
      await pause(this.options.puzzleDelayMs * 3);
      if (epoch !== this.epoch) return;
      this.core.undo(1);
      puzzle.feedback = "ready";
      this.refresh();
      return;
    }
    puzzle.hintLevel = 0;
    if (this.state.status === "checkmate") {
      puzzle.feedback = "solved";
      this.solved.add(puzzle.index);
      this.emit({ type: "change" });
      return;
    }
    puzzle.feedback = "right";
    this.thinking = true;
    this.emit({ type: "change" });
    await pause(this.options.puzzleDelayMs);
    if (epoch !== this.epoch) return;
    this.thinking = false;
    this.core.play(this.core.longestDefence(left));
    this.refresh(true);
  }

  /** Lets the engine move if it is its turn, or analyse if asked to. */
  private async advance(): Promise<void> {
    if (this.over || this.puzzle) return;
    const seat = this.seats[this.state.turn];
    if (seat === "human") {
      if (this.analysing) await this.analyse();
      return;
    }
    if (this.paused) return;
    const epoch = this.epoch;
    const started = performance.now();
    this.thinking = true;
    this.emit({ type: "change" });
    const seed = Math.floor(this.options.random() * 2 ** 32);
    const timeMs = seat === 2 ? this.options.timeMs / 2 : this.options.timeMs;
    const found = await this.search({ kind: "think", level: seat, timeMs, seed });
    if (epoch !== this.epoch) return;
    if (found) await pause(Math.max(0, this.options.paceMs - (performance.now() - started)));
    if (epoch !== this.epoch) return;
    this.thinking = false;
    if (found) {
      this.core.play(found.pv[0]!);
      this.refresh(true);
      void this.advance();
    } else {
      this.emit({ type: "change" });
    }
  }

  private async analyse(): Promise<void> {
    await this.search({ kind: "analyse", depth: 40, timeMs: 15_000 });
  }

  private async search(task: Task): Promise<Telemetry | null> {
    const epoch = this.epoch;
    const ply = this.state.moves.length;
    const show = (telemetry: Telemetry) => {
      if (epoch !== this.epoch) return;
      this.telemetry = telemetry;
      this.telemetryPly = ply;
      this.emit({ type: "telemetry" });
    };
    try {
      const found = await this.engine.search(this.line(), task, show);
      if (found) show(found);
      return found;
    } catch (error) {
      if (epoch === this.epoch) {
        this.error = error instanceof Error ? error.message : String(error);
        this.emit({ type: "change" });
      }
      return null;
    }
  }

  line(): Line {
    return { start: this.state.positions[0]!.fen, moves: this.state.moves };
  }

  async suggest(): Promise<void> {
    if (!this.humanToMove) return;
    const puzzle = this.puzzle;
    this.interrupt();
    const epoch = this.epoch;
    const found = await this.search(
      puzzle ? { kind: "analyse", depth: 40, timeMs: 5_000 } : { kind: "analyse", depth: 40, timeMs: 900 },
    );
    if (epoch !== this.epoch || !found) return;
    if (puzzle) puzzle.hintLevel = puzzle.hintLevel === 0 ? 1 : 2;
    this.hint = found.pv[0]!;
    this.emit({ type: "change" });
    if (!puzzle && this.analysing) void this.analyse();
  }

  /** Takes back to the last position where a person was to move; one move when there is none. */
  undo(): void {
    if (this.puzzle || !this.canUndo) return;
    const { positions, moves } = this.state;
    let target = moves.length - 1;
    if (this.watching) this.paused = true;
    else while (this.seats[turnOf(positions[target]!.fen)] !== "human") target -= 1;
    this.interrupt();
    this.core.undo(moves.length - target);
    this.refresh();
    void this.advance();
  }

  get canUndo(): boolean {
    const { positions } = this.state;
    if (this.puzzle) return false;
    if (this.watching) return positions.length > 1;
    return positions.slice(0, -1).some(({ fen }) => this.seats[turnOf(fen)] === "human");
  }

  /** Shows another position of the game without changing it. */
  show(ply: number): void {
    const bounded = Math.max(0, Math.min(ply, this.state.moves.length));
    if (bounded === this.ply) return;
    this.ply = bounded;
    this.emit({ type: "change" });
  }

  setAnalysing(on: boolean): void {
    if (this.analysing === on || this.puzzle) return;
    this.analysing = on;
    if (!this.thinking) {
      this.interrupt();
      void this.advance();
    }
    this.emit({ type: "change" });
  }

  setPaused(on: boolean): void {
    if (this.paused === on) return;
    this.paused = on;
    this.interrupt();
    this.emit({ type: "change" });
    void this.advance();
  }

  /** Drops running searches and pending replies. */
  private interrupt(): void {
    this.epoch += 1;
    this.engine.cancel();
    this.thinking = false;
    this.hint = null;
    this.error = null;
  }

  private refresh(moved = false): void {
    const following = !moved || this.live;
    this.hint = null;
    this.state = this.core.state();
    if (following) this.ply = this.state.moves.length;
    this.emit({ type: "change" });
    if (moved) this.emit({ type: "move", san: this.state.sans.at(-1)! });
  }
}
