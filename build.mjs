// Bundles each entry of the extension into dist/, copies the static files and Excalidraw's fonts.
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("static", "dist", { recursive: true });
cpSync("node_modules/@excalidraw/excalidraw/dist/prod/fonts", "dist/fonts", { recursive: true });

const common = {
	bundle: true,
	outdir: "dist",
	target: "chrome120",
	define: { "process.env.NODE_ENV": '"production"', "process.env.IS_PREACT": '"false"' },
	minify: !watch,
	sourcemap: watch ? "inline" : false,
	logLevel: "warning",
	conditions: ["production"],
	loader: { ".woff2": "file", ".ttf": "file" },
};
const builds = [
	// Content scripts cannot be modules.
	{ ...common, entryPoints: { content: "src/content.ts", tick: "src/tick.ts" }, format: "iife" },
	{ ...common, entryPoints: { background: "src/background.ts", offscreen: "src/offscreen.ts", overlay: "src/overlay/main.tsx", options: "src/options.tsx" }, format: "esm", splitting: true, chunkNames: "chunks/[name]-[hash]" },
];
if (watch) for (const b of builds) await (await esbuild.context(b)).watch();
else await Promise.all(builds.map((b) => esbuild.build(b)));
