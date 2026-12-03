/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { TelemetryReporter } from "@vscode/extension-telemetry";
import { expect } from "chai";
import { promises as fs } from "fs";
import * as vscode from "vscode";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import {
	FromWebviewMessage,
	MessageType,
	PasteMode,
	ReadRangeResponseMessage,
	ReadyResponseMessage,
	SearchProgressMessage,
	SetEditsMessage,
	SetEditsReason,
	ToWebviewMessage,
} from "../../shared/protocol";
import { deserializeEdits, serializeEdits } from "../../shared/serialization";
import { HexDocument } from "../hexDocument";
import type { HexEditorRegistry } from "../hexEditorRegistry";
import { getTempFile } from "./util";

/** Polls until the function returns a value other than undefined or false. */
const waitFor = async <T>(
	fn: () => T | undefined | false | Promise<T | undefined | false>,
	what: string,
	timeout = 5_000,
): Promise<T> => {
	const deadline = Date.now() + timeout;
	while (true) {
		const value = await fn();
		if (value !== undefined && value !== false) {
			return value;
		}
		if (Date.now() > deadline) {
			throw new Error(`Timed out waiting for ${what}`);
		}
		await new Promise(r => setTimeout(r, 20));
	}
};

const original = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * Runs VS Code's undo or redo. These go to whatever has focus (such as the
 * chat input) before the active custom editor, so focus the editor first.
 */
const undoRedo = async (command: "undo" | "redo") => {
	await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
	await vscode.commands.executeCommand(command);
};

/**
 * Tests that open files in the hex editor contributed by the extension, and
 * talk to it like its webview does.
 */
describe("hex editor (integration)", function () {
	this.timeout(30_000);

	let registry: HexEditorRegistry;

	before(async () => {
		const extension = vscode.extensions.getExtension("ms-vscode.hexeditor")!;
		registry = (await extension.activate()).registry;
	});

	afterEach(async () => {
		for (let i = 0; i < 10 && vscode.window.tabGroups.all.some(g => g.tabs.length); i++) {
			await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
		}
	});

	const open = async (contents = original) => {
		const uri = await getTempFile(new Uint8Array(contents));
		await vscode.commands.executeCommand("vscode.openWith", uri, "hexEditor.hexedit");
		const document: HexDocument = await waitFor(
			() => registry.activeDocument?.uri.toString() === uri.toString() && registry.activeDocument,
			"the hex editor to open",
		);
		const [messaging] = registry.getMessaging(document);

		const sent: ToWebviewMessage[] = [];
		const sendEvent = messaging.sendEvent.bind(messaging);
		messaging.sendEvent = (msg, transfer) => {
			sent.push(msg);
			sendEvent(msg, transfer);
		};

		return {
			uri,
			document,
			/** Messages sent to the webview */
			sent,
			/** Sends a message to the extension as if it came from the webview */
			send: (msg: FromWebviewMessage) => messaging.messageHandler(msg),
			edit: (edits: HexDocumentEdit[]) =>
				messaging.messageHandler({ type: MessageType.MakeEdits, edits: serializeEdits(edits) }),
			contents: async () => Array.from(await document.readBufferWithEdits(0, 1024)),
			onDisk: async () => Array.from(await fs.readFile(uri.fsPath)),
			isDirty: () => !!vscode.window.tabGroups.activeTabGroup.activeTab?.isDirty,
		};
	};

	const waitForContents = (editor: Awaited<ReturnType<typeof open>>, expected: number[]) =>
		waitFor(
			async () => JSON.stringify(await editor.contents()) === JSON.stringify(expected),
			`contents to be ${JSON.stringify(expected)}`,
		);

	it("opens files and serves their data to the webview", async () => {
		const editor = await open();
		const ready = (await editor.send({ type: MessageType.ReadyRequest })) as ReadyResponseMessage;
		expect(ready.fileSize).to.equal(10);
		expect(ready.isReadonly).to.equal(false);
		expect(ready.isLargeFile).to.equal(false);
		expect(ready.unsavedEditIndex).to.equal(0);
		expect(deserializeEdits(ready.edits)).to.deep.equal([]);

		const range = (await editor.send({
			type: MessageType.ReadRangeRequest,
			offset: 4,
			bytes: 3,
		})) as ReadRangeResponseMessage;
		expect(Array.from(new Uint8Array(range.data))).to.deep.equal([4, 5, 6]);
	});

	it("saves edits to disk", async () => {
		const editor = await open();
		await editor.edit([
			{
				op: HexDocumentEditOp.Replace,
				offset: 0,
				value: new Uint8Array([0xff]),
				previous: new Uint8Array([0]),
			},
			{ op: HexDocumentEditOp.Insert, offset: 10, value: new Uint8Array([10, 11]) },
		]);
		await waitFor(editor.isDirty, "the editor to be dirty");
		expect(await editor.onDisk()).to.deep.equal(original);

		expect((await vscode.workspace.save(editor.uri))?.toString()).to.equal(editor.uri.toString());
		expect(await editor.onDisk()).to.deep.equal([0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
		expect(editor.isDirty()).to.equal(false);
		expect(editor.document.isSynced).to.equal(true);
		expect(editor.sent).to.deep.include({ type: MessageType.Saved, unsavedEditIndex: 2 });
	});

	it("undoes and redoes edits", async () => {
		const editor = await open();
		await editor.edit([{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([42]) }]);
		await editor.edit([{ op: HexDocumentEditOp.Delete, offset: 5, previous: new Uint8Array([4]) }]);
		const edited = [42, 0, 1, 2, 3, 5, 6, 7, 8, 9];
		await waitForContents(editor, edited);

		await undoRedo("undo");
		await waitForContents(editor, [42, ...original]);
		await undoRedo("undo");
		await waitForContents(editor, original);
		await waitFor(() => !editor.isDirty(), "the editor not to be dirty");

		await undoRedo("redo");
		await undoRedo("redo");
		await waitForContents(editor, edited);
		await vscode.workspace.save(editor.uri);
		expect(await editor.onDisk()).to.deep.equal(edited);
	});

	it("undoes edits that were already saved", async () => {
		const editor = await open();
		await editor.edit([
			{ op: HexDocumentEditOp.Insert, offset: 3, value: new Uint8Array([33, 34]) },
		]);
		await vscode.workspace.save(editor.uri);
		expect(await editor.onDisk()).to.deep.equal([0, 1, 2, 33, 34, 3, 4, 5, 6, 7, 8, 9]);

		await undoRedo("undo");
		await waitForContents(editor, original);
		await waitFor(editor.isDirty, "the editor to be dirty");
		await vscode.workspace.save(editor.uri);
		expect(await editor.onDisk()).to.deep.equal(original);
	});

	it("reverts unsaved edits", async () => {
		const editor = await open();
		await editor.edit([{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([1]) }]);
		await waitFor(editor.isDirty, "the editor to be dirty");

		await vscode.commands.executeCommand("workbench.action.files.revert");
		await waitFor(() => !editor.isDirty(), "the editor not to be dirty");
		expect(editor.document.edits).to.deep.equal([]);
		expect(await editor.contents()).to.deep.equal(original);
		expect(await editor.onDisk()).to.deep.equal(original);
		expect(editor.sent.map(m => m.type)).to.include(MessageType.ReloadFromDisk);
	});

	it("pastes in insert and replace mode", async () => {
		const editor = await open();
		await editor.send({
			type: MessageType.DoPaste,
			mode: PasteMode.Insert,
			offset: 2,
			data: new Uint8Array([0xaa, 0xbb]),
		});
		expect(await editor.contents()).to.deep.equal([0, 1, 0xaa, 0xbb, 2, 3, 4, 5, 6, 7, 8, 9]);

		await editor.send({
			type: MessageType.DoPaste,
			mode: PasteMode.Replace,
			offset: 10,
			data: new Uint8Array([0xcc, 0xdd, 0xee]),
		});
		expect(await editor.contents()).to.deep.equal([
			0, 1, 0xaa, 0xbb, 2, 3, 4, 5, 6, 7, 0xcc, 0xdd, 0xee,
		]);

		await vscode.workspace.save(editor.uri);
		expect(await editor.onDisk()).to.deep.equal(await editor.contents());
	});

	it("tells the webview which edits were pasted, undone, and redone", async () => {
		const editor = await open();
		await editor.send({
			type: MessageType.DoPaste,
			mode: PasteMode.Insert,
			offset: 2,
			data: new Uint8Array([0xaa]),
		});
		const pasted = [0, 1, 0xaa, 2, 3, 4, 5, 6, 7, 8, 9];
		await waitForContents(editor, pasted);
		await undoRedo("undo");
		await waitForContents(editor, original);
		await undoRedo("redo");
		await waitForContents(editor, pasted);

		const reasons = editor.sent
			.filter((m): m is SetEditsMessage => m.type === MessageType.SetEdits && !!m.reason)
			.map(m => m.reason);
		expect(reasons).to.deep.equal([SetEditsReason.Paste, SetEditsReason.Undo, SetEditsReason.Redo]);
	});

	it("deletes every range of a multi-range selection", async () => {
		const editor = await open();
		const reply = await editor.send({
			type: MessageType.RequestDeletes,
			deletes: [
				{ start: 2, end: 3 },
				{ start: 5, end: 7 },
			],
		});
		expect(reply).to.deep.equal({ type: MessageType.DeleteAccepted });
		const deleted = [0, 1, 3, 4, 7, 8, 9];
		expect(await editor.contents()).to.deep.equal(deleted);

		// the webview is sent the same edits
		const sentEdits = editor.sent.find(
			(m): m is SetEditsMessage => m.type === MessageType.SetEdits && !!m.appendOnly,
		);
		expect(sentEdits && deserializeEdits(sentEdits.edits)).to.deep.equal(editor.document.edits);

		await vscode.workspace.save(editor.uri);
		expect(await editor.onDisk()).to.deep.equal(deleted);
		await undoRedo("undo");
		await waitForContents(editor, original);
	});

	it("searches the document with its edits", async () => {
		const editor = await open([...original, 1, 2]);
		await editor.edit([{ op: HexDocumentEditOp.Delete, offset: 0, previous: new Uint8Array([0]) }]);
		await editor.send({
			type: MessageType.SearchRequest,
			query: { literal: [new Uint8Array([1, 2])] },
			cap: undefined,
			caseSensitive: true,
		});
		const done = await waitFor(
			() =>
				editor.sent.find(
					(m): m is SearchProgressMessage =>
						m.type === MessageType.SearchProgress && m.data.progress === 1,
				),
			"the search to finish",
		);
		expect(done.data.results.map(r => [r.from, r.to])).to.deep.equal([
			[0, 2],
			[9, 11],
		]);
	});

	it("switches the edit mode", async () => {
		const editor = await open();
		expect(editor.document.editMode).to.equal(HexDocumentEditOp.Insert);
		await vscode.commands.executeCommand("hexEditor.switchEditMode");
		expect(editor.document.editMode).to.equal(HexDocumentEditOp.Replace);
		expect(editor.sent).to.deep.include({
			type: MessageType.SetEditMode,
			mode: HexDocumentEditOp.Replace,
		});
		await vscode.commands.executeCommand("hexEditor.switchEditMode");
		expect(editor.document.editMode).to.equal(HexDocumentEditOp.Insert);
	});

	it("restores unsaved edits from a backup", async () => {
		const editor = await open();
		await editor.edit([
			{
				op: HexDocumentEditOp.Replace,
				offset: 1,
				value: new Uint8Array([7, 7]),
				previous: new Uint8Array([1, 2]),
			},
		]);
		const destination = await getTempFile();
		const backup = await editor.document.backup(destination);

		// This is what VS Code does when restoring after a hot exit.
		const telemetry = { sendTelemetryEvent: () => {} } as unknown as TelemetryReporter;
		const { document: restored } = await HexDocument.create(
			editor.uri,
			{ backupId: backup.id, untitledDocumentData: undefined },
			telemetry,
			undefined,
		);
		expect(restored.isSynced).to.equal(false);
		expect(Array.from(await restored.readBufferWithEdits(0, 1024))).to.deep.equal(
			await editor.contents(),
		);
		restored.dispose();

		await backup.delete();
	});

	it("reopens the active file in the hex editor", async () => {
		// There's nothing to reopen without an editor, which used to throw.
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		await vscode.commands.executeCommand("hexEditor.openFile");

		const uri = await getTempFile(new TextEncoder().encode("hello"));
		await vscode.window.showTextDocument(uri);
		await vscode.commands.executeCommand("hexEditor.openFile");
		await waitFor(
			() => registry.activeDocument?.uri.toString() === uri.toString(),
			"the hex editor to open",
		);
	});

	it("opens the file it's given in the hex editor", async () => {
		const active = await getTempFile(new TextEncoder().encode("active"));
		const given = await getTempFile(new TextEncoder().encode("given"));
		await vscode.window.showTextDocument(active);

		// Editor title buttons pass their editor's file, which needn't be the active one.
		await vscode.commands.executeCommand("hexEditor.openFile", given);
		await waitFor(
			() => registry.activeDocument?.uri.toString() === given.toString(),
			"the given file to open",
		);

		// The Explorer passes the clicked file and then the selected files.
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		await vscode.commands.executeCommand("hexEditor.openInHexEditor", active, [active]);
		await waitFor(
			() => registry.activeDocument?.uri.toString() === active.toString(),
			"the clicked file to open",
		);

		// Without a file, it has nothing to open.
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		await vscode.commands.executeCommand("hexEditor.openInHexEditor");
		expect(vscode.window.tabGroups.all.flatMap(g => g.tabs)).to.deep.equal([]);
	});

	it("reopens hex editors with the text editor", async () => {
		const tabInputs = (uri: vscode.Uri) =>
			vscode.window.tabGroups.all
				.flatMap(g => g.tabs)
				.map(tab => tab.input)
				.filter(input => (input as { uri?: unknown }).uri?.toString() === uri.toString());
		const reopensWithText = (uri: vscode.Uri) =>
			waitFor(() => {
				const inputs = tabInputs(uri);
				return inputs.length === 1 && inputs[0] instanceof vscode.TabInputText;
			}, "the text editor to replace the hex editor");
		const hello = Array.from(new TextEncoder().encode("hello"));

		// Editor title buttons pass their editor's file.
		const first = await open(hello);
		await vscode.commands.executeCommand("hexEditor.reopenWithTextEditor", first.uri);
		await reopensWithText(first.uri);

		// The command palette reopens the active hex editor.
		const second = await open(hello);
		await vscode.commands.executeCommand("hexEditor.reopenWithTextEditor");
		await reopensWithText(second.uri);
	});

	describe("when the file changes on disk", () => {
		const showWarningMessage = vscode.window.showWarningMessage;
		let prompts: string[];
		let answer: (items: string[]) => Promise<string | undefined>;

		beforeEach(() => {
			prompts = [];
			answer = async () => undefined;
			(vscode.window as { showWarningMessage: unknown }).showWarningMessage = (
				message: string,
				...items: string[]
			) => {
				prompts.push(message);
				return answer(items);
			};
		});

		afterEach(() => {
			vscode.window.showWarningMessage = showWarningMessage;
		});

		const isDirty = (uri: vscode.Uri) =>
			vscode.window.tabGroups.all
				.flatMap(g => g.tabs)
				.some(
					t =>
						t.isDirty &&
						t.input instanceof vscode.TabInputCustom &&
						t.input.uri.toString() === uri.toString(),
				);

		/** Opens the file with its first byte replaced, without saving it. */
		const openEdited = async (byte: number) => {
			const editor = await open();
			await editor.edit([
				{
					op: HexDocumentEditOp.Replace,
					offset: 0,
					value: new Uint8Array([byte]),
					previous: new Uint8Array([0]),
				},
			]);
			await waitFor(() => isDirty(editor.uri), "the editor to be dirty");
			return editor;
		};

		const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
		/** Gives file watchers a moment to start. */
		const watchersStarted = () => sleep(1000);

		it("overwrites the changed file, not the active one", async () => {
			answer = async ([overwrite]) => overwrite;
			const changed = await openEdited(0xaa);
			const active = await openEdited(0xbb);
			await watchersStarted();

			await fs.writeFile(changed.uri.fsPath, new Uint8Array(10).fill(7));
			await waitFor(() => !isDirty(changed.uri), "the changed file to be saved");
			expect(prompts).to.have.lengthOf(1);
			expect(prompts[0]).to.contain(changed.uri.path.split("/").pop());
			expect((await changed.onDisk())[0]).to.equal(0xaa);
			expect(isDirty(active.uri)).to.equal(true);
			expect(await active.onDisk()).to.deep.equal(original);
		});

		it("doesn't save other editors of the file when overwriting", async () => {
			answer = async ([overwrite]) => overwrite;
			const uri = await getTempFile(new TextEncoder().encode("hello"));
			await vscode.window.showTextDocument(uri);
			await vscode.commands.executeCommand(
				"vscode.openWith",
				uri,
				"hexEditor.hexedit",
				vscode.ViewColumn.Beside,
			);
			const document = await waitFor(
				() => registry.activeDocument?.uri.toString() === uri.toString() && registry.activeDocument,
				"the hex editor to open",
			);
			const [messaging] = registry.getMessaging(document);
			await messaging.messageHandler({
				type: MessageType.MakeEdits,
				edits: serializeEdits([
					{
						op: HexDocumentEditOp.Replace,
						offset: 0,
						value: new Uint8Array([0x6a]),
						previous: new Uint8Array([0x68]),
					},
				]),
			});
			await waitFor(() => isDirty(uri), "the hex editor to be dirty");
			const textSaves: vscode.Uri[] = [];
			const listener = vscode.workspace.onWillSaveTextDocument(e => textSaves.push(e.document.uri));
			try {
				await watchersStarted();
				await fs.writeFile(uri.fsPath, "world");
				await waitFor(() => !isDirty(uri), "the hex editor to be saved");
				expect(textSaves).to.have.lengthOf(0);
			} finally {
				listener.dispose();
			}
		});

		it("reverts the changed file, not the active one", async () => {
			answer = async ([, revert]) => revert;
			const changed = await openEdited(0xaa);
			const active = await openEdited(0xbb);
			await watchersStarted();

			await fs.writeFile(changed.uri.fsPath, new Uint8Array([7, 7, 7]));
			await waitFor(() => !isDirty(changed.uri), "the changed file to be reverted");
			expect(await changed.contents()).to.deep.equal([7, 7, 7]);
			expect(isDirty(active.uri)).to.equal(true);
			expect(await active.contents()).to.deep.equal([0xbb, ...original.slice(1)]);
		});

		it("doesn't prompt again while the prompt is open", async () => {
			let respond!: (item: string | undefined) => void;
			answer = () => new Promise(r => (respond = r));
			const changed = await openEdited(0xaa);
			await watchersStarted();

			await fs.writeFile(changed.uri.fsPath, new Uint8Array([7]));
			await waitFor(() => prompts.length === 1, "the prompt");
			await fs.writeFile(changed.uri.fsPath, new Uint8Array([8, 8]));
			await sleep(1000);
			expect(prompts).to.have.lengthOf(1);
			respond(undefined);
		});

		it("ignores changes made by saving the document", async () => {
			const editor = await openEdited(0xaa);
			await watchersStarted();

			await vscode.workspace.save(editor.uri);
			await editor.edit([
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([0xbb]),
					previous: new Uint8Array([1]),
				},
			]);
			await sleep(1500);
			expect(prompts).to.have.lengthOf(0);
			expect(editor.sent.map(m => m.type)).not.to.include(MessageType.ReloadFromDisk);
			expect(await editor.contents()).to.deep.equal([0xaa, 0xbb, ...original.slice(2)]);
		});

		it("reloads files that change right after saving", async () => {
			const editor = await openEdited(0xaa);
			await watchersStarted();

			await vscode.workspace.save(editor.uri);
			await sleep(500);
			await fs.writeFile(editor.uri.fsPath, new Uint8Array([5, 5, 5]));
			// The webview caches what it read, so it must be told to reload.
			await waitFor(
				() => editor.sent.some(m => m.type === MessageType.ReloadFromDisk),
				"the webview to reload",
			);
			expect(await editor.contents()).to.deep.equal([5, 5, 5]);
			expect(prompts).to.have.lengthOf(0);
		});
	});
});
