// Naive surface nets: a smooth mesh of the zero surface of a field that is negative inside.
import { BufferAttribute, BufferGeometry } from "three";

export type Field = (x: number, y: number, z: number) => number;
type Vec = readonly [number, number, number];

export function surfaceNets(field: Field, min: Vec, max: Vec, step: number): BufferGeometry {
  const [nx, ny, nz] = [0, 1, 2].map((i) => Math.ceil((max[i]! - min[i]!) / step) + 1) as [number, number, number];
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        values[at(i, j, k)] = field(min[0] + i * step, min[1] + j * step, min[2] + k * step);

  // One vertex in every cell the surface passes through, at the mean of its edge crossings.
  const vertexOf = new Int32Array(nx * ny * nz).fill(-1);
  const points: number[] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let crossings = 0;
        const sum = [0, 0, 0];
        for (let corner = 0; corner < 8; corner++) {
          const a = [corner & 1, (corner >> 1) & 1, corner >> 2];
          const va = values[at(i + a[0]!, j + a[1]!, k + a[2]!)]!;
          for (let axis = 0; axis < 3; axis++) {
            if (a[axis] === 1) continue;
            const b = a.slice();
            b[axis] = 1;
            const vb = values[at(i + b[0]!, j + b[1]!, k + b[2]!)]!;
            if (va < 0 === vb < 0) continue;
            const t = va / (va - vb);
            for (let n = 0; n < 3; n++) sum[n]! += a[n]! + (n === axis ? t : 0);
            crossings += 1;
          }
        }
        if (crossings === 0) continue;
        vertexOf[at(i, j, k)] = points.length / 3;
        points.push(
          min[0] + (i + sum[0]! / crossings) * step,
          min[1] + (j + sum[1]! / crossings) * step,
          min[2] + (k + sum[2]! / crossings) * step,
        );
      }

  // Every grid edge that changes sign joins the four cells around it.
  const index: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, inside: boolean) => {
    const [p, q, r, s] = [vertexOf[a]!, vertexOf[b]!, vertexOf[c]!, vertexOf[d]!];
    if (inside) index.push(p, q, r, p, r, s);
    else index.push(p, r, q, p, s, r);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const inside = values[at(i, j, k)]! < 0;
        if (inside !== values[at(i + 1, j, k)]! < 0)
          quad(at(i, j - 1, k - 1), at(i, j, k - 1), at(i, j, k), at(i, j - 1, k), inside);
        if (inside !== values[at(i, j + 1, k)]! < 0)
          quad(at(i - 1, j, k - 1), at(i - 1, j, k), at(i, j, k), at(i, j, k - 1), inside);
        if (inside !== values[at(i, j, k + 1)]! < 0)
          quad(at(i - 1, j - 1, k), at(i, j - 1, k), at(i, j, k), at(i - 1, j, k), inside);
      }

  // The field's gradient gives smoother normals than averaging faces.
  const e = step * 0.6;
  const normals = new Float32Array(points.length);
  for (let n = 0; n < points.length; n += 3) {
    const [x, y, z] = [points[n]!, points[n + 1]!, points[n + 2]!];
    const gx = field(x + e, y, z) - field(x - e, y, z);
    const gy = field(x, y + e, z) - field(x, y - e, z);
    const gz = field(x, y, z + e) - field(x, y, z - e);
    const length = Math.hypot(gx, gy, gz) || 1;
    normals.set([gx / length, gy / length, gz / length], n);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}
