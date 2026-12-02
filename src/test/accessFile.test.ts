/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import * as vscode from "vscode";
import { accessFile } from "../fileSystemAdaptor";
import { expectRejection, getTempFile } from "./util";

/** Minimal in-memory file system for exercising non-file schemes. */
class MemoryFileSystem implements vscode.FileSystemProvider {
	public readonly files = new Map<string, Uint8Array>();
	private readonly emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
	public readonly onDidChangeFile = this.emitter.event;

	watch(): vscode.Disposable {
		return new vscode.Disposable(() => {});
	}
	stat(uri: vscode.Uri): vscode.FileStat {
		const data = this.get(uri);
		return { type: vscode.FileType.File, ctime: 0, mtime: 0, size: data.length };
	}
	readFile(uri: vscode.Uri): Uint8Array {
		return this.get(uri).slice();
	}
	writeFile(uri: vscode.Uri, content: Uint8Array): void {
		this.files.set(uri.path, content.slice());
	}
	readDirectory(): [string, vscode.FileType][] {
		return [];
	}
	createDirectory(): void {}
	delete(uri: vscode.Uri): void {
		this.files.delete(uri.path);
	}
	rename(): void {
		throw vscode.FileSystemError.NoPermissions();
	}
	private get(uri: vscode.Uri) {
		const data = this.files.get(uri.path);
		if (!data) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		return data;
	}
}

const bytes = (...b: number[]) => new Uint8Array(b);
const original = bytes(0, 1, 2, 3, 4, 5, 6, 7, 8, 9);

const read = async (
	accessor: { read(offset: number, target: Uint8Array): Promise<number> },
	offset: number,
	length: number,
) => {
	const target = new Uint8Array(length);
	const n = await accessor.read(offset, target);
	return Array.from(target.subarray(0, n));
};

async function* stream(...chunks: Uint8Array[]) {
	yield* chunks;
}

describe("accessFile", () => {
	describe("local files", () => {
		it("reads files incrementally", async () => {
			const accessor = await accessFile(await getTempFile(original));
			expect(accessor.supportsIncremetalAccess).to.equal(true);
			expect(accessor.isReadonly).to.equal(false);
			expect(accessor.pageSize).to.equal(128 * 1024);
			expect(await accessor.getSize()).to.equal(10);
			expect(await read(accessor, 2, 4)).to.deep.equal([2, 3, 4, 5]);
			expect(await read(accessor, 8, 4)).to.deep.equal([8, 9]);
			expect(await read(accessor, 20, 4)).to.deep.equal([]);
			accessor.dispose();
		});

		it("writes bulk edits in place", async () => {
			const file = await getTempFile(original);
			const accessor = await accessFile(file);
			await accessor.writeBulk([
				{ offset: 0, data: bytes(10, 11) },
				{ offset: 9, data: bytes(19) },
			]);
			expect(await read(accessor, 0, 20)).to.deep.equal([10, 11, 2, 3, 4, 5, 6, 7, 8, 19]);
			expect(Array.from(await fs.readFile(file.fsPath))).to.deep.equal([
				10, 11, 2, 3, 4, 5, 6, 7, 8, 19,
			]);
			accessor.dispose();
		});

		it("replaces the file with a stream", async () => {
			const file = await getTempFile(original);
			const accessor = await accessFile(file);
			expect(await read(accessor, 0, 3)).to.deep.equal([0, 1, 2]);

			await accessor.writeStream(stream(bytes(7, 8), bytes(9)));
			expect(Array.from(await fs.readFile(file.fsPath))).to.deep.equal([7, 8, 9]);
			expect(await accessor.getSize()).to.equal(3);
			expect(await read(accessor, 0, 10)).to.deep.equal([7, 8, 9]);
			await expectRejection(fs.stat(`${file.fsPath}.tmp`));
			accessor.dispose();
		});

		it("closes its file handle when disposed", async () => {
			const accessor = await accessFile(await getTempFile(original));
			expect(await read(accessor, 0, 1)).to.deep.equal([0]);

			// the accessor keeps the handle open for a while after reading
			const handle: { fd: number } = (accessor as any).handle.handle;
			expect(handle.fd).to.be.greaterThan(-1);
			accessor.dispose();
			await new Promise(r => setTimeout(r, 10));
			expect(handle.fd).to.equal(-1);
		});

		it("detects read-only files", async () => {
			const file = await getTempFile(original);
			await fs.chmod(file.fsPath, 0o444);
			try {
				const accessor = await accessFile(file);
				expect(accessor.isReadonly).to.equal(true);
				expect(await read(accessor, 0, 2)).to.deep.equal([0, 1]);
				accessor.dispose();
			} finally {
				await fs.chmod(file.fsPath, 0o644);
			}
		});

		it("treats compared (hexdiff) files as read-only", async () => {
			const file = await getTempFile(original);
			const accessor = await accessFile(file.with({ scheme: "hexdiff" }));
			expect(accessor.isReadonly).to.equal(true);
			expect(await read(accessor, 0, 3)).to.deep.equal([0, 1, 2]);
			accessor.dispose();
		});
	});

	describe("untitled documents", () => {
		it("reads the untitled document data", async () => {
			const accessor = await accessFile(vscode.Uri.parse("untitled:Untitled-hex"), original);
			expect(accessor.isReadonly).to.equal(false);
			expect(await accessor.getSize()).to.equal(10);
			expect(await read(accessor, 7, 5)).to.deep.equal([7, 8, 9]);
			expect(await read(accessor, 10, 5)).to.deep.equal([]);
			expect(await accessor.read(15, new Uint8Array(5))).to.equal(0);
		});

		it("starts empty without data", async () => {
			const accessor = await accessFile(vscode.Uri.parse("untitled:Untitled-empty"));
			expect(await accessor.getSize()).to.equal(0);
			expect(await read(accessor, 0, 5)).to.deep.equal([]);
		});
	});

	describe("other file systems", () => {
		const memfs = new MemoryFileSystem();
		const readonlyMemfs = new MemoryFileSystem();
		const disposables: vscode.Disposable[] = [];
		const uri = vscode.Uri.from({ scheme: "hextest-memfs", path: "/file.bin" });

		before(() => {
			disposables.push(
				vscode.workspace.registerFileSystemProvider("hextest-memfs", memfs),
				vscode.workspace.registerFileSystemProvider("hextest-memfs-ro", readonlyMemfs, {
					isReadonly: true,
				}),
			);
		});
		after(() => disposables.forEach(d => d.dispose()));
		beforeEach(() => memfs.files.set(uri.path, original.slice()));

		it("reads through the workspace file system", async () => {
			const accessor = await accessFile(uri);
			expect(accessor.supportsIncremetalAccess).to.not.equal(true);
			expect(accessor.isReadonly).to.equal(false);
			expect(await accessor.getSize()).to.equal(10);
			expect(await read(accessor, 4, 3)).to.deep.equal([4, 5, 6]);
			expect(await read(accessor, 10, 3)).to.deep.equal([]);
			expect(await accessor.read(20, new Uint8Array(3))).to.equal(0);
		});

		it("is read-only on read-only file systems", async () => {
			const roUri = uri.with({ scheme: "hextest-memfs-ro" });
			readonlyMemfs.files.set(roUri.path, original.slice());
			const accessor = await accessFile(roUri);
			expect(accessor.isReadonly).to.equal(true);
		});

		it("writes bulk edits", async () => {
			const accessor = await accessFile(uri);
			await accessor.writeBulk([{ offset: 3, data: bytes(33, 34) }]);
			expect(Array.from(memfs.files.get(uri.path)!)).to.deep.equal([
				0, 1, 2, 33, 34, 5, 6, 7, 8, 9,
			]);
			expect(await read(accessor, 2, 3)).to.deep.equal([2, 33, 34]);
		});

		it("writes streams", async () => {
			const accessor = await accessFile(uri);
			await accessor.writeStream(stream(bytes(1, 2), bytes(3), bytes(4, 5, 6)));
			expect(Array.from(memfs.files.get(uri.path)!)).to.deep.equal([1, 2, 3, 4, 5, 6]);
		});

		it("doesn't write a cancelled stream", async () => {
			const accessor = await accessFile(uri);
			const cts = new vscode.CancellationTokenSource();
			async function* cancelling() {
				yield bytes(1);
				cts.cancel();
				yield bytes(2);
			}
			expect(await expectRejection(accessor.writeStream(cancelling(), cts.token))).to.be.instanceOf(
				vscode.CancellationError,
			);
			expect(Array.from(memfs.files.get(uri.path)!)).to.deep.equal(Array.from(original));
		});

		it("rereads the file once invalidated", async () => {
			const accessor = await accessFile(uri);
			expect(await read(accessor, 0, 2)).to.deep.equal([0, 1]);
			memfs.files.set(uri.path, bytes(5, 6, 7));
			accessor.invalidate!();
			expect(await read(accessor, 0, 5)).to.deep.equal([5, 6, 7]);
		});
	});
});
