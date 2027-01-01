import type { Telemetry } from "../core.ts";

export type Task =
  | { kind: "think"; level: number; timeMs: number; seed: number }
  | { kind: "analyse"; depth: number; timeMs: number }
  | { kind: "perft"; depth: number };

/** A position with its history, which the engine needs to see repetitions. */
export interface Line {
  start: string;
  moves: string[];
}

export type Request = { module: WebAssembly.Module } | { line: Line; task: Task };

export type Reply =
  | { kind: "progress"; telemetry: Telemetry }
  | { kind: "done"; telemetry: Telemetry | null }
  | { kind: "perft"; nodes: number; timeMs: number };
