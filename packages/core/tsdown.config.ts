import { defineConfig } from "tsdown";

export default defineConfig({
  // src/experimental holds test-only spikes; keep them out of dist and the tarball.
  entry: ["src/**/*.ts", "!src/experimental/**"],
  format: "esm",
  target: "esnext",
  unbundle: true,
  fixedExtension: false,
  dts: { sourcemap: true },
  sourcemap: true,
  clean: true,
  outDir: "dist",
});
