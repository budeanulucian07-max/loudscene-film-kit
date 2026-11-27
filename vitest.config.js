import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.js"],
    // the integration test renders a film with Chromium and ffmpeg
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // one file at a time: renders are heavy, and the machines that run them are not all big
    fileParallelism: false,
  },
});
