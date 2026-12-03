/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";
import { inspectableTypes } from "../../media/editor/dataInspectorProperties";
import { HexDocumentModel } from "../../shared/hexDocumentModel";
import { HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { MessageType } from "../../shared/protocol";
import { Backup } from "../backup";
import { HexDocument } from "../hexDocument";
import { HexEditorProvider } from "../hexEditorProvider";
import { getTempFile, getTestFileAccessor } from "./util";

const findHexEditorTab = (uri: vscode.Uri) =>
	vscode.window.tabGroups.all
		.flatMap(g => g.tabs)
		.find(
			t =>
				t.input instanceof vscode.TabInputCustom &&
				t.input.viewType === "hexEditor.hexedit" &&
				t.input.uri.toString() === uri.toString(),
		);

const waitFor = async (predicate: () => boolean, timeout = 5000) => {
	for (const start = Date.now(); Date.now() - start < timeout;) {
		if (predicate()) {
			return true;
		}
		await new Promise(r => setTimeout(r, 50));
	}
	return predicate();
};

describe("HexEditorProvider", () => {
	let dir: string;

	before(async () => {
		dir = await fs.mkdtemp(join(tmpdir(), "vscode-hexeditor-provider-"));
	});

	after(async () => {
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("closes the editor when its file is deleted (#580)", async function () {
		this.timeout(30_000);
		const uri = vscode.Uri.file(join(dir, "deleted.bin"));
		const content = new Uint8Array([1, 2, 3]);
		await fs.writeFile(uri.fsPath, content);

		await vscode.commands.executeCommand("vscode.openWith", uri, "hexEditor.hexedit");
		expect(await waitFor(() => !!findHexEditorTab(uri))).to.equal(true, "editor did not open");

		// The file watcher starts asynchronously and, on slow machines, can miss
		// a deletion made right after the editor opens. Delete the file again
		// then, so the test checks the editor closes rather than how fast the
		// watcher starts.
		let closed = false;
		for (let attempt = 0; attempt < 3 && !closed; attempt++) {
			if (attempt > 0) {
				await fs.writeFile(uri.fsPath, content);
			}
			await new Promise(r => setTimeout(r, 1000));
			await fs.unlink(uri.fsPath);
			closed = await waitFor(() => !findHexEditorTab(uri));
		}

		expect(closed).to.equal(true, "editor was not closed");
	});

	it("warns when restoring edits backed up for a different version of the file", async () => {
		const registry = { getDiff: () => ({ builder: undefined, dispose: () => undefined }) };
		const telemetry = { sendTelemetryEvent: () => undefined };
		const provider = new HexEditorProvider({} as any, telemetry as any, {} as any, registry as any);
		const uri = vscode.Uri.file(join(dir, "restored.bin"));
		await fs.writeFile(uri.fsPath, new Uint8Array([1, 2, 3]));
		const backupUri = vscode.Uri.file(join(dir, "restored.backup"));
		await new Backup(backupUri).write(
			[{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([9]) }],
			{ size: 3, mtime: 0 },
		);

		const showWarningMessage = vscode.window.showWarningMessage;
		const warnings: string[] = [];
		(vscode.window as { showWarningMessage: unknown }).showWarningMessage = (message: string) => {
			warnings.push(message);
			return Promise.resolve(undefined);
		};
		try {
			const document = await provider.openCustomDocument(
				uri,
				{ backupId: backupUri.toString(), untitledDocumentData: undefined },
				new vscode.CancellationTokenSource().token,
			);
			document.dispose();
		} finally {
			vscode.window.showWarningMessage = showWarningMessage;
		}

		expect(warnings).to.have.lengthOf(1);
		expect(warnings[0]).to.contain("restored.bin");
	});

	it("sends the sidebar data inspector enough bytes for every type (#565)", async () => {
		const sent: { method: string; data?: ArrayBuffer }[] = [];
		const dataInspectorView = { handleEditorMessage: (m: (typeof sent)[0]) => sent.push(m) };
		const provider = new HexEditorProvider(
			{} as any,
			{} as any,
			dataInspectorView as any,
			{} as any,
		);
		const model = new HexDocumentModel({
			accessor: await getTestFileAccessor(new Uint8Array(64)),
			isFiniteSize: true,
			supportsLengthChanges: true,
		});
		const document = new HexDocument(model, false, 0);

		await (provider as any).onMessage(undefined, document, {
			type: MessageType.SetInspectByte,
			offset: 4,
		});
		document.dispose();

		const widestType = Math.max(...inspectableTypes.map(t => t.minBytes));
		expect(sent).to.have.lengthOf(1);
		expect(sent[0].data?.byteLength).to.be.at.least(widestType);
	});

	it("sends the sidebar data inspector only the bytes of an inspected selection (#174)", async () => {
		const sent: { method: string; data?: ArrayBuffer; selected?: number }[] = [];
		const dataInspectorView = { handleEditorMessage: (m: (typeof sent)[0]) => sent.push(m) };
		const provider = new HexEditorProvider(
			{} as any,
			{} as any,
			dataInspectorView as any,
			{} as any,
		);
		const document = new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(64).map((_, i) => i)),
				isFiniteSize: true,
				supportsLengthChanges: true,
			}),
			false,
			0,
		);

		for (const [offset, end] of [
			[4, 7],
			[8, 40],
		]) {
			await (provider as any).onMessage(undefined, document, {
				type: MessageType.SetInspectByte,
				offset,
				end,
			});
		}
		document.dispose();

		expect(sent.map(m => ({ ...m, data: Array.from(new Uint8Array(m.data!)) }))).to.deep.equal([
			{ method: "update", data: [4, 5, 6], selected: 3 },
			{ method: "update", data: Array.from({ length: 16 }, (_, i) => 8 + i), selected: 32 },
		]);
	});

	it("clears the sidebar data inspector for cells that aren't bytes of the file", async () => {
		const sent: { method: string }[] = [];
		const dataInspectorView = { handleEditorMessage: (m: (typeof sent)[0]) => sent.push(m) };
		const provider = new HexEditorProvider(
			{} as any,
			{} as any,
			dataInspectorView as any,
			{} as any,
		);
		const document = new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(4)),
				isFiniteSize: true,
				supportsLengthChanges: true,
			}),
			false,
			0,
		);

		await (provider as any).onMessage(undefined, document, {
			type: MessageType.SetInspectByte,
			offset: undefined,
		});
		document.dispose();

		expect(sent).to.deep.equal([{ method: "clear" }]);
	});

	it("tells the webview it saved when saving as the document's own file", async () => {
		const sent: unknown[] = [];
		const registry = { getMessaging: () => [{ sendEvent: (m: unknown) => sent.push(m) }] };
		const provider = new HexEditorProvider({} as any, {} as any, {} as any, registry as any);
		const model = new HexDocumentModel({
			accessor: await getTestFileAccessor(new Uint8Array(4)),
			isFiniteSize: true,
			supportsLengthChanges: true,
		});
		const document = new HexDocument(model, false, 0);
		document.insert(0, new Uint8Array([1]));

		await provider.saveCustomDocumentAs(
			document,
			document.uri,
			new vscode.CancellationTokenSource().token,
		);
		document.dispose();

		expect(sent).to.deep.equal([{ type: MessageType.Saved, unsavedEditIndex: 1 }]);
	});
});

describe("HexEditorProvider closing documents", () => {
	const telemetry = { sendTelemetryEvent: () => undefined };
	const registry = {
		getDiff: () => ({ builder: undefined, dispose: () => undefined }),
		getMessaging: () => [],
		add: () => ({ dispose: () => undefined }),
	};

	/** Collects rejections nothing handled while the function runs. */
	const unhandledRejections = async (fn: () => Promise<void>) => {
		const rejections: unknown[] = [];
		const onRejection = (reason: unknown) => rejections.push(reason);
		process.on("unhandledRejection", onRejection);
		try {
			await fn();
			await new Promise(r => setTimeout(r, 100));
		} finally {
			process.off("unhandledRejection", onRejection);
		}
		return rejections;
	};

	const openDocument = async (provider: HexEditorProvider) =>
		provider.openCustomDocument(
			await getTempFile(new Uint8Array([1, 2, 3, 4])),
			{ backupId: undefined, untitledDocumentData: undefined },
			new vscode.CancellationTokenSource().token,
		);

	it("doesn't fail when closed while reloading after a revert", async () => {
		const provider = new HexEditorProvider({} as any, telemetry as any, {} as any, registry as any);
		const rejections = await unhandledRejections(async () => {
			const document = await openDocument(provider);
			await document.revert();
			document.dispose();
		});
		expect(rejections).to.deep.equal([]);
	});

	it("doesn't fail when closed while the webview reads from it", async () => {
		const context = { extensionUri: vscode.Uri.file("/extension") };
		const provider = new HexEditorProvider(
			context as any,
			telemetry as any,
			{} as any,
			registry as any,
		);
		let receive!: (message: unknown) => void;
		const panel = {
			onDidDispose: () => ({ dispose: () => undefined }),
			webview: {
				cspSource: "",
				asWebviewUri: (uri: vscode.Uri) => uri,
				postMessage: async () => true,
				onDidReceiveMessage: (listener: (message: unknown) => void) => {
					receive = listener;
					return { dispose: () => undefined };
				},
			},
		};

		const rejections = await unhandledRejections(async () => {
			const document = await openDocument(provider);
			await provider.resolveCustomEditor(document, panel as any, undefined as any);
			receive({ messageId: 0, body: { type: MessageType.ReadRangeRequest, offset: 0, bytes: 4 } });
			document.dispose();
		});
		expect(rejections).to.deep.equal([]);
	});
});
