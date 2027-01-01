// The camera orbits the board. Flattening it narrows the lens and backs away at the same time, until
// the picture is the same as an orthographic one and the real orthographic camera takes over.
import { MathUtils, OrthographicCamera, PerspectiveCamera } from "three";

const LENS = 30;
const LONG_LENS = 1.5;

export class CameraRig {
  /** Turn around the board, 0 behind White. */
  azimuth = 0;
  /** Tilt from straight down. */
  tilt = 0.74;
  /** Board widths in view, as a multiple of a snug fit. */
  zoom = 1;
  /** 0 is the full 3D view, 1 the flat one. */
  flat = 0;
  private aspect = 1;
  private readonly perspective = new PerspectiveCamera(LENS, 1, 0.1, 100);
  private readonly orthographic = new OrthographicCamera();

  get active(): PerspectiveCamera | OrthographicCamera {
    return this.flat >= 1 ? this.orthographic : this.perspective;
  }

  resize(aspect: number): void {
    this.aspect = aspect;
  }

  orbit(dx: number, dy: number): void {
    this.azimuth -= dx;
    this.tilt = MathUtils.clamp(this.tilt - dy, 0.12, 1.36);
  }

  zoomBy(factor: number): void {
    this.zoom = MathUtils.clamp(this.zoom * factor, 0.45, 1.6);
  }

  update(): void {
    const flat = MathUtils.smoothstep(this.flat, 0, 1);
    const tilt = this.tilt * (1 - flat);
    // Height of the picture at the centre of the board.
    const upright = Math.max(10.3, 12.4 / this.aspect) * this.zoom;
    const level = Math.max(11, 9.6 / this.aspect);
    const span = MathUtils.lerp(upright, level, flat);
    const fov = LENS * (LONG_LENS / LENS) ** flat;
    const distance = span / (2 * Math.tan(MathUtils.degToRad(fov) / 2));

    const camera = this.active;
    camera.position.setFromSphericalCoords(distance, Math.max(tilt, 1e-4), this.azimuth);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.near = Math.max(0.5, distance - 14);
    camera.far = distance + 30;
    if (camera instanceof PerspectiveCamera) {
      camera.fov = fov;
      camera.aspect = this.aspect;
    } else {
      camera.top = span / 2;
      camera.bottom = -span / 2;
      camera.right = (span / 2) * this.aspect;
      camera.left = -camera.right;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
