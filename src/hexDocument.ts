// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { TelemetryReporter } from "@vscode/extension-telemetry";
import * as vscode from "vscode";
import { HexDecorator } from "../shared/decorators";
import { FileAccessor } from "../shared/fileAccessor";
import { HexDiffModel, HexDiffModelBuilder } from "../shared/hexDiffModel";
import {
	HexDocumentEdit,
	HexDocumentEditOp,
	HexDocumentEditReference,
	HexDocumentModel,
} from "../shared/hexDocumentModel";
import { parseQuery } from "../shared/util/uri";
import { Backup, BackupContents, BackupFileStat } from "./backup";
import { Disposable } from "./dispose";
import { accessFile } from "./fileSystemAdaptor";
import { SearchProvider } from "./searchProvider";
import { getFileName } from "./util";

/** Gets the size and modification time of the file, if it exists. */
const statFile = async (uri: vscode.Uri): Promise<BackupFileStat | undefined> => {
	try {
		const { size, mtime } = await vscode.workspace.fs.stat(uri);
		return { size, mtime };
	} catch {
		return undefined;
	}
};

export interface ISelectionState {
	/** Number of selected bytes */
	selected: number;
	/** Focused byte, if any */
	focused?: number;
}

export class HexDocument extends Disposable implements vscode.CustomDocument {
	static async create(
		uri: vscode.Uri,
		{ backupId, untitledDocumentData }: vscode.CustomDocumentOpenContext,
		telemetryReporter: TelemetryReporter,
		diffModelBuilder: HexDiffModelBuilder | undefined,
	): Promise<{
		document: HexDocument;
		accessor: FileAccessor;
		/** Whether restored edits were backed up for a different version of the file. */
		isBackupOutdated: boolean;
	}> {
		const accessor = await accessFile(uri, untitledDocumentData);
		const backup = backupId ? await HexDocument.readBackup(uri, backupId) : undefined;
		const model = new HexDocumentModel({
			accessor,
			isFiniteSize: true,
			supportsLengthChanges: accessor.supportsLengthChanges !== false,
			edits: backup && { unsaved: backup.edits, saved: [] },
		});

		const queries = parseQuery(uri.query);
		const baseAddress: number = queries.baseAddress
			? HexDocument.parseHexOrDecInt(queries.baseAddress)
			: 0;

		const fileSize = await accessor.getSize();
		/* __GDPR__
			"fileOpen" : {
				"fileSize" : { "classification": "SystemMetaData", "purpose": "FeatureInsight", "isMeasurement": true }
			}
		*/
		telemetryReporter.sendTelemetryEvent("fileOpen", {}, { fileSize: fileSize ?? 0 });

		const maxFileSize =
			(vscode.workspace.getConfiguration().get("hexeditor.maxFileSize") as number) * 1000000;
		const isLargeFile =
			!backupId && !accessor.supportsIncremetalAccess && (fileSize ?? 0) > maxFileSize;

		const diffModel =
			queries.side && diffModelBuilder
				? await diffModelBuilder.setModel(queries.side, model).build()
				: undefined;

		const document = new HexDocument(model, isLargeFile, baseAddress, diffModel);
		document._editMode = HexDocument.getDefaultEditMode();
		document.knownFileStat = await statFile(uri);

		let isBackupOutdated = false;
		if (backup?.file && backup.edits.length) {
			const current = document.knownFileStat;
			isBackupOutdated = current?.size !== backup.file.size || current?.mtime !== backup.file.mtime;
		}

		return { document, accessor, isBackupOutdated };
	}

	/**
	 * Reads the backup of unsaved edits. If it can't be read, the user is told
	 * and the file opens without them, rather than not opening at all.
	 */
	private static async readBackup(
		uri: vscode.Uri,
		backupId: string,
	): Promise<BackupContents | undefined> {
		try {
			return await new Backup(vscode.Uri.parse(backupId)).read();
		} catch (e) {
			vscode.window.showErrorMessage(
				vscode.l10n.t(
					"Could not restore the unsaved changes to '{0}': {1}",
					getFileName(uri.path),
					e instanceof Error ? e.message : String(e),
				),
			);
			return undefined;
		}
	}

	/** Reads the edit mode new documents should start in from the user's settings. */
	private static getDefaultEditMode(): HexDocumentEditOp.Insert | HexDocumentEditOp.Replace {
		const mode = vscode.workspace.getConfiguration("hexeditor").get<string>("defaultEditMode");
		return mode === "replace" ? HexDocumentEditOp.Replace : HexDocumentEditOp.Insert;
	}

	/** Number of saves that are writing to the file. */
	private savesInProgress = 0;
	/**
	 * Size and modification time of the file when the document opened or last
	 * saved it, or last noticed it changed. Change events can arrive late, such
	 * as for writes made before the document opened, or more than once, so
	 * they're checked against this.
	 */
	private knownFileStat?: BackupFileStat;

	private _selectionState: ISelectionState = { selected: 0 };

	private _editMode: HexDocumentEditOp.Insert | HexDocumentEditOp.Replace =
		HexDocumentEditOp.Insert;
	private _hoverState: number | undefined = undefined;
	/** Search provider for the document. */
	public readonly searchProvider = new SearchProvider();

	constructor(
		private readonly model: HexDocumentModel,
		public readonly isLargeFile: boolean,
		public readonly baseAddress: number,
		private diffModel?: HexDiffModel,
	) {
		super();
	}

	/**
	 * Gets the preferred page size of the document.
	 */
	public get pageSize() {
		return this.model.pageSize;
	}

	/**
	 * Gets whether the model is read-only. Sides of the diff view are, since
	 * their differences are only computed when they open.
	 */
	public get isReadonly(): boolean {
		return this.model.isReadonly || !!this.diffModel;
	}

	/**
	 * Gets whether bytes can be inserted or deleted. If not, the document is
	 * always in replace mode.
	 */
	public get supportsLengthChanges(): boolean {
		return this.model.supportsLengthChanges;
	}

	/** @inheritdoc */
	public get uri(): vscode.Uri {
		return vscode.Uri.parse(this.model.uri);
	}

	/**
	 * For a side of the diff view, which side it is, and the token it shares
	 * with the other side.
	 */
	public get diffSide(): { side: "original" | "modified"; token: string } | undefined {
		if (!this.diffModel) {
			return undefined;
		}
		const { side, token } = parseQuery(this.uri.query);
		return side && token !== undefined ? { side, token } : undefined;
	}

	/**
	 * Reads decorators from models, returning an array of all
	 * decorators.
	 */
	public async readDecorators(): Promise<HexDecorator[]> {
		if (this.diffModel) {
			try {
				return await this.diffModel.computeDecorators(this.uri);
			} catch (e: unknown) {
				vscode.window.showErrorMessage(
					e instanceof Error ? e.message : vscode.l10n.t("Unknown Error in HexEditor Diff"),
				);
			}
		}
		return [];
	}

	/**
	 * Reads data including unsaved edits from the model, returning an iterable
	 * of Uint8Array chunks.
	 */
	public readWithUnsavedEdits(
		offset: number,
		chunkSize?: number,
	): AsyncIterableIterator<Uint8Array> {
		return this.model.readWithUnsavedEdits(offset, chunkSize);
	}

	/**
	 * Reads the amount of data from the model, including edits, into a
	 * buffer of the requested length.
	 */
	public async readBufferWithEdits(
		offset: number,
		length: number,
	): Promise<Uint8Array<ArrayBuffer>> {
		const target = new Uint8Array(length);
		let soFar = 0;
		// Don't read more than requested: large reads are expensive for some sources, like debug memory (#559)
		const chunkSize = Math.max(1, Math.min(length, this.pageSize));
		for await (const chunk of this.model.readWithUnsavedEdits(offset, chunkSize)) {
			const read = Math.min(chunk.length, target.length - soFar);
			target.set(chunk.subarray(0, read), soFar);
			soFar += read;
			if (soFar === length) {
				return target;
			}
		}

		return target.slice(0, soFar);
	}

	/**
	 * Reads into the buffer from the original file, without edits.
	 */
	public async readBuffer(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
		const target = new Uint8Array(length);
		const read = await this.model.readInto(offset, target);
		return read === length ? target : target.slice(0, read);
	}

	private readonly _onDidDispose = this._register(new vscode.EventEmitter<void>());
	/*
		Fires when the document is disposed of
	*/
	public readonly onDidDispose = this._onDidDispose.event;

	dispose(): void {
		// Notify subsribers to the custom document we are disposing of it
		this._onDidDispose.fire();
		this.searchProvider.cancel();
		this.model.dispose();
		// Disposes of all the events attached to the custom document
		super.dispose();
	}

	private readonly _onDidChangeSelectionState = this._register(
		new vscode.EventEmitter<ISelectionState>(),
	);

	/**
	 * Fired when the document selection or focus changes.
	 */
	public readonly onDidChangeSelectionState = this._onDidChangeSelectionState.event;

	public get selectionState() {
		return this._selectionState;
	}

	public set selectionState(state: ISelectionState) {
		this._selectionState = state;
		this._onDidChangeSelectionState.fire(state);
	}

	private readonly _onDidChangeEditMode = this._register(
		new vscode.EventEmitter<HexDocumentEditOp.Insert | HexDocumentEditOp.Replace>(),
	);

	/**
	 * Fired when the edit mode changes
	 */
	public readonly onDidChangeEditMode = this._onDidChangeEditMode.event;

	public get editMode() {
		return this.supportsLengthChanges ? this._editMode : HexDocumentEditOp.Replace;
	}

	public set editMode(mode: HexDocumentEditOp.Insert | HexDocumentEditOp.Replace) {
		if (!this.supportsLengthChanges) {
			return;
		}
		this._editMode = mode;
		this._onDidChangeEditMode.fire(mode);
	}

	private readonly _onDidChangeHoverState = this._register(
		new vscode.EventEmitter<number | undefined>(),
	);

	public readonly onDidChangeHoverState = this._onDidChangeHoverState.event;

	public get hoverState() {
		return this._hoverState;
	}

	public set hoverState(byte: number | undefined) {
		this._hoverState = byte;
		this._onDidChangeHoverState.fire(byte);
	}

	private readonly _onDidRevert = this._register(new vscode.EventEmitter<void>());

	/**
	 * Fired to notify webviews that the document has changed and the file
	 * should be reloaded.
	 */
	public readonly onDidRevert = this._onDidRevert.event;

	/**
	 * @see HexDocumentModel.isSynced
	 */
	public get isSynced(): boolean {
		return this.model.isSynced;
	}
	/**
	 * Edits made in the document.
	 */
	public get edits(): readonly HexDocumentEdit[] {
		return this.model.edits;
	}

	/**
	 * Gets the opId of the last saved edit.
	 */
	public get unsavedEditIndex(): number {
		return this.model.unsavedEditIndex;
	}

	/**
	 * @see HexDocumentModel.makeEdits
	 */
	public makeEdits(edits: readonly HexDocumentEdit[]): HexDocumentEditReference {
		return this.model.makeEdits(edits);
	}

	/**
	 * Inserts data into the document.
	 */
	public insert(offset: number, data: Uint8Array): HexDocumentEditReference {
		return this.model.makeEdits([{ op: HexDocumentEditOp.Insert, offset, value: data }]);
	}

	/**
	 * Replaces data into the document. If the data is larger than the document,
	 * then this results in the necessary additional insertion operation, unless
	 * the document doesn't support length changes.
	 */
	public async replace(offset: number, data: Uint8Array): Promise<HexDocumentEditReference> {
		const previous = await this.readBufferWithEdits(offset, data.length);
		if (!this.supportsLengthChanges) {
			data = data.subarray(0, previous.length);
		}
		if (previous.length === data.length) {
			return this.makeEdits([{ op: HexDocumentEditOp.Replace, offset, value: data, previous }]);
		} else {
			return this.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: offset,
					value: data.subarray(0, previous.length),
					previous,
				},
				{
					op: HexDocumentEditOp.Insert,
					offset: offset + previous.length,
					value: data.subarray(previous.length),
				},
			]);
		}
	}

	/**
	 * See {@link HexDocumentModel.size}
	 */
	public size(): Promise<number | undefined> {
		return this.model.size();
	}

	/**
	 * Called by VS Code when the user saves the document.
	 */
	public async save(_cancellation?: vscode.CancellationToken): Promise<void> {
		const writesFile = !this.model.isSynced;
		this.savesInProgress++;
		try {
			await this.model.save();
			if (writesFile) {
				this.knownFileStat = await statFile(this.uri);
			}
		} finally {
			this.savesInProgress--;
		}
	}

	/**
	 * Checks whether the file changed since the document opened or saved it,
	 * or since this last found a change, so each change is only found once.
	 * Changes made by saving the document aren't changes.
	 */
	public async hasFileChanged(): Promise<boolean> {
		const known = this.knownFileStat;
		const current = await statFile(this.uri);
		// If the document saved or found a change meanwhile, `current` may be outdated.
		if (this.savesInProgress > 0 || this.knownFileStat !== known) {
			return false;
		}
		if (current && known && current.size === known.size && current.mtime === known.mtime) {
			return false;
		}
		this.knownFileStat = current;
		return true;
	}

	/**
	 * Called by VS Code when the user saves the document to a new location.
	 * VS Code then opens the target in a new editor, so this document keeps
	 * representing its own file.
	 */
	public async saveAs(
		targetResource: vscode.Uri,
		cancellation?: vscode.CancellationToken,
	): Promise<void> {
		if (cancellation && cancellation.isCancellationRequested) {
			return;
		}
		if (!this.model.isFiniteSize) {
			// todo: we could prompt for the number of bytes to save?
			throw new Error("Cannot save a document without a finite size");
		}
		if (targetResource.toString() === this.uri.toString()) {
			return this.save(cancellation);
		}

		const target = await accessFile(targetResource);
		try {
			await target.writeStream(this.model.readWithUnsavedEdits(), cancellation);
		} finally {
			target.dispose();
		}
	}

	/**
	 * Called by VS Code when the user calls `revert` on a document.
	 */
	async revert(_token?: vscode.CancellationToken): Promise<void> {
		this.model.revert();
		this._onDidRevert.fire();
	}

	/**
	 * Called by VS Code to backup the edited document.
	 *
	 * These backups are used to implement hot exit.
	 */
	async backup(destination: vscode.Uri): Promise<vscode.CustomDocumentBackup> {
		const backup = new Backup(destination);
		// Remember the file the edits apply to, so a restore can tell if it changed since.
		await backup.write(this.model.unsavedEdits, await statFile(this.uri));

		return {
			id: destination.toString(),
			delete: async (): Promise<void> => {
				try {
					await vscode.workspace.fs.delete(destination);
				} catch {
					// noop
				}
			},
		};
	}

	/**
	 * Utility function to parse a number. Only hex and decimal supported.
	 * Returns 0 for anything else.
	 */
	private static parseHexOrDecInt(str: string): number {
		str = str.toLowerCase();
		const value = str.startsWith("0x") ? parseInt(str.substring(2), 16) : parseInt(str, 10);
		return Number.isSafeInteger(value) && value >= 0 ? value : 0;
	}
}
