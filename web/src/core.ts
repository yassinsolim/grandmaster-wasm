// Typed access to the WebAssembly engine. See crates/grandmaster-wasm/src/lib.rs for the protocol.

export type Side = "w" | "b";

export type GameStatus =
  | "playing"
  | "checkmate"
  | "stalemate"
  | "threefold"
  | "fifty-moves"
  | "insufficient"
  // Not known to the rules; the session sets these.
  | "timeout"
  | "resigned";

export interface Position {
  fen: string;
  /** Square of the king in check. */
  check: string | null;
  /** Set where an opening gets its name, not after it. */
  opening: { eco: string; name: string } | null;
  /** Moves in SAN that the opening book knows here. */
  book: string[];
}

export interface GameState {
  turn: Side;
  status: GameStatus;
  /** PGN result token. */
  result: string;
  winner: Side | null;
  /** Legal moves in UCI notation; empty once the game is over. */
  legal: string[];
  moves: string[];
  sans: string[];
  /** One more than `moves`: the start, then the position after each move. */
  positions: Position[];
}

/** From White's side: positive is good for White. */
export type Score = { cp: number } | { mate: number };

export interface Telemetry {
  depth: number;
  selectiveDepth: number;
  nodes: number;
  timeMs: number;
  nps: number;
  ttHitRate: number;
  score: Score;
  pv: string[];
  pvSan: string[];
}

export interface Puzzle {
  title: string;
  theme: string;
  fen: string;
  mateIn: number;
}

interface Exports {
  memory: WebAssembly.Memory;
  input(length: number): number;
  output(): number;
  load_fen(): number;
  load_pgn(): number;
  play(): number;
  undo(count: number): void;
  state(): number;
  pgn(): number;
  book_move(seed: number): number;
  think(level: number, timeMs: number, seed: number): number;
  analyse(depth: number, timeMs: number): number;
  puzzles(): number;
  is_lost(moves: number): number;
  longest_defence(moves: number): number;
  perft(depth: number): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Core {
  onProgress: ((telemetry: Telemetry) => void) | undefined;
  private wasm!: Exports;

  static async create(module: WebAssembly.Module): Promise<Core> {
    const core = new Core();
    const instance = await WebAssembly.instantiate(module, {
      env: {
        now: () => performance.now(),
        progress: (length: number) => core.onProgress?.(JSON.parse(core.read(length))),
      },
    });
    core.wasm = instance.exports as unknown as Exports;
    return core;
  }

  private write(text: string): void {
    const bytes = encoder.encode(text);
    const address = this.wasm.input(bytes.length);
    new Uint8Array(this.wasm.memory.buffer, address, bytes.length).set(bytes);
  }

  private read(length: number): string {
    return decoder.decode(new Uint8Array(this.wasm.memory.buffer, this.wasm.output(), length));
  }

  /** Starts a game; returns why the FEN is invalid, or "". */
  loadFen(fen: string): string {
    this.write(fen);
    return this.read(this.wasm.load_fen());
  }

  loadPgn(pgn: string): string {
    this.write(pgn);
    return this.read(this.wasm.load_pgn());
  }

  /** Plays SAN or UCI moves until one is illegal; returns how many were played. */
  play(...moves: string[]): number {
    this.write(moves.join(" "));
    return this.wasm.play();
  }

  undo(count: number): void {
    this.wasm.undo(count);
  }

  state(): GameState {
    return JSON.parse(this.read(this.wasm.state()));
  }

  pgn(white: string, black: string, date: string, result: string): string {
    this.write([white, black, date, result].join("\n"));
    return this.read(this.wasm.pgn());
  }

  /** A random reply from the opening book in UCI, or "" outside it. */
  bookMove(seed: number): string {
    return this.read(this.wasm.book_move(seed));
  }

  think(level: number, timeMs: number, seed: number): Telemetry | null {
    return this.report(this.wasm.think(level, timeMs, seed));
  }

  analyse(depth: number, timeMs: number): Telemetry | null {
    return this.report(this.wasm.analyse(depth, timeMs));
  }

  private report(length: number): Telemetry | null {
    return length === 0 ? null : JSON.parse(this.read(length));
  }

  puzzles(): Puzzle[] {
    return JSON.parse(this.read(this.wasm.puzzles()));
  }

  /** Whether the side to move is mated by force within `moves` enemy moves. */
  isLost(moves: number): boolean {
    return this.wasm.is_lost(moves) !== 0;
  }

  longestDefence(moves: number): string {
    return this.read(this.wasm.longest_defence(moves));
  }

  perft(depth: number): number {
    return this.wasm.perft(depth);
  }
}
