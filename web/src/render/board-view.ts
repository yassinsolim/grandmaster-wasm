// The board on screen: pieces, overlays, animation and pointer input. It shows what it is told and
// reports what the person does; it knows no rules beyond the legal moves it is given.
import {
  ACESFilmicToneMapping,
  BackSide,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  ExtrudeGeometry,
  FrontSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShadowMaterial,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Side } from "../core.ts";
import {
  fileOf,
  type Kind,
  type PieceCode,
  type Placement,
  placementOf,
  rankOf,
  squareName,
  transition,
} from "../position.ts";
import { Arrow } from "./arrow.ts";
import { CameraRig } from "./camera.ts";
import { pieceGeometry, pieceSymbol } from "./pieces.ts";
import { type Theme, theme, type ThemeName } from "./themes.ts";

export interface BoardState {
  fen: string;
  /** The move that led here, or that was just taken back, in UCI. */
  move: string | null;
  /** Whether that move waits for the one still on its way, instead of cutting it short. */
  follow: boolean;
  lastMove: string | null;
  check: string | null;
  /** Moves the person may make now, in UCI. */
  legal: string[];
  /** Best line to draw, first move first. */
  line: string[];
  hint: { move: string; full: boolean } | null;
}

interface Piece {
  code: PieceCode;
  group: Group;
  body: Mesh;
  symbol: Mesh<PlaneGeometry, MeshBasicMaterial>;
}

interface Tween {
  started: number;
  duration: number;
  step(t: number): void;
  done?(): void;
}

const KINDS: Kind[] = ["P", "N", "B", "R", "Q", "K"];
const SIDES: Side[] = ["w", "b"];

const centre = (square: string) => new Vector3(fileOf(square) - 3.5, 0, 3.5 - rankOf(square));
const ease = (t: number) => t * t * (3 - 2 * t);

export class BoardView {
  onMove: ((from: string, to: string) => void) | undefined;
  flat = false;
  /** Frames drawn so far. */
  frames = 0;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly rig = new CameraRig();
  private readonly key = new DirectionalLight();
  private readonly sky = new HemisphereLight();
  private readonly floor = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial());
  private readonly geometries = new Map<Kind, BufferGeometry>();
  private readonly symbols = new Map<PieceCode, Texture>();
  private readonly pieces = new Map<string, Piece>();
  private readonly lightSquares: Mesh;
  private readonly darkSquares: Mesh;
  private readonly frame: Mesh;
  private readonly lettering: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly overlays = new Group();
  private readonly arrows = new Group();
  private readonly checkGlow: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly ring = ringGeometry(0.46, 0.38);
  private readonly smallRing = ringGeometry(0.34, 0.25);
  private readonly tile = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly time = { value: 0 };
  private readonly raycaster = new Raycaster();
  private readonly environments = new Map<ThemeName, Texture>();
  private tweens: Tween[] = [];
  private theme!: Theme;
  private state: BoardState = { fen: "", move: null, follow: false, lastMove: null, check: null, legal: [], line: [], hint: null };
  private placement: Placement = new Map();
  private selected: string | null = null;
  private hovered: string | null = null;
  private drawnLine = "";
  private dirty = true;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");
  private facing: Side = "w";

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.toneMapping = ACESFilmicToneMapping;

    for (const kind of KINDS) this.geometries.set(kind, pieceGeometry(kind));
    const [light, dark] = squareGeometries();
    this.lightSquares = new Mesh(light);
    this.darkSquares = new Mesh(dark);
    this.frame = new Mesh(frameGeometry());
    this.lettering = new Mesh(
      new PlaneGeometry(9.3, 9.3).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.lettering.position.y = 0.052;
    this.checkGlow = new Mesh(
      new PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ map: glowTexture(), color: "#ff1f1f", transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.checkGlow.position.y = 0.012;
    this.checkGlow.visible = false;
    for (const mesh of [this.lightSquares, this.darkSquares, this.frame]) mesh.receiveShadow = true;
    this.frame.castShadow = true;

    this.key.position.set(-5.5, 11, 4.5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 2, far: 26 });
    this.key.shadow.radius = 4;
    this.key.shadow.normalBias = 0.02;
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.52;
    this.floor.receiveShadow = true;
    this.scene.add(
      this.key, this.sky, this.floor, this.lightSquares, this.darkSquares, this.frame,
      this.lettering, this.checkGlow, this.overlays, this.arrows,
    );

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    this.listen();
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  // Appearance

  setTheme(name: ThemeName): void {
    const t = theme(name);
    this.theme = t;
    this.lightSquares.material = t.squares.light;
    this.darkSquares.material = t.squares.dark;
    this.frame.material = t.frame;
    this.lettering.material.map?.dispose();
    this.lettering.material.map = letteringTexture(t.coordinates);
    this.lettering.material.needsUpdate = true;
    this.key.color.set(t.key.color);
    this.key.intensity = t.key.intensity;
    this.sky.color.set(t.fill.sky);
    this.sky.groundColor.set(t.fill.ground);
    this.floor.material.opacity = t.shadow;
    this.renderer.toneMappingExposure = t.exposure;
    this.scene.environment = this.environment(name, t);
    for (const side of SIDES) {
      for (const kind of KINDS) {
        this.symbols.get(`${side}${kind}`)?.dispose();
        const texture = new CanvasTexture(pieceSymbol(kind, ...t.symbols[side]));
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = 8;
        this.symbols.set(`${side}${kind}`, texture);
      }
    }
    for (const piece of this.pieces.values()) this.dress(piece);
    this.drawnLine = "";
    this.drawOverlays();
  }

  /** What shiny pieces reflect: a dark room with three softboxes. */
  private environment(name: ThemeName, t: Theme): Texture {
    const known = this.environments.get(name);
    if (known) return known;
    const room = new Scene();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, power: number, inside = false) => {
      const material = new MeshBasicMaterial({ color, side: inside ? BackSide : FrontSide });
      material.color.multiplyScalar(power);
      const mesh = new Mesh(new BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, z);
      room.add(mesh);
    };
    box(24, 14, 24, 0, 4, 0, t.environment.wall, 0.6, true);
    box(9, 0.2, 5, -3, 10.6, 1, t.environment.lamp, 9);
    box(0.2, 5, 9, -11.6, 4.5, -2, t.environment.lamp, 4.5);
    box(7, 5, 0.2, 5, 4.5, -11.6, t.environment.lamp, 3);
    box(0.2, 4, 5, 11.6, 4, 4, t.environment.lamp, 2.4);
    const generator = new PMREMGenerator(this.renderer);
    const texture = generator.fromScene(room, 0.03).texture;
    generator.dispose();
    room.traverse((object) => {
      if (object instanceof Mesh) {
        object.geometry.dispose();
        (object.material as MeshBasicMaterial).dispose();
      }
    });
    this.environments.set(name, texture);
    return texture;
  }

  private dress(piece: Piece): void {
    const side = piece.code[0] as Side;
    piece.body.material = [this.theme.pieces[side], this.theme.trims[side]];
    piece.symbol.material.map = this.symbols.get(piece.code)!;
    piece.symbol.material.needsUpdate = true;
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas.parentElement!;
    if (width === 0 || height === 0) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.rig.resize(width / height);
    this.dirty = true;
  }

  // Camera

  setFlat(flat: boolean): void {
    if (this.flat === flat) return;
    this.flat = flat;
    if (!flat) this.showSymbols(false);
    const from = this.rig.flat;
    const to = flat ? 1 : 0;
    // Square to the board when flat: the nearest of White's and Black's side.
    const azimuth = this.rig.azimuth;
    const straight = this.home(this.facing);
    this.animate(700, (t) => {
      this.rig.flat = from + (to - from) * t;
      if (flat) this.rig.azimuth = azimuth + (straight - azimuth) * ease(t);
    }, () => {
      this.rig.flat = to;
      if (flat) this.showSymbols(true);
    });
  }

  /** Flat symbols replace the sculpted pieces, whose tops look alike from above. */
  private showSymbols(on: boolean): void {
    for (const piece of this.pieces.values()) {
      piece.body.visible = !on;
      piece.symbol.visible = on;
    }
    this.dirty = true;
  }

  /** The azimuth behind a side, as near as possible to the current one. */
  private home(side: Side): number {
    const turn = Math.PI * 2;
    const base = side === "w" ? 0 : Math.PI;
    return base + Math.round((this.rig.azimuth - base) / turn) * turn;
  }

  get viewedFrom(): Side {
    return this.facing;
  }

  face(side: Side, animated = true): void {
    this.facing = side;
    const from = this.rig.azimuth;
    let to = this.home(side);
    if (Math.abs(to - from) < 0.01) return;
    if (Math.abs(to - from) > Math.PI + 0.01) to -= Math.sign(to - from) * Math.PI * 2;
    this.animate(animated ? 900 : 0, (t) => {
      this.rig.azimuth = from + (to - from) * ease(t);
    });
    this.turnSymbols();
  }

  private turnSymbols(): void {
    for (const piece of this.pieces.values()) piece.symbol.rotation.y = this.facing === "w" ? 0 : Math.PI;
  }

  // Position

  show(state: BoardState): void {
    const before = this.state;
    this.state = state;
    if (before.fen !== state.fen) {
      this.select(null);
      const placement = placementOf(state.fen);
      // A jump across many moves is clearer as a cut than as a swarm.
      const changes = transition(this.placement, placement, state.move ?? undefined);
      this.placement = placement;
      this.apply(changes, before.fen !== "" && changes.glides.length + changes.added.length <= 4);
    }
    if (this.selected && !state.legal.some((move) => move.startsWith(this.selected!))) this.selected = null;
    this.drawOverlays();
  }

  private apply({ glides, removed, added }: ReturnType<typeof transition>, animated: boolean): void {
    // Anything still moving is put where it belongs first, or arrives before this starts.
    if (!this.state.follow) this.finishTweens();
    const starts = Math.max(performance.now(), ...this.tweens.map((tween) => tween.started + tween.duration));
    const moving = glides.map((glide) => ({ ...glide, piece: this.pieces.get(glide.from)! }));
    const taken = removed.map((square) => this.pieces.get(square)!);
    for (const { from } of glides) this.pieces.delete(from);
    for (const square of removed) this.pieces.delete(square);

    for (const piece of taken) {
      if (!animated) {
        this.discard(piece);
        continue;
      }
      this.animate(420, (t) => {
        const left = 1 - ease(Math.max(0, t - 0.55) / 0.45);
        piece.group.scale.setScalar(Math.max(left, 0.001));
      }, () => this.discard(piece), starts);
    }
    for (const { piece, to, become } of moving) {
      this.pieces.set(to, piece);
      const target = centre(to);
      const arrive = () => {
        piece.group.position.copy(target);
        if (become) this.transform(piece, become);
      };
      if (!animated) {
        arrive();
        continue;
      }
      const start = piece.group.position.clone();
      const length = start.distanceTo(target);
      const lift = piece.code[1] === "N" ? 1.5 : 0.22 + length * 0.07;
      this.animate(Math.min(300 + length * 45, 620), (t) => {
        const s = ease(t);
        piece.group.position.lerpVectors(start, target, s);
        piece.group.position.y = start.y * (1 - s) + lift * 4 * s * (1 - s);
      }, arrive, starts);
    }
    for (const [square, code] of added) {
      const piece = this.create(code);
      piece.group.position.copy(centre(square));
      this.pieces.set(square, piece);
      if (animated) this.animate(260, (t) => piece.group.scale.setScalar(Math.max(ease(t), 0.001)), undefined, starts);
    }
    this.dirty = true;
  }

  private create(code: PieceCode): Piece {
    const body = new Mesh(this.geometries.get(code[1] as Kind)!);
    body.castShadow = body.receiveShadow = true;
    const symbol = new Mesh(
      new PlaneGeometry(0.98, 0.98).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ transparent: true, toneMapped: false, depthWrite: false }),
    );
    symbol.position.y = 0.03;
    symbol.renderOrder = 3;
    const shownFlat = this.flat && this.rig.flat >= 1;
    body.visible = !shownFlat;
    symbol.visible = shownFlat;
    symbol.rotation.y = this.facing === "w" ? 0 : Math.PI;
    const group = new Group();
    group.add(body, symbol);
    this.scene.add(group);
    const piece = { code, group, body, symbol };
    this.pose(piece);
    this.dress(piece);
    return piece;
  }

  /** Knights look at the enemy, turned so that their profile shows. */
  private pose(piece: Piece): void {
    const turned = piece.code[1] === "N" ? Math.PI / 2 - 1.1 : 0;
    piece.body.rotation.y = piece.code[0] === "w" ? turned : turned + Math.PI;
  }

  private transform(piece: Piece, code: PieceCode): void {
    piece.code = code;
    piece.body.geometry = this.geometries.get(code[1] as Kind)!;
    this.pose(piece);
    this.dress(piece);
  }

  private discard(piece: Piece): void {
    this.scene.remove(piece.group);
    piece.symbol.geometry.dispose();
    piece.symbol.material.dispose();
  }

  // Overlays

  private drawOverlays(): void {
    if (!this.theme) return;
    for (const mesh of this.overlays.children as Mesh[]) (mesh.material as MeshBasicMaterial).dispose();
    this.overlays.clear();
    const { lastMove, check, legal, hint } = this.state;
    const mark = (square: string, geometry: BufferGeometry, color: string, opacity: number, y = 0.008) => {
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, toneMapped: false }));
      mesh.position.copy(centre(square)).setY(y);
      mesh.renderOrder = 1;
      this.overlays.add(mesh);
    };
    if (lastMove) for (const square of [lastMove.slice(0, 2), lastMove.slice(2, 4)]) mark(square, this.tile, this.theme.lastMove, 0.38);
    if (this.selected) {
      mark(this.selected, this.tile, this.theme.legal, 0.42, 0.01);
      const targets = new Set(legal.filter((m) => m.startsWith(this.selected!)).map((m) => m.slice(2, 4)));
      for (const square of targets) {
        const big = this.placement.has(square) || square === this.hovered;
        mark(square, big ? this.ring : this.smallRing, this.theme.legal, square === this.hovered ? 1 : 0.85, 0.014);
      }
    } else if (this.hovered && legal.some((m) => m.startsWith(this.hovered!))) {
      mark(this.hovered, this.ring, this.theme.legal, 0.5, 0.014);
    }
    if (hint) mark(hint.move.slice(0, 2), this.ring, this.theme.hint, 1, 0.016);
    this.checkGlow.visible = check !== null;
    if (check) this.checkGlow.position.copy(centre(check)).setY(0.012);
    this.drawArrows();
    this.dirty = true;
  }

  private drawArrows(): void {
    const { hint, line } = this.state;
    const moves = hint?.full ? [hint.move] : line.slice(0, 3);
    const key = `${hint?.full} ${moves.join(" ")}`;
    if (key === this.drawnLine) return;
    this.drawnLine = key;
    for (const arrow of this.arrows.children as Arrow[]) arrow.dispose();
    this.arrows.clear();
    moves.forEach((move, i) => {
      const color = hint?.full ? this.theme.hint : this.theme.arrow;
      this.arrows.add(new Arrow(centre(move.slice(0, 2)), centre(move.slice(2, 4)), color, [0.72, 0.4, 0.22][i]!, this.time));
    });
  }

  // Animation

  private animate(duration: number, step: (t: number) => void, done?: () => void, started = performance.now()): void {
    if (duration === 0 || this.calm.matches) {
      step(1);
      done?.();
      this.dirty = true;
      return;
    }
    this.tweens.push({ started, duration, step, done });
  }

  private finishTweens(): void {
    const tweens = this.tweens;
    this.tweens = [];
    for (const tween of tweens) {
      tween.step(1);
      tween.done?.();
    }
  }

  get moving(): boolean {
    return this.tweens.length > 0;
  }

  private tick(now: number): void {
    const running = this.tweens;
    if (running.length > 0) {
      this.tweens = [];
      const unfinished = running.filter((tween) => {
        const t = Math.min(1, Math.max(0, (now - tween.started) / tween.duration));
        tween.step(t);
        if (t < 1) return true;
        tween.done?.();
        return false;
      });
      this.tweens.unshift(...unfinished);
      this.dirty = true;
    }
    if (this.checkGlow.visible || this.arrows.children.length > 0) {
      this.time.value = this.calm.matches ? 0 : now / 1000;
      this.checkGlow.material.opacity = this.calm.matches ? 0.8 : 0.62 + 0.38 * Math.sin(now / 190);
      this.dirty = true;
    }
    // A still board costs nothing.
    if (!this.dirty || !this.theme) return;
    this.dirty = false;
    this.rig.update();
    this.key.castShadow = this.rig.flat < 1;
    // From straight above, polished squares would mirror the lamp overhead and lose their colour.
    const { environment, fill } = this.theme;
    this.scene.environmentIntensity = environment.intensity * (1 - 0.94 * this.rig.flat);
    this.sky.intensity = fill.intensity + 1.3 * this.rig.flat;
    this.renderer.render(this.scene, this.rig.active);
    this.frames += 1;
  }

  // Input

  /** Where a point above a square is on screen, in page coordinates. */
  screenPosition(square: string, height = 0): { x: number; y: number } {
    this.rig.update();
    const point = centre(square).setY(height).project(this.rig.active);
    const box = this.canvas.getBoundingClientRect();
    return { x: box.left + ((point.x + 1) / 2) * box.width, y: box.top + ((1 - point.y) / 2) * box.height };
  }

  private aim(event: PointerEvent): void {
    const box = this.canvas.getBoundingClientRect();
    const pointer = new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2);
    this.raycaster.setFromCamera(pointer, this.rig.active);
  }

  /** The square under the pointer on the board itself. */
  private squareAt(event: PointerEvent): string | null {
    this.aim(event);
    const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
    if (!hit) return null;
    const [file, rank] = [Math.floor(hit.x + 4), Math.floor(4 - hit.z)];
    return file >= 0 && file < 8 && rank >= 0 && rank < 8 ? squareName(file, rank) : null;
  }

  /** The square meant by the pointer: that of the piece it touches, or else the one beneath it. */
  private target(event: PointerEvent): string | null {
    this.aim(event);
    if (this.rig.flat < 1) {
      const bodies = new Map([...this.pieces].map(([square, piece]) => [piece.body, square]));
      const touched = this.raycaster.intersectObjects([...bodies.keys()], false).map((hit) => bodies.get(hit.object as Mesh)!);
      // A tall piece that cannot be used does not shield the one behind it.
      const useful = touched.find((square) => this.movable(square) || this.allowed(square));
      if (useful ?? touched[0]) return useful ?? touched[0]!;
    }
    return this.squareAt(event);
  }

  private movable(square: string | null): square is string {
    return square !== null && this.state.legal.some((move) => move.startsWith(square));
  }

  private allowed(to: string | null): to is string {
    return this.selected !== null && to !== null && this.state.legal.some((move) => move.startsWith(this.selected! + to));
  }

  private select(square: string | null): void {
    if (this.selected === square) return;
    this.selected = square;
    this.drawOverlays();
  }

  private listen(): void {
    const { canvas } = this;
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { piece: Piece; square: string; x: number; y: number; lifted: boolean; wasSelected: boolean } | null = null;
    let travelled = 0;
    let spread = 0;

    canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      travelled = 0;
      if (pointers.size > 1) {
        if (drag?.lifted) this.putBack(drag.piece, drag.square);
        drag = null;
        return;
      }
      if (event.button !== 0) return;
      const square = this.target(event);
      if (this.allowed(square)) return;
      if (this.movable(square)) {
        // A piece still gliding here would fight the pointer.
        this.finishTweens();
        drag = { piece: this.pieces.get(square)!, square, x: event.clientX, y: event.clientY, lifted: false, wasSelected: this.selected === square };
        this.select(square);
      }
    });
    canvas.addEventListener("pointermove", (event) => {
      const last = pointers.get(event.pointerId);
      if (!last) {
        const square = this.target(event);
        canvas.style.cursor = this.movable(square) || this.allowed(square) ? "pointer" : this.flat ? "default" : "grab";
        if (square !== this.hovered) {
          this.hovered = square;
          this.drawOverlays();
        }
        return;
      }
      const dx = event.clientX - last.x;
      const dy = event.clientY - last.y;
      travelled += Math.hypot(dx, dy);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const now = Math.hypot(a.x - b.x, a.y - b.y);
        if (spread > 0 && !this.flat) this.rig.zoomBy(spread / now);
        spread = now;
        this.dirty = true;
        return;
      }
      if (drag) {
        if (!drag.lifted && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
        drag.lifted = true;
        canvas.style.cursor = "grabbing";
        this.aim(event);
        const hit = this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
        if (hit) drag.piece.group.position.set(hit.x, this.flat ? 0.05 : 0.3, hit.z);
        const square = this.squareAt(event);
        if (square !== this.hovered) {
          this.hovered = square;
          this.drawOverlays();
        }
        this.dirty = true;
        return;
      }
      if (travelled > 5 && !this.flat) {
        this.rig.orbit(dx * 0.006, dy * 0.006);
        this.dirty = true;
      }
    });
    const release = (event: PointerEvent, cancelled: boolean) => {
      if (!pointers.delete(event.pointerId)) return;
      spread = 0;
      if (drag) {
        const { piece, square, lifted, wasSelected } = drag;
        drag = null;
        const to = lifted ? this.squareAt(event) : null;
        if (!cancelled && this.allowed(to)) this.onMove?.(square, to);
        else if (lifted) {
          this.putBack(piece, square);
          this.select(null);
        } else if (wasSelected) this.select(null);
        // An accepted move has already taken the piece along; a declined one has not.
        if (lifted && this.pieces.get(square) === piece && this.tweens.length === 0) this.putBack(piece, square);
        return;
      }
      if (cancelled || travelled > 5 || event.button !== 0 || pointers.size > 0) return;
      const to = this.target(event);
      if (this.allowed(to)) this.onMove?.(this.selected!, to);
      else this.select(null);
    };
    canvas.addEventListener("pointerup", (event) => release(event, false));
    canvas.addEventListener("pointercancel", (event) => release(event, true));
    canvas.addEventListener("pointerleave", () => {
      if (this.hovered === null || pointers.size > 0) return;
      this.hovered = null;
      this.drawOverlays();
    });
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (this.flat) return;
      this.rig.zoomBy(Math.exp(event.deltaY * 0.0008));
      this.dirty = true;
    }, { passive: false });
  }

  private putBack(piece: Piece, square: string): void {
    const start = piece.group.position.clone();
    const target = centre(square);
    this.animate(180, (t) => piece.group.position.lerpVectors(start, target, ease(t)));
  }
}

/** All light and all dark squares, each showing its own part of the texture. */
function squareGeometries(): [BufferGeometry, BufferGeometry] {
  const sets: [BufferGeometry[], BufferGeometry[]] = [[], []];
  for (let file = 0; file < 8; file++) {
    for (let rank = 0; rank < 8; rank++) {
      const square = new BoxGeometry(0.992, 0.16, 0.992).translate(file - 3.5, -0.08, 3.5 - rank);
      const uv = square.getAttribute("uv");
      const [du, dv] = [((file * 0.377 + rank * 0.191) % 1) * 0.58, ((rank * 0.413 + file * 0.263) % 1) * 0.58];
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.42 + du, uv.getY(i) * 0.42 + dv);
      sets[(file + rank) % 2 === 1 ? 0 : 1].push(square);
    }
  }
  return [mergeGeometries(sets[0]), mergeGeometries(sets[1])];
}

function roundedSquare(half: number, radius: number): Shape {
  const shape = new Shape();
  shape.moveTo(-half + radius, -half);
  shape.lineTo(half - radius, -half);
  shape.absarc(half - radius, -half + radius, radius, -Math.PI / 2, 0, false);
  shape.lineTo(half, half - radius);
  shape.absarc(half - radius, half - radius, radius, 0, Math.PI / 2, false);
  shape.lineTo(-half + radius, half);
  shape.absarc(-half + radius, half - radius, radius, Math.PI / 2, Math.PI, false);
  shape.lineTo(-half, -half + radius);
  shape.absarc(-half + radius, -half + radius, radius, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** The moulding around the squares and the plinth beneath them. */
function frameGeometry(): BufferGeometry {
  const border = roundedSquare(4.58, 0.1);
  const hole = new Shape();
  hole.moveTo(-4.04, -4.04);
  hole.lineTo(-4.04, 4.04);
  hole.lineTo(4.04, 4.04);
  hole.lineTo(4.04, -4.04);
  hole.closePath();
  border.holes.push(hole);
  const bevel = { bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 4 };
  const upright = (geometry: BufferGeometry, y: number) => geometry.rotateX(-Math.PI / 2).translate(0, y, 0);
  const geometry = mergeGeometries([
    upright(new ExtrudeGeometry(border, { depth: 0.24, ...bevel }), -0.235),
    upright(new ExtrudeGeometry(roundedSquare(4.66, 0.14), { depth: 0.18, ...bevel }), -0.47),
  ]);
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.1 + 0.5, uv.getY(i) * 0.1 + 0.5);
  return geometry;
}

function ringGeometry(outer: number, inner: number): BufferGeometry {
  const shape = roundedSquare(outer, 0.1);
  shape.holes.push(roundedSquare(inner, 0.06));
  return new ShapeGeometry(shape, 6).rotateX(-Math.PI / 2);
}

function glowTexture(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const c = canvas.getContext("2d")!;
  const gradient = c.createRadialGradient(64, 64, 4, 64, 64, 64);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.45, "rgba(255,255,255,0.75)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = gradient;
  c.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
}

/** Files and ranks on all four sides, each readable from its own side. */
function letteringTexture(color: string): Texture {
  const size = 2048;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  const unit = size / 9.3;
  c.font = `${unit * 0.27}px Marcellus, serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = color;
  for (const turned of [false, true]) {
    c.save();
    c.translate(size / 2, size / 2);
    if (turned) c.rotate(Math.PI);
    for (let i = 0; i < 8; i++) {
      const n = turned ? 7 - i : i;
      c.fillText("abcdefgh"[n]!, (i - 3.5) * unit, 4.31 * unit);
      c.fillText(String(n + 1), -4.31 * unit, (3.5 - i) * unit);
    }
    c.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
