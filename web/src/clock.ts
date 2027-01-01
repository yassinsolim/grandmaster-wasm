// Chess clocks, and how much of its clock the engine may spend on a move. All times in milliseconds.
import type { Side } from "./core.ts";

export interface TimeControl {
  name: string;
  /** Minutes and seconds added per move, as players write it. */
  label: string;
  initialMs: number;
  incrementMs: number;
}

export const TIME_CONTROLS: readonly TimeControl[] = [
  { name: "Bullet", label: "1+0", initialMs: 60_000, incrementMs: 0 },
  { name: "Blitz", label: "3+2", initialMs: 180_000, incrementMs: 2_000 },
  { name: "Rapid", label: "10+0", initialMs: 600_000, incrementMs: 0 },
];

/** Below this a clock counts as short of time and shows every millisecond. */
export const LOW_MS = 20_000;

export const opponentOf = (side: Side): Side => (side === "w" ? "b" : "w");

export class ChessClock {
  running: Side | null = null;
  private since = 0;
  private readonly left: Record<Side, number>;

  constructor(
    readonly control: TimeControl,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.left = { w: control.initialMs, b: control.initialMs };
  }

  remaining(side: Side): number {
    const spent = this.running === side ? this.now() - this.since : 0;
    return Math.max(0, this.left[side] - spent);
  }

  start(side: Side): void {
    this.stop();
    this.running = side;
    this.since = this.now();
  }

  stop(): void {
    if (!this.running) return;
    this.left[this.running] = this.remaining(this.running);
    this.running = null;
  }

  /** The running side has moved: it gets its increment and the other clock starts. */
  press(): void {
    const mover = this.running;
    if (!mover) return;
    this.stop();
    this.left[mover] += this.control.incrementMs;
    this.start(opponentOf(mover));
  }
}

/** Time for one move: a thirtieth of the clock and most of the increment, but never over a third. */
export function moveBudget(remainingMs: number, incrementMs: number): number {
  return Math.max(1, Math.min(remainingMs / 30 + incrementMs * 0.75, remainingMs / 3));
}

/** "2:58" and ".4"; with every millisecond once time is short. */
export function formatClock(ms: number): [main: string, fraction: string] {
  const whole = Math.floor(ms);
  const seconds = Math.floor(whole / 1000);
  const thousandths = String(whole % 1000).padStart(3, "0");
  return [
    `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
    `.${whole < LOW_MS ? thousandths : thousandths[0]}`,
  ];
}
