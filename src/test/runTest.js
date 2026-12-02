/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

// Usage: node ./src/test/runTest.js [--grep <pattern>] [--coverage]
// Set VSCODE_TEST_VERSION to test with a specific VS Code version or "insiders".
// The tests need an extension host that can require() ESM (Node >= 22.12) since
// mocha and chai are ESM-only.
// Expects `npm run compile` (or `npm test`, which runs it) to have built out/test.js.

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { downloadAndUnzipVSCode, runTests } = require("@vscode/test-electron");

const root = path.resolve(__dirname, "../..");

function parseArgs(argv) {
	const args = { coverage: false, grep: undefined };
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === "--coverage") {
			args.coverage = true;
		} else if (argv[i] === "--grep" || argv[i] === "-g") {
			args.grep = argv[++i];
		} else if (argv[i].startsWith("--grep=")) {
			args.grep = argv[i].slice("--grep=".length);
		} else {
			throw new Error(`Unknown argument: ${argv[i]}`);
		}
	}
	return args;
}

/**
 * Downloads VS Code (or reuses the cached copy) and returns its executable.
 * VS Code 1.110+ renamed the macOS binary from "Electron" to the product name,
 * which @vscode/test-electron < 3 doesn't know about.
 */
async function getVSCodeExecutable() {
	const executable = await downloadAndUnzipVSCode({
		version: process.env.VSCODE_TEST_VERSION || undefined,
	});
	if (process.platform === "darwin" && !fs.existsSync(executable)) {
		for (const name of ["Code", "Code - Insiders"]) {
			const candidate = path.join(path.dirname(executable), name);
			if (fs.existsSync(candidate)) {
				return candidate;
			}
		}
	}
	return executable;
}

function reportCoverage(tempDirectory) {
	const c8 = require.resolve("c8/bin/c8.js");
	const result = cp.spawnSync(
		process.execPath,
		[c8, "report", "--temp-directory", tempDirectory],
		{ cwd: root, stdio: "inherit" },
	);
	if (result.status !== 0) {
		throw new Error(`c8 report exited with code ${result.status}`);
	}
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	const extensionTestsPath = path.resolve(root, "out/test.js");
	if (!fs.existsSync(extensionTestsPath)) {
		throw new Error(`${extensionTestsPath} does not exist, run "npm run compile" first`);
	}

	const extensionTestsEnv = {};
	if (args.grep) {
		extensionTestsEnv.MOCHA_GREP = args.grep;
	}

	const coverageTmp = path.join(root, "coverage", "tmp");
	if (args.coverage) {
		fs.rmSync(coverageTmp, { recursive: true, force: true });
		extensionTestsEnv.HEXEDITOR_COVERAGE_DIR = coverageTmp;
	}

	// VS Code puts its IPC socket in the user data dir. The default location
	// under .vscode-test can exceed the macOS socket path limit (103 chars)
	// in deeply nested checkouts, so use a short temp dir instead.
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hxt-"));
	try {
		await runTests({
			vscodeExecutablePath: await getVSCodeExecutable(),
			extensionDevelopmentPath: root,
			extensionTestsPath,
			extensionTestsEnv,
			launchArgs: [
				root,
				"--disable-extensions",
				"--disable-workspace-trust",
				`--user-data-dir=${userDataDir}`,
			],
		});
	} finally {
		// VS Code's child processes can still hold files in the profile open for
		// a moment after it exits (notably on Windows), so cleanup is best-effort.
		try {
			fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
		} catch (e) {
			console.warn(`Could not remove ${userDataDir}: ${e}`);
		}
		if (args.coverage && fs.existsSync(coverageTmp)) {
			reportCoverage(coverageTmp);
		}
	}
}

main().catch(err => {
	console.error("Failed to run tests:", err);
	process.exit(1);
});
