/**
 * Bundle the API into backend/dist/server.js, with the two maintenance
 * scripts beside it (seed-demo.js, reset-password.js) so they can be run in
 * production without the development tools.
 *
 * The shared economics engine is compiled into the bundle; third-party
 * packages stay external and are loaded from node_modules at run time.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8"));
const external = Object.keys(manifest.dependencies).filter((name) => !name.startsWith("@sodapop/"));

fs.rmSync(path.join(here, "dist"), { recursive: true, force: true });

const result = await build({
  absWorkingDir: here,
  entryPoints: ["src/server.ts", "src/scripts/seed-demo.ts", "src/scripts/reset-password.ts"],
  outdir: "dist",
  // Keep every entry point directly in dist/: the code finds the repository root
  // (for .env, the data directory and the built web app) relative to its own file.
  entryNames: "[name]",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external,
  sourcemap: true,
  legalComments: "none",
  logLevel: "info",
  metafile: true,
});

for (const [file, output] of Object.entries(result.metafile.outputs)) {
  if (output.entryPoint) console.log(`${file}: ${(output.bytes / 1024).toFixed(0)} kB`);
}
