import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Integracijski testovi nad pravom bazom; vidi `tests/integration/helpers/index.ts`. */
export default defineConfig({
  // Testovi ne smiju povući `.env.local` (tu može biti prava baza).
  envDir: false,
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Next ovaj paket rješava sam; Vitestu treba prazna zamjena.
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    setupFiles: ["tests/integration/setup.ts"],
    // Svi fajlovi dijele jednu bazu (i prazne je), pa idu jedan za drugim.
    fileParallelism: false,
    // Prava baza na opterećenoj mašini zna biti spora; podrazumijevanih 5 s je premalo.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
