const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");
const { readFile } = require("fs/promises");
const { transform: svgrTransform } = require("@svgr/core");
const svgrJsx = require("@svgr/plugin-jsx");
const css = require("esbuild-css-modules-plugin");

const watch = process.argv.includes("--watch");
// Coverage builds keep the node extension bundle unminified and source-mapped
// so that V8 coverage can be mapped back to the TypeScript sources.
const coverage = process.argv.includes("--coverage");
const minify = !watch || process.argv.includes("--minify");
const defineProd = process.argv.includes("--defineProd");

const testDir = path.join(__dirname, "src", "test");

/**
 * Escapes characters that are unsafe in generated code even inside a
 * JSON.stringify'd string literal (line terminators, `<`/`>` and `/`).
 */
const escapeUnsafeChars = str =>
	str.replace(
		/[<>/\b\f\n\r\t\0\u2028\u2029]/g,
		ch =>
			({
				"<": "\\u003C",
				">": "\\u003E",
				"/": "\\u002F",
				"\b": "\\b",
				"\f": "\\f",
				"\n": "\\n",
				"\r": "\\r",
				"\t": "\\t",
				"\0": "\\0",
				"\u2028": "\\u2028",
				"\u2029": "\\u2029",
			})[ch],
	);
const toCodeString = value => escapeUnsafeChars(JSON.stringify(value));

/**
 * Resolves `import { testFiles } from "test-files:"` to a module that lazily
 * imports every `*.test.ts` file under src/test, so new test files can't be
 * silently left out of the run.
 */
const testFilesPlugin = {
	name: "test-files",
	setup(build) {
		build.onResolve({ filter: /^test-files:$/ }, args => ({
			path: args.path,
			namespace: "test-files",
		}));
		build.onLoad({ filter: /.*/, namespace: "test-files" }, async () => {
			const files = (await fs.promises.readdir(testDir, { recursive: true }))
				.map(f => f.split(path.sep).join("/"))
				.filter(f => f.endsWith(".test.ts"))
				.sort();
			const entries = files.map(
				f =>
					`{ file: ${toCodeString(`src/test/${f}`)}, load: () => import(${toCodeString(`./${f}`)}) }`,
			);
			return {
				contents: `export const testFiles = [\n${entries.join(",\n")}\n];`,
				resolveDir: testDir,
				loader: "js",
				watchDirs: [testDir, ...files.map(f => path.dirname(path.join(testDir, f)))],
			};
		});
	},
};

/**
 * v8-to-istanbul (used by c8) filters remapped coverage using the raw source
 * map paths, which esbuild writes relative to the output file. Make them
 * absolute in coverage builds so include/exclude rules apply correctly.
 */
async function absolutizeSourceMap(outfile) {
	const mapFile = `${outfile}.map`;
	const map = JSON.parse(await fs.promises.readFile(mapFile, "utf8"));
	map.sources = map.sources.map(s =>
		/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : path.resolve(path.dirname(outfile), s),
	);
	await fs.promises.writeFile(mapFile, JSON.stringify(map));
}

function build(options) {
	(async () => {
		if (watch) {
			const context = await esbuild.context(options);
			await context.watch();
		} else {
			await esbuild.build(options);
			if (coverage && options.sourcemap) {
				await absolutizeSourceMap(options.outfile);
			}
		}
	})().catch(() => process.exit(1));
}

// Imports .svg files as React components (replaces esbuild-plugin-svgr, which
// pins its esbuild peer dependency to 0.25).
const svgr = {
	name: "svgr",
	setup(build) {
		build.onLoad({ filter: /\.svg$/ }, async args => ({
			contents: await svgrTransform(
				await readFile(args.path, "utf8"),
				{ plugins: [svgrJsx] },
				{ filePath: args.path },
			),
			loader: "jsx",
		}));
	},
};

// Build the editor provider
build({
	entryPoints: ["src/extension.ts"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	external: ["vscode"],
	sourcemap: watch || coverage,
	minify: minify && !coverage,
	platform: "node",
	outfile: "dist/extension.js",
});

// Build the test cases. These are not shipped, so they're always readable and
// source-mapped, and live outside of dist/.
build({
	entryPoints: ["src/test/index.ts"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	external: ["vscode", "mocha", "chai"],
	sourcemap: true,
	minify: false,
	platform: "node",
	outfile: "out/test.js",
	// Webview modules under test read navigator.userAgent, which the extension host doesn't have.
	define: { "navigator.userAgent": '""' },
	plugins: [testFilesPlugin, svgr, css({ v2: true, filter: /\.css$/i })],
});

build({
	entryPoints: ["src/extension.ts"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	format: "cjs",
	external: ["vscode", "fs", "worker_threads"],
	minify,
	platform: "browser",
	outfile: "dist/web/extension.js",
});

build({
	entryPoints: ["shared/diffWorker.ts"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	format: "cjs",
	external: ["vscode", "worker_threads"],
	minify,
	platform: "browser",
	outfile: "dist/diffWorker.js",
});

// Build the data inspector
build({
	entryPoints: ["media/data_inspector/inspector.ts"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	external: ["vscode"],
	sourcemap: watch ? "inline" : false,
	minify,
	platform: "browser",
	outfile: "dist/inspector.js",
});

// Build the webview editors
build({
	entryPoints: ["media/editor/hexEdit.tsx"],
	tsconfig: "./tsconfig.json",
	bundle: true,
	external: ["vscode"],
	sourcemap: watch,
	minify,
	platform: "browser",
	outfile: "dist/editor.js",
	define: defineProd
		? {
				"process.env.NODE_ENV": defineProd ? '"production"' : '"development"',
			}
		: undefined,
	plugins: [svgr, css({ v2: true, filter: /\.css$/i })],
});
