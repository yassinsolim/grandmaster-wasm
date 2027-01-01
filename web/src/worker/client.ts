import type { Telemetry } from "../core.ts";
import type { Line, Reply, Request, Task } from "./protocol.ts";

export interface Searcher {
  /** Resolves to null when cancelled or when there is nothing to search. */
  search(line: Line, task: Task, onProgress: (telemetry: Telemetry) => void): Promise<Telemetry | null>;
  cancel(): void;
}

export class EngineClient implements Searcher {
  private worker: Worker;
  private abandon: (() => void) | undefined;

  constructor(private readonly module: WebAssembly.Module) {
    this.worker = this.spawn();
  }

  private spawn(): Worker {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ module: this.module } satisfies Request);
    return worker;
  }

  search(line: Line, task: Task, onProgress: (telemetry: Telemetry) => void): Promise<Telemetry | null> {
    this.cancel();
    return new Promise((resolve, reject) => {
      this.abandon = () => resolve(null);
      this.listen(line, task, reject, (reply) => {
        if (reply.kind === "progress") onProgress(reply.telemetry);
        else if (reply.kind === "done") {
          this.abandon = undefined;
          resolve(reply.telemetry);
        }
      });
    });
  }

  perft(line: Line, depth: number): Promise<{ nodes: number; timeMs: number } | null> {
    this.cancel();
    return new Promise((resolve, reject) => {
      this.abandon = () => resolve(null);
      this.listen(line, { kind: "perft", depth }, reject, (reply) => {
        if (reply.kind !== "perft") return;
        this.abandon = undefined;
        resolve(reply);
      });
    });
  }

  private listen(line: Line, task: Task, reject: (error: Error) => void, onReply: (reply: Reply) => void): void {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => onReply(data);
    this.worker.onerror = (event) => reject(new Error(event.message || "The engine stopped unexpectedly"));
    this.worker.postMessage({ line, task } satisfies Request);
  }

  /** A busy worker cannot hear a message, so it is replaced. This also drops its hash table. */
  cancel(): void {
    if (!this.abandon) return;
    this.worker.terminate();
    this.worker = this.spawn();
    this.abandon();
    this.abandon = undefined;
  }

  close(): void {
    this.worker.terminate();
  }
}
