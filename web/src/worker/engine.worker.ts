// Searches block this thread, never the page.
import { Core } from "../core.ts";
import type { Reply, Request } from "./protocol.ts";

const send = (reply: Reply) => postMessage(reply);
let ready: Promise<Core>;

addEventListener("message", async ({ data }: MessageEvent<Request>) => {
  if ("module" in data) {
    ready = Core.create(data.module);
    return;
  }
  const core = await ready;
  const { line, task } = data;
  core.loadFen(line.start);
  core.play(...line.moves);
  if (task.kind === "perft") {
    const started = performance.now();
    const nodes = core.perft(task.depth);
    send({ kind: "perft", nodes, timeMs: performance.now() - started });
    return;
  }
  core.onProgress = (telemetry) => send({ kind: "progress", telemetry });
  const telemetry =
    task.kind === "think"
      ? core.think(task.level, task.timeMs, task.seed)
      : core.analyse(task.depth, task.timeMs);
  send({ kind: "done", telemetry });
});
