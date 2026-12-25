import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  // The real module throws outside a React server bundle; tests run plain Node.
  "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
};

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        resolve: { alias },
        test: { name: "integration", include: ["tests/integration/**/*.test.ts"], fileParallelism: false, testTimeout: 20_000, hookTimeout: 30_000 },
      },
      {
        // Against a real Stripe sandbox, by hand: `npm run test:stripe`. CI has no key.
        resolve: { alias },
        test: { name: "stripe", include: ["tests/stripe/**/*.test.ts"], fileParallelism: false, testTimeout: 180_000, hookTimeout: 60_000 },
      },
    ],
  },
});
