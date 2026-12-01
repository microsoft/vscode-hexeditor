/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { accessFile } from "../fileSystemAdaptor";

/** Minimal in-memory provider, used to exercise accessors for non-`file` schemes. */
class MemoryFileSystemProvider implements vscode.FileSystemProvider {
	public readonly files = new Map<string, Uint8Array>();
	private readonly changeEmitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
	public readonly onDidChangeFile = this.changeEmitter.event;

	watch(): vscode.Disposable {
		return new vscode.Disposable(() => {});
	}

	stat(uri: vscode.Uri): vscode.FileStat {
		const contents = this.files.get(uri.path);
		if (!contents) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		return { type: vscode.FileType.File, ctime: 0, mtime: 0, size: contents.byteLength };
	}

	readDirectory(): [string, vscode.FileType][] {
		return [];
	}

	createDirectory(): void {}

	readFile(uri: vscode.Uri): Uint8Array {
		const contents = this.files.get(uri.path);
		if (!contents) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		return contents.slice();
	}

	writeFile(uri: vscode.Uri, content: Uint8Array): void {
		this.files.set(uri.path, content.slice());
		this.changeEmitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
	}

	delete(uri: vscode.Uri): void {
		this.files.delete(uri.path);
	}

	rename(): void {
		throw vscode.FileSystemError.NoPermissions();
	}

	dispose() {
		this.changeEmitter.dispose();
	}
}

const readAll = async (it: AsyncIterable<Uint8Array>) => {
	const out: number[] = [];
	for await (const chunk of it) {
		out.push(...chunk);
	}
	return out;
};

describe("fileSystemAdaptor", () => {
	describe("non-file schemes", () => {
		const scheme = "hexeditor-test-memfs";
		const provider = new MemoryFileSystemProvider();
		let registration: vscode.Disposable;

		before(() => {
			registration = vscode.workspace.registerFileSystemProvider(scheme, provider);
		});

		after(() => {
			registration.dispose();
			provider.dispose();
		});

		it("saves length-changing edits without corrupting the file (#585)", async () => {
			const uri = vscode.Uri.from({ scheme, path: "/file.bin" });
			provider.files.set(uri.path, new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));

			const model = new HexDocumentModel({
				accessor: await accessFile(uri),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});

			// Prime the accessor's cache, as the editor does when it renders the file
			expect(await readAll(model.readWithUnsavedEdits())).to.have.length(10);

			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 3, value: new Uint8Array([0xaa, 0xbb]) },
			]);
			await model.save();

			const expected = [0, 1, 2, 0xaa, 0xbb, 3, 4, 5, 6, 7, 8, 9];
			expect([...provider.files.get(uri.path)!]).to.deep.equal(expected);
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(expected);
			expect(await model.size()).to.equal(expected.length);

			model.dispose();
		});
	});
});
