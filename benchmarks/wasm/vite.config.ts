import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const benchmarkRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: benchmarkRoot,
  build: {
    target: "es2022",
    minify: true,
    sourcemap: false,
  },
  server: {
    host: "127.0.0.2",
    port: 3000,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.2",
    port: 3000,
    strictPort: true,
  },
});
