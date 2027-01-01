// Stone, wood and metal painted pixel by pixel. All textures tile.
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { Noise } from "./noise.ts";

type Rgb = readonly [number, number, number];

const SIZE = 512;

function paint(shade: (u: number, v: number) => Rgb): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(SIZE, SIZE);
  for (let y = 0, i = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, i += 4) {
      const [r, g, b] = shade(x / SIZE, y / SIZE);
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Veins run where warped noise crosses its middle value. */
export function marble(seed: number, base: Rgb, cloud: Rgb, vein: Rgb, density = 1): Texture {
  const noise = new Noise(seed);
  return paint((u, v) => {
    const warpU = u + 0.16 * (noise.fractal(u, v, 4, 3) - 0.5);
    const warpV = v + 0.16 * (noise.fractal(v, u, 5, 3) - 0.5);
    const broad = Math.abs(noise.fractal(warpU, warpV, 3, 4) - 0.5);
    const fine = Math.abs(noise.fractal(warpV, warpU, 7, 3) - 0.5);
    const strength = 0.75 * Math.exp(-broad * 42) + 0.3 * Math.exp(-fine * 60);
    const ground = mix(base, cloud, noise.fractal(u, v, 4, 4) ** 1.5);
    return mix(ground, vein, Math.min(1, strength * density));
  });
}

/** Long grain along v, with darker growth rings and short pores. */
export function wood(seed: number, light: Rgb, dark: Rgb): Texture {
  const noise = new Noise(seed);
  return paint((u, v) => {
    const sway = 0.1 * noise.fractal(u, v, 2, 2);
    const rings = 0.5 + 0.5 * Math.sin((u + sway) * Math.PI * 2 * 9 + 5 * noise.at(u * 3, v * 2, 6));
    const fibre = noise.at(u * 160, v * 5, 160);
    const pore = noise.at(u * 220, v * 24, 220) > 0.84 ? 0.22 : 0;
    return mix(light, dark, Math.min(1, 0.5 * rings + 0.38 * fibre + pore));
  });
}

/** Fine parallel scratches. */
export function brushed(seed: number, light: Rgb, dark: Rgb): Texture {
  const noise = new Noise(seed);
  return paint((u, v) =>
    mix(light, dark, 0.65 * noise.at(u * 256, v * 3, 256) + 0.35 * noise.at(u * 64, v * 2, 64)),
  );
}
