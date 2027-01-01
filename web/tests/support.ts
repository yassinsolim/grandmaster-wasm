import { readFileSync } from "node:fs";
import { Core, type Telemetry } from "../src/core.ts";
import type { Searcher } from "../src/worker/client.ts";
import type { Line, Task } from "../src/worker/protocol.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../src/wasm/grandmaster.wasm", import.meta.url)));

export const createCore = () => Core.create(module);

/** The real engine on this thread, answering a moment later as the worker does. */
export async function createSearcher(): Promise<Searcher & { tasks: Task[] }> {
  const core = await createCore();
  let ticket = 0;
  const tasks: Task[] = [];
  return {
    tasks,
    cancel: () => void (ticket += 1),
    async search(line: Line, task: Task, onProgress: (telemetry: Telemetry) => void) {
      const mine = ++ticket;
      tasks.push(task);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (mine !== ticket || task.kind === "perft") return null;
      core.loadFen(line.start);
      core.play(...line.moves);
      core.onProgress = onProgress;
      return task.kind === "think"
        ? core.think(task.level, Math.min(task.timeMs, 60), task.seed)
        : core.analyse(Math.min(task.depth, 6), 2_000);
    },
  };
}
