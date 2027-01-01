import { defineConfig } from "@playwright/test";

// GPU=1 uses the real graphics card. Without it Chromium draws in software, as it does in CI.
// LIVE=<address> tests a deployed site instead of dist/.
const gpu = process.env.GPU === "1";
const live = process.env.LIVE;

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: "list",
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: live ?? "http://localhost:4197/",
    channel: "chromium",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: gpu ? 1 : 0.5, // a quarter of the pixels to draw in software
    launchOptions: {
      args: gpu
        ? ["--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "win32" ? ["--use-angle=d3d11"] : [])]
        : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    },
  },
  // Tests the files that ship, so build first.
  webServer: live ? undefined : { command: "npx vite preview --port 4197 --strictPort", port: 4197, reuseExistingServer: !process.env.CI },
});
