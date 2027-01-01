// A translucent arrow that arcs from square to square, with light running along it.
import { Color, CubicBezierCurve3, ConeGeometry, Group, Mesh, ShaderMaterial, TubeGeometry, Vector3 } from "three";

const VERTEX = /* glsl */ `
varying float along;
varying float facing;
uniform float scaleAlong;
uniform float offsetAlong;
void main() {
  along = offsetAlong + uv.x * scaleAlong;
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  facing = abs(dot(normalize(normalMatrix * normal), normalize(-view.xyz)));
  gl_Position = projectionMatrix * view;
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float time;
varying float along;
varying float facing;
void main() {
  float pulse = smoothstep(0.72, 1.0, fract(along * 0.55 - time * 0.55));
  float rim = 1.0 - facing;
  float alpha = opacity * (0.62 + 0.3 * rim + 0.35 * pulse) * smoothstep(-0.05, 0.25, along);
  gl_FragColor = vec4(color * (1.0 + 0.5 * pulse + 0.35 * rim), min(alpha, 1.0));
  #include <colorspace_fragment>
}`;

export class Arrow extends Group {
  private readonly materials: ShaderMaterial[] = [];

  constructor(from: Vector3, to: Vector3, color: string, opacity: number, readonly time: { value: number }) {
    super();
    const length = from.distanceTo(to);
    const height = 0.55 + length * 0.2;
    const direction = to.clone().sub(from).normalize();
    const start = from.clone().addScaledVector(direction, 0.12).setY(0.12);
    const end = to.clone().addScaledVector(direction, -0.08).setY(0.3);
    const curve = new CubicBezierCurve3(
      start,
      start.clone().lerp(end, 0.25).setY(height * 1.25),
      start.clone().lerp(end, 0.75).setY(height * 1.25),
      end,
    );
    const material = (scaleAlong: number, offsetAlong: number) => {
      const made = new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          color: { value: new Color(color) },
          opacity: { value: opacity },
          time,
          scaleAlong: { value: scaleAlong },
          offsetAlong: { value: offsetAlong },
        },
        transparent: true,
        depthWrite: false,
      });
      this.materials.push(made);
      return made;
    };
    const tube = new Mesh(new TubeGeometry(curve, 40, 0.06, 12), material(length, 0));
    const head = new Mesh(new ConeGeometry(0.17, 0.36, 28), material(0, length));
    head.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), curve.getTangent(1));
    head.position.copy(end).addScaledVector(curve.getTangent(1), 0.12);
    this.add(tube, head);
    this.renderOrder = 5;
    for (const part of [tube, head]) part.renderOrder = 5;
  }

  dispose(): void {
    for (const child of this.children) (child as Mesh).geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
