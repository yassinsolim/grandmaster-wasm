// Value noise that repeats after a whole number of cells, so textures tile.

export class Noise {
  private readonly lattice: Float32Array;

  constructor(seed: number) {
    let state = seed >>> 0;
    this.lattice = Float32Array.from({ length: 4096 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    });
  }

  /** 0 to 1, repeating every `period` cells. */
  at(x: number, y: number, period: number): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const cell = (i: number, j: number) => {
      const cx = ((i % period) + period) % period;
      const cy = ((j % period) + period) % period;
      return this.lattice[(cx * 73 + cy * 1399 + period * 31) & 4095]!;
    };
    const top = cell(x0, y0) * (1 - sx) + cell(x0 + 1, y0) * sx;
    const bottom = cell(x0, y0 + 1) * (1 - sx) + cell(x0 + 1, y0 + 1) * sx;
    return top * (1 - sy) + bottom * sy;
  }

  /** Several octaves, 0 to 1. `u` and `v` run from 0 to 1 over the texture. */
  fractal(u: number, v: number, cells: number, octaves: number): number {
    let sum = 0;
    let weight = 0.5;
    let total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.at(u * cells, v * cells, cells) * weight;
      total += weight;
      weight /= 2;
      cells *= 2;
    }
    return sum / total;
  }
}
