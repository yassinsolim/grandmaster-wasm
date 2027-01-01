import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative, so the build works under any path of GitHub Pages.
  base: "./",
  build: { target: "es2023", assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  worker: { format: "es" },
  test: { include: ["tests/**/*.test.ts"] },
});
