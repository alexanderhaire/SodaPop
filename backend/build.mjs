/**
 * Bundle the API into one file, backend/dist/server.js.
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
  entryPoints: ["src/server.ts"],
  outfile: "dist/server.js",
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

const bytes = Object.values(result.metafile.outputs).find((output) => output.entryPoint)?.bytes ?? 0;
console.log(`backend bundle: ${(bytes / 1024).toFixed(0)} kB`);
