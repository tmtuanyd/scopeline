import next from "eslint-config-next";
import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", ".postgres/**", "node_modules/**", "next-env.d.ts", "playwright-report/**", "test-results/**"] },
  ...next,
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    // The owner's connection bypasses row-level security. These are the files that work before a tenant is
    // known or for no tenant at all; adding one should be a decision, not an accident.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/server/db/client.ts",
      "src/server/auth.ts",
      "src/server/session.ts",
      "src/server/rate-limit.ts",
      "src/server/demo/*.ts",
      "src/server/billing/*.ts",
      "src/server/services/workspaces.ts",
      "src/server/services/team.ts",
      "src/server/services/api-keys.ts",
      "src/app/api/health/route.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "@/server/db/client", importNames: ["ownerDb"], message: "Use withActor(). ownerDb() bypasses tenant isolation." }] }],
    },
  },
  {
    files: ["src/domain/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [{ group: ["@/server/*", "react", "next/*", "drizzle-orm"], message: "Domain logic stays free of frameworks and storage." }] }] },
  },
];

export default config;
