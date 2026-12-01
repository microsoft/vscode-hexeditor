/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { createHash, randomBytes } from "crypto";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { accessFile } from "../fileSystemAdaptor";

let testFiles: string[] = [];

export const getTempFile = async (initialContents?: Uint8Array): Promise<vscode.Uri> => {
	const fname = join(tmpdir(), `vscode-hexeditor-test-${randomBytes(8).toString("hex")}.bin`);
	testFiles.push(fname);
	if (initialContents) {
		await fs.writeFile(fname, initialContents);
	}

	return vscode.Uri.file(fname);
};

export const getTestFileAccessor = async (initialContents?: Uint8Array): Promise<FileAccessor> =>
	accessFile(await getTempFile(initialContents));

afterEach(async () => {
	// Tests don't necessarily create every temp file they ask for.
	await Promise.all(testFiles.map(f => fs.rm(f, { force: true })));
	testFiles = [];
});

/** Reads the whole iterable into a single buffer. */
export const readAll = async (iterable: AsyncIterable<Uint8Array>): Promise<Uint8Array> => {
	const chunks: Uint8Array[] = [];
	for await (const chunk of iterable) {
		chunks.push(chunk.slice());
	}
	return new Uint8Array(Buffer.concat(chunks));
};

/** Asserts that the promise rejects, returning the error. */
export const expectRejection = async (promise: Thenable<unknown>): Promise<unknown> => {
	try {
		await promise;
	} catch (e) {
		return e;
	}
	throw new Error("Expected the promise to reject");
};

/** Simple, slow, seedable pseudo-random number generator */
export const pseudoRandom =
	(seed: string | Buffer): (() => number) =>
	() => {
		const digest = createHash("sha256").update(seed).digest();
		seed = digest;
		return digest.readUInt32BE() / 0xff_ff_ff_ff;
	};
