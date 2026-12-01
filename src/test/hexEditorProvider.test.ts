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
import { MessageType } from "../../shared/protocol";
import { HexDocument } from "../hexDocument";
import { HexEditorProvider } from "../hexEditorProvider";
import { getTestFileAccessor } from "./util";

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
	for (const start = Date.now(); Date.now() - start < timeout; ) {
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
		this.timeout(20_000);
		const uri = vscode.Uri.file(join(dir, "deleted.bin"));
		await fs.writeFile(uri.fsPath, new Uint8Array([1, 2, 3]));

		await vscode.commands.executeCommand("vscode.openWith", uri, "hexEditor.hexedit");
		expect(await waitFor(() => !!findHexEditorTab(uri))).to.equal(true, "editor did not open");

		// Give the file watcher a moment to start
		await new Promise(r => setTimeout(r, 1000));
		await fs.unlink(uri.fsPath);

		expect(await waitFor(() => !findHexEditorTab(uri))).to.equal(true, "editor was not closed");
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
