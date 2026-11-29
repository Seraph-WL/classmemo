// Run from the workspace root with: npx vitest run --config apps/mobile/tests/vitest.config.mjs
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../../../", import.meta.url)),
  resolve: { dedupe: ["react", "react-dom"] },
  esbuild: { jsx: "automatic" },
  test: { include: ["apps/mobile/tests/**/*.test.jsx"], environment: "jsdom" },
});
