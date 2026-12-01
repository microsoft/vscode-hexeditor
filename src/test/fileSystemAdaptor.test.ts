/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { execFileSync } from "child_process";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { accessFile } from "../fileSystemAdaptor";
import { getTempFile } from "./util";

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
	describe("native files", () => {
		it("opens files that can't be written despite their permission bits as readonly (#440)", async function () {
			if (process.platform !== "darwin") {
				// Uses the macOS immutable flag to deny writes regardless of permission bits
				this.skip();
			}

			const uri = await getTempFile(new Uint8Array([1, 2, 3]));
			execFileSync("chflags", ["uchg", uri.fsPath]);
			try {
				const accessor = await accessFile(uri);
				expect(accessor.isReadonly).to.equal(true);
				expect(await accessor.getSize()).to.equal(3);
				accessor.dispose();
			} finally {
				execFileSync("chflags", ["nouchg", uri.fsPath]);
			}
		});
	});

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

	describe("watch", () => {
		let dir: string;

		before(async () => {
			dir = await fs.mkdtemp(join(tmpdir(), "vscode-hexeditor-watch-"));
		});

		after(async () => {
			await fs.rm(dir, { recursive: true, force: true });
		});

		/** Resolves to whether a change event is seen for the file within the timeout. */
		const seesChange = async (name: string, timeout = 5000) => {
			const file = join(dir, name);
			await fs.writeFile(file, "a");
			const accessor = await accessFile(vscode.Uri.file(file));
			let changed = false;
			const watcher = accessor.watch(
				() => (changed = true),
				() => {},
			);

			try {
				// Watchers start asynchronously, so keep touching the file until an event arrives.
				for (let elapsed = 0; elapsed < timeout && !changed; elapsed += 250) {
					await fs.writeFile(file, String(elapsed));
					await new Promise(r => setTimeout(r, 250));
				}
				return changed;
			} finally {
				watcher.dispose();
				accessor.dispose();
			}
		};

		it("notices changes to files with special characters in their name (#582)", async function () {
			this.timeout(30_000);
			const names = ["plain.bin", "with space.bin", "glob[1].bin", "glob{a,b}.bin"];
			const missed: string[] = [];
			for (const name of names) {
				if (!(await seesChange(name))) {
					missed.push(name);
				}
			}
			expect(missed).to.deep.equal([]);
		});
	});
});
