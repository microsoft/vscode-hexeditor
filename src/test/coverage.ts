/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { promises as fs } from "fs";
import { Session } from "inspector";
import { join, resolve } from "path";
import { pathToFileURL } from "url";

/**
 * Collects V8 precise coverage for this (extension host) process and writes
 * it in the format that `c8 report` consumes. Only scripts from this
 * repository's build output are kept.
 */
export async function startCoverage(outDir: string): Promise<() => Promise<void>> {
	const session = new Session();
	session.connect();
	const post = (method: string, params?: object) =>
		new Promise<any>((resolve, reject) =>
			session.post(method, params, (err, result) => (err ? reject(err) : resolve(result))),
		);

	await post("Profiler.enable");
	await post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

	return async () => {
		const { result } = await post("Profiler.takePreciseCoverage");
		await post("Profiler.stopPreciseCoverage");
		session.disconnect();

		const root = pathToFileURL(resolve(__dirname, "..")).href;
		const ownScripts = (result as { url: string }[]).filter(
			s => s.url.startsWith(`${root}/dist/`) || s.url.startsWith(`${root}/out/`),
		);

		await fs.mkdir(outDir, { recursive: true });
		await fs.writeFile(
			join(outDir, `coverage-${process.pid}-${Date.now()}.json`),
			JSON.stringify({ result: ownScripts }),
		);
	};
}
