// The three board themes: every material, light and overlay colour.
import {
  Color,
  MeshPhysicalMaterial,
  type Material as ThreeMaterial,
  type MeshPhysicalMaterialParameters,
} from "three";
import type { Material as SoundMaterial } from "../audio/sfx.ts";
import type { Side } from "../core.ts";
import { brushed, marble, wood } from "./textures.ts";

export type ThemeName = "marble" | "obsidian" | "neon";

export interface Theme {
  label: string;
  sound: SoundMaterial;
  squares: { light: ThreeMaterial; dark: ThreeMaterial };
  frame: ThreeMaterial;
  pieces: Record<Side, ThreeMaterial>;
  /** The ring around the foot of each piece. */
  trims: Record<Side, ThreeMaterial>;
  /** Flat symbols for the view from above: fill and outline. */
  symbols: Record<Side, [fill: string, line: string]>;
  coordinates: string;
  legal: string;
  lastMove: string;
  arrow: string;
  hint: string;
  key: { color: string; intensity: number };
  fill: { sky: string; ground: string; intensity: number };
  environment: { wall: string; lamp: string; intensity: number };
  exposure: number;
  shadow: number;
}

const physical = (parameters: MeshPhysicalMaterialParameters) => new MeshPhysicalMaterial(parameters);

/** Glass whose outline glows: the steeper the view, the brighter. */
function glowing(rim: string, strength: number, parameters: MeshPhysicalMaterialParameters): MeshPhysicalMaterial {
  const material = physical(parameters);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rimColor = { value: new Color(rim).multiplyScalar(strength) };
    shader.fragmentShader = `uniform vec3 rimColor;\n${shader.fragmentShader}`.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      float facing = saturate(dot(normal, normalize(vViewPosition)));
      totalEmissiveRadiance += rimColor * (0.06 + pow(1.0 - facing, 2.2));`,
    );
  };
  return material;
}

const BUILDERS: Record<ThemeName, () => Theme> = {
  marble: () => {
    const carrara = marble(11, [243, 242, 238], [214, 217, 219], [118, 126, 134]);
    return {
      label: "Carrara Marble & Walnut",
      sound: "marble",
      squares: {
        light: physical({ map: marble(5, [232, 231, 226], [203, 206, 207], [126, 133, 139]), roughness: 0.22 }),
        dark: physical({ map: wood(23, [146, 96, 60], [84, 50, 29]), roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.25 }),
      },
      frame: physical({ map: wood(31, [92, 56, 34], [46, 26, 16]), roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
      pieces: {
        w: physical({ map: carrara, roughness: 0.2, clearcoat: 0.5, clearcoatRoughness: 0.15 }),
        b: physical({ map: wood(47, [84, 48, 29], [34, 18, 11]), roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.14 }),
      },
      trims: {
        w: physical({ color: "#8d6a45", roughness: 0.35, metalness: 0.9 }),
        b: physical({ color: "#b08a55", roughness: 0.35, metalness: 0.9 }),
      },
      symbols: { w: ["#fbfaf6", "#2b2320"], b: ["#2c1a11", "#e9dccb"] },
      coordinates: "#d9bf9b",
      legal: "#2f8f67",
      lastMove: "#4fae86",
      arrow: "#1d7a5a",
      hint: "#c8741f",
      key: { color: "#fff6e8", intensity: 2.6 },
      fill: { sky: "#f4f8ff", ground: "#a99d90", intensity: 0.7 },
      environment: { wall: "#9aa0a3", lamp: "#fffaf2", intensity: 0.62 },
      exposure: 0.95,
      shadow: 0.34,
    };
  },
  obsidian: () => {
    const gold = brushed(3, [255, 255, 255], [172, 172, 172]);
    const obsidian = marble(19, [22, 22, 26], [34, 33, 40], [92, 88, 98], 0.5);
    const rings = physical({ map: gold, color: "#f0bf62", metalness: 1, roughness: 0.28 });
    return {
      label: "Obsidian & Brushed Gold",
      sound: "stone",
      squares: {
        light: physical({ map: gold, color: "#8f7a56", metalness: 0.55, roughness: 0.5 }),
        dark: physical({ map: obsidian, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.1 }),
      },
      frame: physical({ map: obsidian, roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
      pieces: {
        w: physical({ map: gold, color: "#ffcf7a", metalness: 1, roughness: 0.3 }),
        b: physical({ map: obsidian, color: "#b9b6c6", roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06 }),
      },
      trims: { w: physical({ map: obsidian, roughness: 0.2 }), b: rings },
      symbols: { w: ["#f2cd83", "#1a1510"], b: ["#17161b", "#dcae55"] },
      coordinates: "#d4a853",
      legal: "#ffd27a",
      lastMove: "#e0a63c",
      arrow: "#ffcb66",
      hint: "#7fd4ff",
      key: { color: "#ffe9c6", intensity: 3.2 },
      fill: { sky: "#5f6a86", ground: "#1b1712", intensity: 0.8 },
      environment: { wall: "#2a2b33", lamp: "#fff0d6", intensity: 1.15 },
      exposure: 1.1,
      shadow: 0.6,
    };
  },
  neon: () => {
    const glass = { transparent: true, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03 };
    return {
      label: "Cyber Glass Neon",
      sound: "glass",
      squares: {
        light: glowing("#39d8ff", 0.25, { color: "#3c6d96", roughness: 0.18, clearcoat: 1 }),
        dark: physical({ color: "#0b1330", roughness: 0.14, clearcoat: 1 }),
      },
      frame: glowing("#5a6bff", 0.7, { color: "#0a1028", roughness: 0.15, clearcoat: 1 }),
      pieces: {
        w: glowing("#59e6ff", 1.5, { ...glass, color: "#9fe9ff", opacity: 0.74 }),
        b: glowing("#ff3fa4", 1.5, { ...glass, color: "#7a1650", opacity: 0.8 }),
      },
      trims: {
        w: physical({ color: "#000000", emissive: "#4fe3ff", emissiveIntensity: 1.6 }),
        b: physical({ color: "#000000", emissive: "#ff4fae", emissiveIntensity: 1.6 }),
      },
      symbols: { w: ["#b8f3ff", "#04202e"], b: ["#a3175f", "#ffc4e2"] },
      coordinates: "#6fdcff",
      legal: "#6dffb0",
      lastMove: "#7a6bff",
      arrow: "#8dffbf",
      hint: "#ffd84d",
      key: { color: "#c9dcff", intensity: 1.6 },
      fill: { sky: "#4a67ff", ground: "#4a0f45", intensity: 0.9 },
      environment: { wall: "#101a3e", lamp: "#bfe4ff", intensity: 0.9 },
      exposure: 1.05,
      shadow: 0.5,
    };
  },
};

const built = new Map<ThemeName, Theme>();

/** Painting a theme takes a moment, so each is made once, when first wanted. */
export function theme(name: ThemeName): Theme {
  let found = built.get(name);
  if (!found) built.set(name, (found = BUILDERS[name]()));
  return found;
}
