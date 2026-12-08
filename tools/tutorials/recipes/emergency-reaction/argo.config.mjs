import { defineConfig } from "@argo-video/cli";
export default defineConfig({
  baseURL: process.env.GBB_TUTORIAL_BASE_URL ?? "http://127.0.0.1:44984",
  demosDir: "demos",
  outputDir: "capture",
  video: {
    width: 540,
    height: 960,
    fps: 30,
    browser: "chromium",
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    captureMode: "jpeg-stitch",
    jpegQuality: 92,
  },
  overlays: { autoBackground: false },
});
