/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";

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
});
