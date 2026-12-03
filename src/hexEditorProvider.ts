// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { TelemetryReporter } from "@vscode/extension-telemetry";
import * as vscode from "vscode";
import {
	HexDocumentEdit,
	HexDocumentEditOp,
	HexDocumentEditReference,
} from "../shared/hexDocumentModel";
import { decodePasteByDefault } from "../shared/pasteEncoding";
import {
	ByteColors,
	CopyFormat,
	dataInspectorLookahead,
	Endianness,
	ExtensionHostMessageHandler,
	FromWebviewMessage,
	ICodeSettings,
	IEditorSettings,
	InspectorLocation,
	MessageHandler,
	MessageType,
	PasteMode,
	SetEditsReason,
	ToWebviewMessage,
} from "../shared/protocol";
import { deserializeEdits, serializeEdits } from "../shared/serialization";
import { ILocalizedStrings, placeholder1, placeholder2, placeholder3 } from "../shared/strings";
import { copyAsFormats, getCopiedBytes } from "./copyAs";
import { DataInspectorView } from "./dataInspectorView";
import { disposeAll } from "./dispose";
import { HexDocument } from "./hexDocument";
import { HexEditorRegistry } from "./hexEditorRegistry";
import { ISearchRequest, LiteralSearchRequest, RegexSearchRequest } from "./searchRequest";
import {
	flattenBuffers,
	getBaseName,
	getCorrectArrayBuffer,
	getFileName,
	randomString,
	toInlineScriptJson,
} from "./util";

const defaultEditorSettings: Readonly<IEditorSettings> = {
	columnWidth: 16,
	bytesPerGroup: 1,
	copyType: CopyFormat.HexOctets,
	showDecodedText: true,
	defaultEndianness: Endianness.Little,
	inspectorType: InspectorLocation.Aside,
	byteColors: ByteColors.None,
	renderControlCharacters: false,
	decodedTextEncoding: "ascii",
};

const editorSettingsKeys = Object.keys(defaultEditorSettings) as readonly (keyof IEditorSettings)[];

const isEditMessage = (message: FromWebviewMessage) =>
	message.type === MessageType.MakeEdits ||
	message.type === MessageType.DoPaste ||
	message.type === MessageType.RequestPaste ||
	message.type === MessageType.RequestDeletes;

const changesLength = (edit: HexDocumentEdit) =>
	edit.op !== HexDocumentEditOp.Replace || edit.value.length !== edit.previous.length;

const isByteCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

const isByteRange = (start: unknown, end: unknown) =>
	isByteCount(start) && isByteCount(end) && (start as number) <= (end as number);

/**
 * Checks the offsets and lengths in a message from the webview, so that a
 * misbehaving webview can't make the extension host read at negative offsets,
 * allocate huge buffers, or corrupt the edit timeline.
 */
const hasValidOffsets = (message: FromWebviewMessage, pageSize: number): boolean => {
	switch (message.type) {
		case MessageType.ReadRangeRequest:
			// Pages are rounded to whole rows, so they can be a bit larger than the page size.
			return (
				isByteCount(message.offset) && isByteCount(message.bytes) && message.bytes <= pageSize * 2
			);
		case MessageType.SetInspectByte:
			return (
				message.offset === undefined ||
				(message.end === undefined
					? isByteCount(message.offset)
					: isByteRange(message.offset, message.end))
			);
		case MessageType.DoPaste:
		case MessageType.RequestPaste:
			return isByteCount(message.offset);
		case MessageType.DoCopy:
			return message.selections.every(([from, to]) => isByteRange(from, to));
		case MessageType.DisplayedOffsetChanged:
			return isByteCount(message.offset);
		case MessageType.RequestDeletes:
			return message.deletes.every(d => isByteRange(d.start, d.end));
		case MessageType.MakeEdits:
			return message.edits.edits.every(e => isByteCount((e as { offset?: unknown }).offset));
		default:
			return true;
	}
};

const showLengthChangesUnsupported = () =>
	vscode.window.showWarningMessage(
		vscode.l10n.t("Bytes can't be inserted or deleted in this document."),
	);

const viewType = "hexEditor.hexedit";

/**
 * Logs an error from working with the document, unless the document closed,
 * which makes its pending reads fail.
 */
const reportError = (document: HexDocument, error: unknown) => {
	if (!document.isDisposed) {
		console.error(error);
	}
};

/** Finds the tabs of hex editors for the resource. */
export const findTabs = (uri: vscode.Uri) =>
	vscode.window.tabGroups.all
		.flatMap(group => group.tabs)
		.filter(
			tab =>
				tab.input instanceof vscode.TabInputCustom &&
				tab.input.viewType === viewType &&
				tab.input.uri.toString() === uri.toString(),
		);

export class HexEditorProvider implements vscode.CustomEditorProvider<HexDocument> {
	public static register(
		context: vscode.ExtensionContext,
		telemetryReporter: TelemetryReporter,
		dataInspectorView: DataInspectorView,
		registry: HexEditorRegistry,
	): vscode.Disposable {
		return vscode.window.registerCustomEditorProvider(
			viewType,
			new HexEditorProvider(context, telemetryReporter, dataInspectorView, registry),
			{
				supportsMultipleEditorsPerDocument: false,
			},
		);
	}

	constructor(
		private readonly _context: vscode.ExtensionContext,
		private readonly _telemetryReporter: TelemetryReporter,
		private readonly _dataInspectorView: DataInspectorView,
		private readonly _registry: HexEditorRegistry,
	) {}

	async openCustomDocument(
		uri: vscode.Uri,
		openContext: vscode.CustomDocumentOpenContext,
		_token: vscode.CancellationToken,
	): Promise<HexDocument> {
		const diff = this._registry.getDiff(uri);

		const { document, accessor, isBackupOutdated } = await HexDocument.create(
			uri,
			openContext,
			this._telemetryReporter,
			diff.builder,
		);
		if (isBackupOutdated) {
			this.warnOutdatedBackup(document);
		}
		const disposables: vscode.Disposable[] = [];
		disposables.push(diff);
		disposables.push(
			document.onDidRevert(async () => {
				let replaceFileSize: number | null;
				try {
					replaceFileSize = (await document.size()) ?? null;
				} catch (e) {
					reportError(document, e);
					return;
				}
				for (const messaging of this._registry.getMessaging(document)) {
					messaging.sendEvent({
						type: MessageType.SetEdits,
						edits: { edits: [], data: new Uint8Array() },
						replaceFileSize,
					});
					messaging.sendEvent({ type: MessageType.ReloadFromDisk });
				}
			}),

			document.onDidChangeEditMode(mode => {
				for (const messaging of this._registry.getMessaging(document)) {
					messaging.sendEvent({
						type: MessageType.SetEditMode,
						mode: mode,
					});
				}
			}),
		);

		const overwrite = vscode.l10n.t("Overwrite");
		const revert = vscode.l10n.t("Revert");
		let isPrompting = false;
		const onDidChange = async () => {
			if (!(await document.hasFileChanged())) {
				return; // the document saved the file, or already handled this change
			}

			if (document.isSynced) {
				document.revert();
				return;
			}

			// The prompt reflects the file's latest state, so don't stack more of them.
			if (isPrompting) {
				return;
			}
			isPrompting = true;
			try {
				const message = vscode.l10n.t(
					"'{0}' has changed on disk, but you have unsaved changes. Saving now will overwrite the file on disk with your changes.",
					getFileName(document.uri.path),
				);
				const selected = await vscode.window.showWarningMessage(message, overwrite, revert);
				if (selected === overwrite) {
					await this.runInEditor(document, "workbench.action.files.save");
				} else if (selected === revert) {
					await this.revertInEditor(document);
				}
			} finally {
				isPrompting = false;
			}
		};

		const onDidDelete = async () => {
			// Files are often replaced by deleting and recreating them, so give the
			// new file a moment to appear before treating this as a deletion.
			await new Promise(resolve => setTimeout(resolve, 100));
			try {
				await vscode.workspace.fs.stat(document.uri);
				return onDidChange();
			} catch {
				// the file is gone
			}

			// The file isn't held in memory, so it can't be shown once deleted. Close
			// the editor unless that would discard unsaved edits.
			if (!document.isSynced) {
				return;
			}

			for (const tab of findTabs(document.uri)) {
				vscode.window.tabGroups.close(tab, true);
			}
		};

		disposables.push(accessor.watch(onDidChange, onDidDelete));

		document.onDidDispose(() => disposeAll(disposables));

		return document;
	}

	async resolveCustomEditor(
		document: HexDocument,
		webviewPanel: vscode.WebviewPanel,
		_token: vscode.CancellationToken,
	): Promise<void> {
		const messageHandler: ExtensionHostMessageHandler = new MessageHandler(
			message =>
				this.onMessage(messageHandler, document, message).catch(e => {
					reportError(document, e);
					return undefined;
				}),
			message => webviewPanel.webview.postMessage(message),
		);

		// Add the webview to our internal set of active webviews
		const handle = this._registry.add(document, messageHandler, webviewPanel);
		webviewPanel.onDidDispose(() => handle.dispose());

		// Setup initial content for the webview
		webviewPanel.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this._context.extensionUri, "dist")],
		};
		webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);
		webviewPanel.webview.onDidReceiveMessage(e => messageHandler.handleMessage(e));
	}

	private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
		vscode.CustomDocumentEditEvent<HexDocument>
	>();
	public readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

	/**
	 * Edits restored from a backup are offsets into the file as it was when it
	 * was backed up, so they may not apply correctly to a file that changed since.
	 */
	private async warnOutdatedBackup(document: HexDocument): Promise<void> {
		const discard = vscode.l10n.t("Discard Changes");
		const selected = await vscode.window.showWarningMessage(
			vscode.l10n.t(
				"'{0}' has changed on disk since its unsaved changes were backed up, so the restored changes may not apply correctly.",
				getFileName(document.uri.path),
			),
			discard,
		);
		if (selected === discard) {
			await this.revertInEditor(document);
		}
	}

	/**
	 * Reverts the document through VS Code, so that it also resets the
	 * document's dirty state and undo stack. VS Code can only revert the active
	 * editor, so this shows the document's editor first.
	 */
	private revertInEditor(document: HexDocument): Promise<void> {
		return this.runInEditor(document, "workbench.action.files.revert");
	}

	/**
	 * Runs a command that acts on the active editor for the document's hex
	 * editor. Unlike `workspace.save(uri)`, which force-saves every editor of the
	 * file (such as a text editor next to the hex editor), this only affects the
	 * hex editor.
	 */
	private async runInEditor(
		document: HexDocument,
		command: "workbench.action.files.save" | "workbench.action.files.revert",
	): Promise<void> {
		const [tab] = findTabs(document.uri);
		if (!tab) {
			return;
		}
		await vscode.commands.executeCommand("vscode.openWith", document.uri, viewType, {
			viewColumn: tab.group.viewColumn,
			preserveFocus: false,
		});
		const [activeTab] = findTabs(document.uri).filter(t => t.isActive && t.group.isActive);
		if (activeTab) {
			await vscode.commands.executeCommand(command);
		}
	}

	public async saveCustomDocument(
		document: HexDocument,
		cancellation: vscode.CancellationToken,
	): Promise<void> {
		await document.save(cancellation);

		// Update all webviews that a save has just occured
		for (const messaging of this._registry.getMessaging(document)) {
			messaging.sendEvent({ type: MessageType.Saved, unsavedEditIndex: document.unsavedEditIndex });
		}
	}

	public saveCustomDocumentAs(
		document: HexDocument,
		destination: vscode.Uri,
		cancellation: vscode.CancellationToken,
	): Thenable<void> {
		// VS Code keeps the editor when saving as its own file, so it must hear about the save.
		if (destination.toString() === document.uri.toString()) {
			return this.saveCustomDocument(document, cancellation);
		}
		return document.saveAs(destination, cancellation);
	}

	public revertCustomDocument(
		document: HexDocument,
		cancellation: vscode.CancellationToken,
	): Thenable<void> {
		return document.revert(cancellation);
	}

	public backupCustomDocument(
		document: HexDocument,
		context: vscode.CustomDocumentBackupContext,
		_cancellation: vscode.CancellationToken,
	): Thenable<vscode.CustomDocumentBackup> {
		return document.backup(context.destination);
	}

	/**
	 * Get the static HTML used for in our editor's webviews.
	 */
	private getHtmlForWebview(webview: vscode.Webview): string {
		// Convert the styles and scripts for the webview into webview URIs
		const scriptUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this._context.extensionUri, "dist", "editor.js"),
		);
		const styleUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this._context.extensionUri, "dist", "editor.css"),
		);

		// Use a nonce to allow certain scripts to be run
		const nonce = randomString();
		const strings: ILocalizedStrings = {
			pasteAs: vscode.l10n.t("Paste as"),
			pasteMode: vscode.l10n.t("Paste mode"),
			replace: vscode.l10n.t("Replace"),
			insert: vscode.l10n.t("Insert"),
			bytes: vscode.l10n.t("bytes"),
			encodingError: vscode.l10n.t("Encoding Error"),
			decodedText: vscode.l10n.t("Decoded Text"),
			loadingUpper: vscode.l10n.t("LOADING"),
			loadingDotDotDot: vscode.l10n.t("Loading..."),
			littleEndian: vscode.l10n.t("Little Endian"),
			onlyHexChars: vscode.l10n.t("Only hexadecimal characters (0-9 and a-f) are allowed"),
			onlyHexCharsAndPlaceholders: vscode.l10n.t(
				"Only hexadecimal characters (0-9, a-f, and ?? placeholders) are allowed",
			),
			toggleReplace: vscode.l10n.t("Toggle Replace"),
			findBytes: vscode.l10n.t("Find Bytes (hex)"),
			findText: vscode.l10n.t("Find Text"),
			regexSearch: vscode.l10n.t("Regular Expression Search"),
			searchInBinaryMode: vscode.l10n.t("Search in Binary Mode"),
			caseSensitive: vscode.l10n.t("Case Sensitive"),
			cancelSearch: vscode.l10n.t("Cancel Search"),
			previousMatch: vscode.l10n.t("Previous Match"),
			nextMatch: vscode.l10n.t("Next Match"),
			historyHint: vscode.l10n.t("{0} (⇅ for history)", placeholder1),
			closeWidget: vscode.l10n.t("Close Widget (Esc)"),
			replaceAllMatches: vscode.l10n.t("Replace All Matches"),
			replaceSelectedMatch: vscode.l10n.t("Replace Selected Match"),
			resultOverflow: vscode.l10n.t("More than {0} results, click to find all", placeholder1),
			resultCount: vscode.l10n.t("{0} results", placeholder1),
			foundNResults: vscode.l10n.t("Found {0}...", placeholder1),
			noResults: vscode.l10n.t("No results"),
			openLargeFileWarning: vscode.l10n.t("Opening this large file may cause instability."),
			openAnyways: vscode.l10n.t("Open Anyways"),
			readonlyWarning: vscode.l10n.t("Cannot edit in read-only editor."),
			openSettings: vscode.l10n.t("Open Settings"),
			showDecodedText: vscode.l10n.t("Show Decoded Text"),
			bytesPerRow: vscode.l10n.t("Bytes per row"),
			byteColors: vscode.l10n.t("Byte colors"),
			byteColorsNone: vscode.l10n.t("None"),
			byteColorsDimZeros: vscode.l10n.t("Dim zeros"),
			byteColorsCategories: vscode.l10n.t("Categories"),
			byteColorsRainbow: vscode.l10n.t("Rainbow"),
			renderControlCharacters: vscode.l10n.t("Render control characters"),
			decodedTextEncoding: vscode.l10n.t("Decoded text encoding"),
			bytesPerGroup: vscode.l10n.t("Bytes per group"),
			close: vscode.l10n.t("Close"),
			dataInspector: vscode.l10n.t("Data Inspector"),
			endOfFile: vscode.l10n.t("End of File"),
			bytesSelected: vscode.l10n.t("{0} bytes selected", placeholder1),
			hexEditor: vscode.l10n.t("Hex Editor"),
			insertMode: vscode.l10n.t("Insert mode"),
			replaceMode: vscode.l10n.t("Replace mode"),
			readonlyMode: vscode.l10n.t("Read-only"),
			byteCellLabel: vscode.l10n.t("{0}, offset {1}", placeholder1, placeholder2),
			appendCellLabel: vscode.l10n.t("End of file, offset {0}", placeholder1),
			paddingCellLabel: vscode.l10n.t("Padding"),
			insertedCellLabel: vscode.l10n.t("{0}, inserted", placeholder1),
			removedCellLabel: vscode.l10n.t("{0}, removed", placeholder1),
			spaceCharacter: vscode.l10n.t("space"),
			nonPrintableCharacter: vscode.l10n.t("non-printable"),
			oneByte: vscode.l10n.t("1 byte"),
			byteCount: vscode.l10n.t("{0} bytes", placeholder1),
			announceFirstDigit: vscode.l10n.t("{0}, type the second digit", placeholder1),
			announceInserted: vscode.l10n.t("Inserted {0}", placeholder1),
			announceReplaced: vscode.l10n.t("Replaced {0} with {1}", placeholder1, placeholder2),
			announceDeleted: vscode.l10n.t("Deleted {0}", placeholder1),
			announceCut: vscode.l10n.t("Cut {0}", placeholder1),
			announcePasted: vscode.l10n.t("Pasted {0} at offset {1}", placeholder1, placeholder2),
			announceUndo: vscode.l10n.t("Undo at offset {0}", placeholder1),
			announceRedo: vscode.l10n.t("Redo at offset {0}", placeholder1),
			announceSelected: vscode.l10n.t("{0} selected", placeholder1),
			announceMatch: vscode.l10n.t(
				"{0} of {1}, offset {2}",
				placeholder1,
				placeholder2,
				placeholder3,
			),
			matchPosition: vscode.l10n.t("{0} of {1}", placeholder1, placeholder2),
			findReplace: vscode.l10n.t("Find / Replace"),
			settings: vscode.l10n.t("Settings"),
		};

		return /* html */ `
			<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">

				<!--
				Use a content security policy to only allow loading images from https or from our extension directory,
				and only allow scripts that have a specific nonce.
				-->
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} blob:; font-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">

				<meta name="viewport" content="width=device-width, initial-scale=1.0">

				<link href="${styleUri}" rel="stylesheet" />
				<script nonce="${nonce}">globalThis.LOC_STRINGS=${toInlineScriptJson(strings)}</script>
				<script nonce="${nonce}" src="${scriptUri}" defer></script>

				<title>Hex Editor</title>
			</head>
			<body>
			</body>
			</html>`;
	}

	private readCodeSettings(): ICodeSettings {
		const editorConfig = vscode.workspace.getConfiguration("editor");
		return {
			scrollBeyondLastLine: editorConfig.get("scrollBeyondLastLine", true),
			accessibilitySupport: editorConfig.get<ICodeSettings["accessibilitySupport"]>(
				"accessibilitySupport",
				"auto",
			),
		};
	}

	private readEditorSettings(): IEditorSettings {
		const config = vscode.workspace.getConfiguration("hexeditor");
		const settings: IEditorSettings = { ...defaultEditorSettings };
		for (const key of editorSettingsKeys) {
			if (config.has(key)) {
				(settings as any)[key] = config.get(key);
			}
		}
		return settings;
	}

	private writeEditorSettings(settings: IEditorSettings): Promise<unknown> {
		const config = vscode.workspace.getConfiguration("hexeditor");
		const updates: Thenable<void>[] = [];
		for (const key of editorSettingsKeys) {
			// Only write what changed, so unrelated defaults don't get pinned in settings.json.
			if (config.get(key) === settings[key]) {
				continue;
			}

			const existing = config.inspect(key);
			const target = !existing
				? vscode.ConfigurationTarget.Global
				: existing.workspaceFolderValue !== undefined
					? vscode.ConfigurationTarget.WorkspaceFolder
					: existing.workspaceValue !== undefined
						? vscode.ConfigurationTarget.Workspace
						: vscode.ConfigurationTarget.Global;
			updates.push(config.update(key, settings[key], target));
		}
		return Promise.all(updates);
	}

	private async onMessage(
		messaging: ExtensionHostMessageHandler,
		document: HexDocument,
		message: FromWebviewMessage,
	): Promise<undefined | ToWebviewMessage> {
		if (document.isReadonly && isEditMessage(message)) {
			return;
		}
		if (!hasValidOffsets(message, document.pageSize)) {
			console.warn("Ignoring a webview message with invalid offsets", message.type);
			return;
		}

		switch (message.type) {
			// If it's a packet request
			case MessageType.ReadyRequest:
				return {
					type: MessageType.ReadyResponse,
					initialOffset: document.baseAddress,
					editorSettings: this.readEditorSettings(),
					codeSettings: this.readCodeSettings(),
					edits: serializeEdits(document.edits),
					unsavedEditIndex: document.unsavedEditIndex,
					fileSize: await document.size(),
					pageSize: document.pageSize,
					isLargeFile: document.isLargeFile,
					isReadonly: document.isReadonly,
					editMode: document.editMode,
					decorators: await document.readDecorators(),
					isDiff: !!document.diffSide,
				};
			case MessageType.SetSelectedCount:
				document.selectionState = message;
				break;
			case MessageType.SetHoveredByte:
				document.hoverState = message.hovered;
				break;
			case MessageType.ReadRangeRequest:
				const data = await document.readBuffer(message.offset, message.bytes);
				return { type: MessageType.ReadRangeResponse, data: getCorrectArrayBuffer(data) };
			case MessageType.MakeEdits: {
				const edits = deserializeEdits(message.edits);
				if (!document.supportsLengthChanges && edits.some(changesLength)) {
					showLengthChangesUnsupported();
					// The webview applies its edits before sending them, so undo them there.
					messaging.sendEvent({
						type: MessageType.SetEdits,
						edits: serializeEdits(document.edits),
					});
					return;
				}
				this.publishEdit(messaging, document, document.makeEdits(edits));
				return;
			}
			case MessageType.DoPaste:
				if (message.mode === PasteMode.Insert && !document.supportsLengthChanges) {
					showLengthChangesUnsupported();
					return;
				}
				await this.paste(messaging, document, message.offset, message.data, message.mode);
				return;
			case MessageType.RequestPaste: {
				// Pasting back what a hex editor just copied doesn't ask how to decode
				// it (#335). Text can't prove where it came from, though: the same text
				// copied from another app may be meant as other bytes. So only skip
				// asking if the text decodes by default to the bytes that were copied,
				// which pastes the same bytes wherever the text came from.
				const copied = getCopiedBytes(message.text);
				const data =
					copied && decodePasteByDefault(message.text, message.intoDecodedText, message.copyType);
				if (!data || copied.length !== data.length || !copied.every((b, i) => b === data[i])) {
					return { type: MessageType.PasteResult, pasted: false };
				}
				// Bytes can't be inserted into fixed-size documents such as debug memory.
				const mode = document.supportsLengthChanges ? message.mode : PasteMode.Replace;
				await this.paste(messaging, document, message.offset, data, mode);
				return { type: MessageType.PasteResult, pasted: true };
			}
			case MessageType.DoCopy: {
				// Keep the clipboard if no bytes are selected, such as only padding in the diff view.
				if (!message.selections.some(([from, to]) => to > from)) {
					return;
				}

				// The selection is in offsets of the edited document, so copy what the editor shows.
				const selections = message.selections.sort((a, b) => a[0] - b[0]);
				const parts = await Promise.all(
					selections.map(s => document.readBufferWithEdits(s[0], s[1] - s[0])),
				);
				const flatParts = flattenBuffers(parts);
				const ranges = parts.map((p, i) => ({ offset: selections[i][0], length: p.length }));

				const filenameWoutExt = getBaseName(document.uri.path);

				await copyAsFormats[message.format](flatParts, filenameWoutExt, ranges);

				return;
			}
			case MessageType.RequestDeletes: {
				if (!document.supportsLengthChanges) {
					showLengthChangesUnsupported();
					return;
				}
				// Edits apply one after another, so delete the last range first to
				// keep the offsets of the earlier ranges valid.
				const deletes = [...message.deletes].sort((a, b) => b.start - a.start);
				const bytes = await Promise.all(
					deletes.map(d => document.readBufferWithEdits(d.start, d.end - d.start)),
				);
				if (message.copyFormat !== undefined) {
					const inOrder = bytes
						.map((data, i) => ({ data, start: deletes[i].start }))
						.sort((a, b) => a.start - b.start);
					try {
						await copyAsFormats[message.copyFormat](
							flattenBuffers(inOrder.map(d => d.data)),
							getBaseName(document.uri.path),
							inOrder.map(d => ({ offset: d.start, length: d.data.length })),
						);
					} catch (e) {
						// Keep the bytes if they couldn't be copied, so a failed cut doesn't lose them.
						vscode.window.showErrorMessage(
							vscode.l10n.t(
								"Could not cut the selection because copying it to the clipboard failed: {0}",
								e instanceof Error ? e.message : String(e),
							),
						);
						return;
					}
				}
				const edits = bytes.map(
					(e, i): HexDocumentEdit => ({
						op: HexDocumentEditOp.Delete,
						previous: e,
						offset: deletes[i].start,
					}),
				);
				messaging.sendEvent({
					type: MessageType.SetEdits,
					edits: serializeEdits(edits),
					appendOnly: true,
				});
				this.publishEdit(messaging, document, document.makeEdits(edits));
				return { type: MessageType.DeleteAccepted };
			}
			case MessageType.CancelSearch:
				document.searchProvider.cancel();
				return;
			case MessageType.SearchRequest:
				let request: ISearchRequest;
				if ("re" in message.query) {
					request = new RegexSearchRequest(
						document,
						message.query,
						message.caseSensitive,
						message.cap,
					);
				} else {
					request = new LiteralSearchRequest(
						document,
						message.query,
						message.caseSensitive,
						message.cap,
					);
				}
				document.searchProvider.start(messaging, request);
				return;
			case MessageType.SetInspectByte:
				if (message.offset === undefined) {
					this._dataInspectorView.handleEditorMessage({ method: "clear" });
					break;
				}
				// A selection is decoded from its bytes only, so types wider than it aren't shown.
				const selected = message.end === undefined ? undefined : message.end - message.offset;
				this._dataInspectorView.handleEditorMessage({
					method: "update",
					data: getCorrectArrayBuffer(
						await document.readBufferWithEdits(
							message.offset,
							Math.min(selected ?? dataInspectorLookahead, dataInspectorLookahead),
						),
					),
					selected,
				});
				break;
			case MessageType.UpdateEditorSettings:
				this.writeEditorSettings(message.editorSettings);
				break;
			case MessageType.EditorFocused:
				this._registry.didFocus(messaging);
				break;
			case MessageType.DisplayedOffsetChanged:
				// Scroll the other side of the diff view along.
				for (const sibling of this._registry.getDiffSiblings(document)) {
					for (const siblingMessaging of this._registry.getMessaging(sibling)) {
						siblingMessaging.sendEvent({
							type: MessageType.SetDisplayedOffset,
							offset: message.offset,
						});
					}
				}
				break;
		}
	}

	private async paste(
		messaging: ExtensionHostMessageHandler,
		document: HexDocument,
		offset: number,
		data: Uint8Array,
		mode: PasteMode,
	) {
		this.publishEdit(
			messaging,
			document,
			mode === PasteMode.Insert
				? document.insert(offset, data)
				: await document.replace(offset, data),
		);
		messaging.sendEvent({
			type: MessageType.SetEdits,
			edits: serializeEdits(document.edits),
			reason: SetEditsReason.Paste,
		});
	}

	private publishEdit(
		messaging: ExtensionHostMessageHandler,
		document: HexDocument,
		ref: HexDocumentEditReference,
	) {
		this._onDidChangeCustomDocument.fire({
			document,
			undo: () =>
				messaging.sendEvent({
					type: MessageType.SetEdits,
					edits: serializeEdits(ref.undo()),
					reason: SetEditsReason.Undo,
				}),
			redo: () =>
				messaging.sendEvent({
					type: MessageType.SetEdits,
					edits: serializeEdits(ref.redo()),
					reason: SetEditsReason.Redo,
				}),
		});
	}
}
