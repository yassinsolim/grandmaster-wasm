// The Staunton set: turned on a virtual lathe, except the knight and the mitre, which are carved from
// implicit surfaces. The same outlines draw the flat symbols. One unit is one square.
import {
  BufferAttribute,
  type BufferGeometry,
  CatmullRomCurve3,
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  type Vector2,
  Vector3,
} from "three";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import type { Kind } from "../position.ts";
import { surfaceNets } from "./nets.ts";

const SEGMENTS = 56;

/** Foot, waist and collar, which all turned pieces share. `top` is the height of the collar. */
function stand(radius: number, top: number, neck: number): Path {
  const p = new Path();
  p.moveTo(0, 0);
  p.lineTo(radius, 0);
  p.quadraticCurveTo(radius + 0.018, 0.045, radius, 0.09);
  p.lineTo(radius - 0.03, 0.1);
  p.quadraticCurveTo(radius - 0.015, 0.16, radius - 0.085, 0.19);
  p.lineTo(radius - 0.095, 0.21);
  p.bezierCurveTo(neck + 0.05, 0.28, neck + 0.005, 0.4, neck, top);
  p.lineTo(neck + 0.07, top + 0.015);
  p.quadraticCurveTo(neck + 0.1, top + 0.04, neck + 0.07, top + 0.06);
  p.lineTo(neck + 0.03, top + 0.07);
  p.quadraticCurveTo(neck + 0.045, top + 0.09, neck + 0.02, top + 0.105);
  return p;
}

/** Continues a path over a ball of the given radius, up to the axis. */
function ball(p: Path, centre: number, radius: number, from: number): void {
  p.absarc(0, centre, radius, from, Math.PI / 2, false);
}

function outline(kind: Exclude<Kind, "N">): Path {
  switch (kind) {
    case "P": {
      const p = stand(0.29, 0.43, 0.085);
      ball(p, 0.66, 0.155, -0.85);
      return p;
    }
    case "B": {
      const p = stand(0.32, 0.64, 0.088);
      p.lineTo(0, 0.745);
      return p;
    }
    case "R": {
      const p = stand(0.33, 0.52, 0.145);
      p.quadraticCurveTo(0.17, 0.66, 0.23, 0.69);
      p.lineTo(0.245, 0.82);
      p.lineTo(0.165, 0.82);
      p.lineTo(0.165, 0.76);
      p.lineTo(0, 0.76);
      return p;
    }
    case "Q": {
      const p = stand(0.36, 0.88, 0.098);
      p.bezierCurveTo(0.12, 1.08, 0.15, 1.16, 0.222, 1.265);
      p.lineTo(0.205, 1.285);
      p.lineTo(0.17, 1.262);
      p.quadraticCurveTo(0.12, 1.34, 0.035, 1.352);
      ball(p, 1.392, 0.052, -0.85);
      return p;
    }
    case "K": {
      const p = stand(0.37, 0.98, 0.105);
      p.bezierCurveTo(0.125, 1.18, 0.16, 1.28, 0.205, 1.375);
      p.lineTo(0.19, 1.4);
      p.quadraticCurveTo(0.14, 1.455, 0.05, 1.47);
      p.lineTo(0.045, 1.5);
      p.lineTo(0, 1.5);
      return p;
    }
  }
}

/** The king's cross, its arms widening outwards. */
function cross(): Shape {
  const points: [number, number][] = [
    [-0.045, 1.48], [0.045, 1.48], [0.02, 1.565], [0.095, 1.545], [0.095, 1.625], [0.02, 1.608],
    [0.04, 1.69], [-0.04, 1.69], [-0.02, 1.608], [-0.095, 1.625], [-0.095, 1.545], [-0.02, 1.565],
  ];
  const shape = new Shape();
  points.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  return shape;
}

/** Radius of the bishop's mitre at height `y`, 0 outside it. */
function mitre(y: number): number {
  const t = (y - 0.72) / 0.36;
  if (t < 0 || t > 1) return 0;
  return 0.172 * Math.sqrt(t < 0.34 ? 1 - ((0.34 - t) / 0.44) ** 2 : 1 - ((t - 0.34) / 0.66) ** 1.7);
}

/** The knight in profile, facing +x, clockwise from the front of the chest. */
const KNIGHT: [number, number][] = [
  [0.225, 0.17], [0.245, 0.26], [0.225, 0.36], [0.16, 0.45], [0.1, 0.53], [0.085, 0.595],
  [0.13, 0.615], [0.2, 0.585], [0.275, 0.545], [0.325, 0.55], [0.35, 0.6], [0.355, 0.66],
  [0.33, 0.72], [0.27, 0.79], [0.215, 0.87], [0.17, 0.945], [0.15, 1.0], [0.13, 1.1],
  [0.075, 1.035], [0.02, 1.02], [-0.05, 0.995], [-0.115, 0.945], [-0.17, 0.875], [-0.215, 0.785],
  [-0.245, 0.68], [-0.262, 0.56], [-0.27, 0.43], [-0.268, 0.3], [-0.25, 0.17],
];

const KNIGHT_OUTLINE = new CatmullRomCurve3(KNIGHT.map(([x, y]) => new Vector3(x, y, 0)), true, "catmullrom", 0.4)
  .getPoints(120)
  .slice(0, 120);

/** Distance to the knight's outline, positive inside. */
function depthInKnight(x: number, y: number): number {
  let nearest = Infinity;
  let inside = false;
  let a = KNIGHT_OUTLINE.at(-1)!;
  for (const b of KNIGHT_OUTLINE) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, (x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2);
    if (a.y > y !== b.y > y && x < a.x + ((y - a.y) / dy) * dx) inside = !inside;
    a = b;
  }
  return Math.sqrt(nearest) * (inside ? 1 : -1);
}

const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function carvedKnight(): BufferGeometry {
  const step = 0.0125;
  const columns = new Map<number, number>();
  const depth = (x: number, y: number) => {
    const key = Math.round(x * 20_000) * 100_003 + Math.round(y * 20_000);
    let value = columns.get(key);
    if (value === undefined) columns.set(key, (value = depthInKnight(x, y)));
    return value;
  };
  const field = (x: number, y: number, z: number) => {
    const d = depth(x, y);
    // Broad at the chest, slim at the muzzle and the ears.
    let half = 0.205 - 0.075 * ramp(0.2, 0.75, y) - 0.045 * ramp(0.16, 0.32, x) * ramp(0.45, 0.6, y);
    half -= 0.05 * ramp(0.97, 1.06, y);
    // The mane is combed into ridges along the back of the neck.
    const back = -0.27 + 0.36 * ramp(0.5, 1.15, y);
    const mane = ramp(0.15, 0.1, x - back) * ramp(0.26, 0.36, y);
    half += mane * (0.016 * Math.sin(y * 62 + x * 42) - 0.008);
    // A cheek, a brow and a nostril.
    const around = (cx: number, cy: number, r: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r));
    half += 0.03 * around(0.115, 0.72, 0.075) + 0.022 * around(0.185, 0.865, 0.03);
    half -= 0.03 * around(0.318, 0.655, 0.017) + 0.018 * around(0.212, 0.825, 0.022);
    // The mouth.
    half -= 0.02 * Math.exp(-(((y - 0.592 - 0.1 * (0.34 - x)) / 0.011) ** 2)) * ramp(0.2, 0.24, x);

    const edge = Math.max(0, 0.11 - d) / 0.11;
    let f = (Math.hypot(edge, z / half) - 1) * 0.11;
    // Two ears instead of one.
    const gap = 0.02 * ramp(1.0, 1.05, y);
    if (gap > 0) f = Math.max(f, gap - Math.abs(z));
    return Math.max(f, 0.19 - y);
  };
  return surfaceNets(field, [-0.33, 0.15, -0.25], [0.41, 1.15, 0.25], step);
}

function carvedMitre(): BufferGeometry {
  const field = (x: number, y: number, z: number) => {
    const body = Math.hypot(x, z) - mitre(y);
    // The slanted cut.
    const plane = Math.abs((x - 0.1) * 0.8 - (y - 0.93) * 0.6) - 0.016;
    return Math.max(body, Math.min(0.05, -Math.max(plane, 0.015 - x)));
  };
  return surfaceNets(field, [-0.21, 0.69, -0.21], [0.21, 1.11, 0.21], 0.0105);
}

const extrude = (shape: Shape, depth: number, bevel: number) =>
  new ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10 });

function parts(kind: Kind): BufferGeometry[] {
  if (kind === "N") {
    const foot = stand(0.33, 0.24, 0.24).getPoints(10).filter((p) => p.y <= 0.21);
    return [turn([...foot, foot[0]!.clone().setY(0.21)]), carvedKnight()];
  }
  const body = turn(outline(kind).getPoints(14));
  switch (kind) {
    case "P":
      return [body];
    case "B":
      return [body, carvedMitre(), new SphereGeometry(0.043, 20, 14).translate(0, 1.1, 0)];
    case "R": {
      const merlons = Array.from({ length: 6 }, (_, i) => {
        const from = (i / 6) * Math.PI * 2;
        const shape = new Shape();
        shape.absarc(0, 0, 0.243, from, from + 0.66, false);
        shape.absarc(0, 0, 0.167, from + 0.66, from, true);
        return extrude(shape, 0.09, 0.004).rotateX(-Math.PI / 2).translate(0, 0.81, 0);
      });
      return [body, ...merlons];
    }
    case "Q": {
      const points = Array.from({ length: 9 }, (_, i) => {
        const angle = (i / 9) * Math.PI * 2;
        return new SphereGeometry(0.036, 16, 12).translate(Math.cos(angle) * 0.203, 1.292, Math.sin(angle) * 0.203);
      });
      return [body, ...points];
    }
    case "K":
      return [body, extrude(cross(), 0.05, 0.01).translate(0, 0, -0.025)];
  }
}

const turn = (points: Vector2[]) => toCreasedNormals(new LatheGeometry(points, SEGMENTS), 0.55);

/** Position, normal and a flat projection for the texture; nothing else, so that parts merge. */
function plain(part: BufferGeometry): BufferGeometry {
  const geometry = part.index ? part.toNonIndexed() : part;
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
  }
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = position.getX(i) * 0.62 + position.getZ(i) * 0.45;
    uv[i * 2 + 1] = position.getY(i) * 0.5 + position.getZ(i) * 0.12;
  }
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.clearGroups();
  return geometry;
}

const FOOT: Record<Kind, number> = { P: 0.29, N: 0.33, B: 0.32, R: 0.33, Q: 0.36, K: 0.37 };

/** A piece as one mesh with two materials: the body and the ring at its foot. */
export function pieceGeometry(kind: Kind): BufferGeometry {
  const body = mergeGeometries(parts(kind).map(plain));
  const ring = plain(new TorusGeometry(FOOT[kind] - 0.032, 0.016, 10, 64).rotateX(Math.PI / 2).translate(0, 0.108, 0));
  return mergeGeometries([body, ring], true);
}

/** Draws the flat symbol of a piece into a square canvas. */
export function pieceSymbol(kind: Kind, fill: string, line: string, size = 256): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  // Shorter pieces are drawn larger than life to stay readable.
  const height = { P: 1.0, N: 1.2, B: 1.27, R: 1.08, Q: 1.5, K: 1.72 }[kind];
  const scale = (size * (kind === "P" ? 0.66 : kind === "K" || kind === "Q" ? 0.86 : 0.78)) / height;
  const wide = scale * 1.18;
  c.translate(size / 2, size / 2 + (height * scale) / 2);
  c.scale(wide, -scale);
  c.lineJoin = c.lineCap = "round";
  c.lineWidth = 0.045;
  c.fillStyle = fill;
  c.strokeStyle = line;

  const draw = (points: { x: number; y: number }[]) => {
    c.beginPath();
    points.forEach(({ x, y }, i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.closePath();
    c.fill();
    c.stroke();
  };
  const turned = (half: { x: number; y: number }[]) =>
    draw([...half, ...half.toReversed().map(({ x, y }) => ({ x: -x, y }))]);
  const dot = (x: number, y: number, r: number) => {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  };
  const stroke = (...points: [number, number][]) => {
    c.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.stroke();
  };

  if (kind === "N") {
    draw(KNIGHT_OUTLINE);
    turned(stand(0.33, 0.24, 0.24).getPoints(8).filter((p) => p.y <= 0.2));
    c.fillStyle = line;
    c.beginPath();
    c.arc(0.175, 0.85, 0.028, 0, Math.PI * 2);
    c.fill();
    for (let i = 0; i < 4; i++) stroke([-0.235 + i * 0.022, 0.48 + i * 0.13], [-0.13 + i * 0.03, 0.43 + i * 0.13]);
    return canvas;
  }
  if (kind === "K") draw(cross().getPoints());
  if (kind === "Q") for (const x of [-0.21, -0.11, 0, 0.11, 0.21]) dot(x, x === 0 ? 1.41 : 1.31, 0.045);
  if (kind === "B") {
    dot(0, 1.12, 0.05);
    const head = Array.from({ length: 30 }, (_, i) => ({ x: mitre(0.72 + (i / 29) * 0.36), y: 0.72 + (i / 29) * 0.36 }));
    turned(head);
  }
  turned(outline(kind).getPoints(10).filter((p) => kind !== "R" || p.y < 0.83));
  if (kind === "B") stroke([0.02, 0.84], [0.11, 0.96]);
  if (kind === "R") {
    for (const x of [-0.245, -0.07, 0.14]) {
      const width = x === -0.07 ? 0.14 : 0.105;
      draw([{ x, y: 0.82 }, { x, y: 0.92 }, { x: x + width, y: 0.92 }, { x: x + width, y: 0.82 }]);
    }
  }
  stroke([-FOOT[kind] + 0.03, 0.1], [FOOT[kind] - 0.03, 0.1]);
  return canvas;
}
