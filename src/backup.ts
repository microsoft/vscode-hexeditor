/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import * as base64 from "js-base64";
import * as vscode from "vscode";
import { HexDocumentEdit } from "../shared/hexDocumentModel";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Identifies the version of a file that edits were made to. */
export interface BackupFileStat {
	size: number;
	mtime: number;
}

export interface BackupContents {
	edits: HexDocumentEdit[];
	/** The file the edits apply to, if it was known when backing up. */
	file?: BackupFileStat;
}

const currentVersion = 2;

export class Backup {
	constructor(private readonly uri: vscode.Uri) {}

	/** Writes the edits, and the file they apply to, to the backup file. */
	public async write(edits: readonly HexDocumentEdit[], file?: BackupFileStat): Promise<void> {
		const serialized = JSON.stringify({ version: currentVersion, file, edits }, (_key, value) =>
			value instanceof Uint8Array ? { $u8: base64.fromUint8Array(value) } : value,
		);

		await vscode.workspace.fs.writeFile(this.uri, encoder.encode(serialized));
	}

	/**
	 * Reads the backup file. A missing backup has no edits, but a backup that
	 * can't be read or parsed is an error so that edits aren't silently lost.
	 */
	public async read(): Promise<BackupContents> {
		let data: Uint8Array;
		try {
			data = await vscode.workspace.fs.readFile(this.uri);
		} catch (e) {
			if (e instanceof vscode.FileSystemError && e.code === "FileNotFound") {
				return { edits: [] };
			}
			throw e;
		}

		const parsed = JSON.parse(decoder.decode(data), (_key, value) => {
			if (value && typeof value === "object" && "$u8" in value) {
				return base64.toUint8Array(value.$u8);
			} else {
				return value;
			}
		});

		// The first version of backups only contained the edits.
		if (Array.isArray(parsed)) {
			return { edits: parsed };
		}
		if (parsed?.version === currentVersion && Array.isArray(parsed.edits)) {
			return parsed.file ? { edits: parsed.edits, file: parsed.file } : { edits: parsed.edits };
		}
		throw new Error(vscode.l10n.t("Unknown backup format"));
	}
}
