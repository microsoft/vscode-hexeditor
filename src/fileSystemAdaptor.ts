// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.
import { ConstantBackoff, handleWhen, retry } from "cockatiel";
import type fs from "fs";
import type os from "os";
import * as vscode from "vscode";
import { FileAccessor, FileWriteOp } from "../shared/fileAccessor";

declare function require(_name: "fs"): typeof fs;
declare function require(_name: "os"): typeof os;

export const accessFile = async (
	uri: vscode.Uri,
	untitledDocumentData?: Uint8Array,
): Promise<FileAccessor> => {
	if (uri.scheme === "untitled") {
		return new UntitledFileAccessor(uri, untitledDocumentData ?? new Uint8Array());
	}

	if (uri.scheme === "vscode-debug-memory") {
		const { permissions = 0 } = await vscode.workspace.fs.stat(uri);
		return new DebugFileAccessor(uri, !!(permissions & vscode.FilePermission.Readonly));
	}

	// try to use native file access for local files to allow large files to be handled efficiently
	// todo@connor4312/lramos: push forward extension host API for this.
	if (uri.scheme === "file" || uri.scheme === "hexdiff") {
		try {
			// eslint-disable @typescript-eslint/no-var-requires
			const fs = require("fs");
			const os = require("os");
			// eslint-enable @typescript-eslint/no-var-requires

			const fileStats = await fs.promises.stat(uri.fsPath);
			const { uid, gid } = os.userInfo();

			const isReadonly: boolean =
				uid === -1 || uid === fileStats.uid
					? !(fileStats.mode & 0o200) // owner
					: gid === fileStats.gid
						? !(fileStats.mode & 0o020) // group
						: !(fileStats.mode & 0o002); // other

			if (fileStats.isFile()) {
				// Diff is readonly since the diff is only computed at the beginning once
				return new NativeFileAccessor(
					uri,
					uri.scheme === "hexdiff" || isReadonly || !(await canOpenForWriting(fs, uri.fsPath)),
					fs,
				);
			}
		} catch {
			// probably not node.js, or file does not exist
		}
	}

	return new SimpleFileAccessor(uri);
};

/**
 * Permission bits don't account for ACLs, network shares, read-only mounts,
 * or file flags, so check that the file can actually be opened for writing
 * rather than failing to open it at all later (#440).
 */
const canOpenForWriting = async (_fs: typeof fs, path: string): Promise<boolean> => {
	try {
		const handle = await _fs.promises.open(path, _fs.constants.O_RDWR);
		await handle.close();
		return true;
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		return code !== "EACCES" && code !== "EPERM" && code !== "EROFS";
	}
};

class FileHandleContainer {
	private borrowQueue: ((h: fs.promises.FileHandle | Error) => Promise<void>)[] = [];
	private handle?: fs.promises.FileHandle;
	private disposeTimeout?: NodeJS.Timeout;
	private disposed = false;

	constructor(
		public readonly path: string,
		public readonly flags: number,
		private readonly _fs: typeof fs,
	) {}

	/** Borrows the file handle to run the function. */
	public borrow<R>(fn: (handle: fs.promises.FileHandle) => R): Promise<R> {
		if (this.disposed) {
			return Promise.reject(new Error("FileHandle was disposed"));
		}

		return new Promise<R>((resolve, reject) => {
			this.borrowQueue.push(async handle => {
				if (handle instanceof Error) {
					return reject(handle);
				}

				try {
					resolve(await fn(handle));
				} catch (e) {
					reject(e);
				}
			});

			if (this.borrowQueue.length === 1) {
				this.process();
			}
		});
	}

	public dispose() {
		this.disposed = true;
		this.handle?.close().catch(() => {
			// ignored, the handle is no longer used
		});
		this.handle = undefined;
		if (this.disposeTimeout) {
			clearTimeout(this.disposeTimeout);
		}
		this.rejectAll(new Error("FileHandle was disposed"));
	}

	/* Closes the handle, but allows it to be reopened if another borrow happens */
	public async close() {
		await this.handle?.close();
		this.handle = undefined;
		if (this.disposeTimeout) {
			clearTimeout(this.disposeTimeout);
		}
	}

	private rejectAll(error: Error) {
		while (this.borrowQueue.length) {
			this.borrowQueue.pop()!(error);
		}
	}

	private async process() {
		if (this.disposeTimeout) {
			clearTimeout(this.disposeTimeout);
		}

		while (this.borrowQueue.length) {
			if (!this.handle) {
				try {
					this.handle = await this._fs.promises.open(
						this.path,
						this.flags | this._fs.constants.O_CREAT,
					);
				} catch (e) {
					return this.rejectAll(e as Error);
				}
			}

			await this.borrowQueue[0]?.(this.handle);
			this.borrowQueue.shift();
		}

		// When no one is using the handle, close it after some time. Otherwise the
		// filesystem will lock the file which would be frustating to users.
		if (this.handle) {
			this.disposeTimeout = setTimeout(() => {
				this.handle?.close();
				this.handle = undefined;
			}, 1000);
		}
	}
}

/**
 * Whether a failed rename is worth retrying. The file might take a moment to
 * show up on disk after operations flush, and on Windows antivirus scanners
 * and indexers can briefly hold the target open, failing the rename with
 * EPERM, EACCES or EBUSY until they let go.
 */
export const isTransientRenameError = (
	error: unknown,
	platform: string = process.platform,
): boolean => {
	const code = (error as NodeJS.ErrnoException | undefined)?.code;
	return (
		code === "ENOENT" ||
		(platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY"))
	);
};

const retryRename = retry(
	handleWhen(e => isTransientRenameError(e)),
	{
		maxAttempts: 50,
		backoff: new ConstantBackoff(50),
	},
);

const filePageSize = 128 * 1024;

/** Native accessor using Node's filesystem. This can be used. */
class NativeFileAccessor implements FileAccessor {
	public readonly uri: string;
	public readonly supportsIncremetalAccess = true;
	private readonly handle: FileHandleContainer;
	public readonly pageSize = filePageSize;
	public readonly isReadonly?: boolean | undefined;

	constructor(
		uri: vscode.Uri,
		isReadonly: boolean,
		private readonly fs: typeof import("fs"),
	) {
		this.uri = uri.toString();
		this.isReadonly = isReadonly;
		this.handle = new FileHandleContainer(
			uri.fsPath,
			isReadonly ? fs.constants.O_RDONLY : fs.constants.O_RDWR,
			fs,
		);
	}

	watch(onDidChange: () => void, onDidDelete: () => void): vscode.Disposable {
		return watchWorkspaceFile(this.uri, onDidChange, onDidDelete);
	}

	async getSize(): Promise<number | undefined> {
		return this.handle.borrow(async fd => (await fd.stat()).size);
	}

	async read(offset: number, target: Uint8Array): Promise<number> {
		return this.handle.borrow(async fd => {
			const { bytesRead } = await fd.read(target, 0, target.byteLength, offset);
			return bytesRead;
		});
	}

	writeBulk(ops: readonly FileWriteOp[]): Promise<void> {
		// Edits may overlap (e.g. the same byte replaced twice), and concurrent
		// positional writes on one handle have no ordering guarantee, so write in order.
		return this.handle.borrow<void>(async fd => {
			for (const { data, offset } of ops) {
				await fd.write(data, 0, data.byteLength, offset);
			}
			// Windows only finalizes the modification time once the written handle
			// closes, so close it now for the file to be in its saved state when the
			// save completes. The handle is reopened on the next access.
			await this.handle.close();
		});
	}

	async writeStream(
		stream: AsyncIterable<Uint8Array>,
		cancellation?: vscode.CancellationToken,
	): Promise<void> {
		// We write to a tmp file for two reasons:
		// - writes can mess up any reads that we do, so this simplifies lots of things
		// - sometimes the written file will be shorter than the original
		// - prevents any torn state if we crash/exit while writing
		// Renames are very fast and atomic on the same drive, so this should have
		// minimal impact on performance.
		const fsp = this.fs.promises;

		// Replace the file a symlink points to rather than the link itself.
		const targetPath = await fsp.realpath(this.handle.path).catch(() => this.handle.path);
		// Unique name + O_EXCL so we never truncate or move a user's own file.
		const tmpName = `${targetPath}.${Math.random().toString(36).slice(2, 10)}.tmp`;
		const original = await fsp.stat(targetPath).catch(() => undefined);
		// Only the owner can read the copy until it gets the original's mode, so
		// saving a private file never exposes its contents, even briefly.
		const tmp = await fsp.open(
			tmpName,
			this.fs.constants.O_WRONLY | this.fs.constants.O_CREAT | this.fs.constants.O_EXCL,
			original ? 0o600 : 0o666,
		);

		let renamed = false;
		try {
			try {
				let offset = 0;
				for await (const chunk of stream) {
					if (cancellation?.isCancellationRequested) {
						return;
					}

					await tmp.write(chunk, 0, chunk.byteLength, offset);
					offset += chunk.byteLength;
				}

				// Keep the original permissions, e.g. the executable bit.
				if (original) {
					await tmp.chmod(original.mode);
				}
			} finally {
				await tmp.close();
			}

			await this.handle.borrow(async () => {
				await this.handle.close();
				await retryRename.execute(() => fsp.rename(tmpName, targetPath));
			});
			renamed = true;
		} finally {
			if (!renamed) {
				await fsp.rm(tmpName, { force: true }).catch(() => undefined);
			}
		}
	}

	public dispose() {
		this.handle.dispose();
	}
}

class SimpleFileAccessor implements FileAccessor {
	protected contents?: Thenable<Uint8Array> | Uint8Array;
	private readonly fsPath: string;
	public readonly isReadonly: boolean;
	public readonly uri: string;
	public readonly pageSize = filePageSize;

	constructor(uri: vscode.Uri) {
		this.uri = uri.toString();
		this.fsPath = uri.fsPath;
		this.isReadonly = vscode.workspace.fs.isWritableFileSystem(uri.scheme) === false;
	}

	watch(onDidChange: () => void, onDidDelete: () => void): vscode.Disposable {
		return watchWorkspaceFile(this.uri, onDidChange, onDidDelete);
	}

	async getSize(): Promise<number> {
		return (await vscode.workspace.fs.stat(vscode.Uri.parse(this.uri))).size;
	}

	async read(offset: number, data: Uint8Array): Promise<number> {
		const contents = await this.getContents();
		const cpy = Math.max(0, Math.min(data.length, contents.length - offset));
		data.set(contents.subarray(offset, cpy + offset));
		return cpy;
	}

	async writeStream(
		stream: AsyncIterable<Uint8Array>,
		cancellation?: vscode.CancellationToken,
	): Promise<void> {
		let length = 0;
		const chunks: ArrayLike<number>[] = [];
		for await (const chunk of stream) {
			if (cancellation?.isCancellationRequested) {
				throw new vscode.CancellationError();
			}

			// Copy the chunk, since streams may reuse their buffer between yields (#585)
			chunks.push(chunk.slice());
			length += chunk.length;
		}

		const data = new Uint8Array(length);
		let offset = 0;
		for (const chunk of chunks) {
			data.set(chunk, offset);
			offset += chunk.length;
		}

		await vscode.workspace.fs.writeFile(vscode.Uri.parse(this.uri), data);
		this.contents = data;
	}

	async writeBulk(ops: readonly FileWriteOp[]): Promise<void> {
		const contents = await this.getContents();
		for (const { data, offset } of ops) {
			contents.set(data, offset);
		}
		return vscode.workspace.fs.writeFile(vscode.Uri.parse(this.uri), contents);
	}

	public invalidate(): void {
		this.contents = undefined;
	}

	dispose() {
		this.contents = undefined;
	}

	private getContents() {
		this.contents ??= vscode.workspace.fs.readFile(vscode.Uri.parse(this.uri));
		return this.contents;
	}
}

class UntitledFileAccessor extends SimpleFileAccessor {
	protected override contents: Uint8Array;

	constructor(uri: vscode.Uri, untitledContents: Uint8Array) {
		super(uri);
		this.contents = untitledContents;
	}

	public override getSize() {
		return Promise.resolve(this.contents.byteLength);
	}
}

/**
 * File accessor for VS Code debug memory. This is special-cased since we don't
 * yet have low level filesystem operations in the extension host API.
 *
 * !!! DO NOT COPY THIS CODE. This way of accessing debug memory is subject to
 * change in the future. Your extension will break if you copy this code. !!!
 */
class DebugFileAccessor implements FileAccessor {
	public readonly supportsIncremetalAccess = true;
	/** Debug memory has a fixed layout, it can only be overwritten. */
	public readonly supportsLengthChanges = false;
	public readonly uri: string;

	/**
	 * Page size is smaller than the native filesystem, since large pages are
	 * problematic for embedded debuggers.
	 * @see https://github.com/microsoft/debug-adapter-protocol/issues/322
	 */
	public readonly pageSize = 4 * 1024;

	constructor(
		uri: vscode.Uri,
		public readonly isReadonly: boolean,
	) {
		this.uri = uri.toString();
	}

	watch(onDidChange: () => void, onDidDelete: () => void): vscode.Disposable {
		return watchWorkspaceFile(this.uri, onDidChange, onDidDelete);
	}

	async getSize(): Promise<number | undefined> {
		return undefined;
	}

	async read(offset: number, data: Uint8Array): Promise<number> {
		const contents = await vscode.workspace.fs.readFile(
			this.referenceRange(offset, offset + data.length),
		);
		const cpy = Math.min(data.length, contents.length);
		data.set(contents.subarray(0, cpy));
		return cpy;
	}

	async writeStream(): Promise<void> {
		throw new Error("Not supported");
	}

	async writeBulk(ops: readonly FileWriteOp[]): Promise<void> {
		// Sequential for the same reason as NativeFileAccessor.writeBulk.
		for (const op of ops) {
			await vscode.workspace.fs.writeFile(
				this.referenceRange(op.offset, op.offset + op.data.length),
				op.data,
			);
		}
	}

	private referenceRange(from: number, to: number) {
		return vscode.Uri.parse(this.uri).with({ query: `?range=${from}:${to}` });
	}

	public invalidate(): void {
		// no-op
	}

	dispose() {
		// no-op
	}
}

/** Escapes glob syntax in a file name so that a glob pattern matches it literally. */
const escapeGlobFileName = (name: string) => name.replace(/[[\]{}*?]/g, "[$&]");

const watchWorkspaceFile = (
	uri: string,
	onDidChange: () => void,
	onDidDelete: () => void,
): vscode.Disposable => {
	// Use the decoded path rather than splitting the encoded URI string, which
	// would leave escapes like %20 and any query in the file name (#582)
	const resource = vscode.Uri.parse(uri);
	const slash = resource.path.lastIndexOf("/");
	const base = resource.with({
		path: resource.path.slice(0, slash) || "/",
		query: "",
		fragment: "",
	});
	const fileName = escapeGlobFileName(resource.path.slice(slash + 1));
	const pattern = new vscode.RelativePattern(base, fileName);

	const watcher = vscode.workspace.createFileSystemWatcher(pattern);
	const l1 = watcher.onDidChange(onDidChange);
	const l2 = watcher.onDidDelete(onDidDelete);
	return new vscode.Disposable(() => {
		l1.dispose();
		l2.dispose();
		watcher.dispose();
	});
};
