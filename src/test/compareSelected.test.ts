/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";
import { MessageType, ReadyResponseMessage } from "../../shared/protocol";
import { parseQuery } from "../../shared/util/uri";
import { getCompareUris } from "../compareSelected";
import type { HexDocument } from "../hexDocument";
import type { HexEditorRegistry } from "../hexEditorRegistry";

describe("Compare Selected", function () {
	this.timeout(30_000);
	let registry: HexEditorRegistry;
	let dir: string;

	before(async () => {
		const extension = vscode.extensions.getExtension("ms-vscode.hexeditor")!;
		registry = (await extension.activate()).registry;
		dir = await fs.mkdtemp(join(tmpdir(), "vscode-hexeditor-compare-"));
	});

	afterEach(async () => {
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
	});

	after(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	const createFiles = async (ext: string) => {
		const a = vscode.Uri.file(join(dir, `a${ext}`));
		const b = vscode.Uri.file(join(dir, `b${ext}`));
		await fs.writeFile(a.fsPath, new Uint8Array([1, 2, 3]));
		await fs.writeFile(b.fsPath, new Uint8Array([1, 9, 3]));
		return { a, b };
	};

	const openHexDocuments = () => [
		...(registry as unknown as { docs: Map<HexDocument, unknown> }).docs.keys(),
	];

	/**
	 * Whether the document is for the file. Compares normalized URIs, since a
	 * document's URI can differ in the case of a Windows drive letter.
	 */
	const isFor = (document: HexDocument, file: vscode.Uri) =>
		document.uri.with({ scheme: "file", query: "" }).toString() === file.toString();

	/** Hex documents opened for the files, in no particular order. */
	const hexDocumentsFor = (...files: vscode.Uri[]) =>
		openHexDocuments().filter(d => files.some(f => isFor(d, f)));

	const waitForHexDocuments = async (...files: vscode.Uri[]) => {
		for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
			const docs = hexDocumentsFor(...files);
			if (docs.length === files.length) {
				return docs;
			}
			await new Promise(r => setTimeout(r, 50));
		}
		const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		throw new Error(
			`Expected ${files.length} hex documents, got ${hexDocumentsFor(...files).length}. ` +
				`Open hex documents: ${JSON.stringify(openHexDocuments().map(d => d.uri.toString()))}. ` +
				`Active tab: ${input instanceof vscode.TabInputTextDiff ? "text diff" : JSON.stringify(input)}`,
		);
	};

	for (const ext of [".bin", ""]) {
		it(`opens the files in the hex diff editor (${ext ? `"${ext}" files` : "no extension"})`, async () => {
			const { a, b } = await createFiles(ext);
			await vscode.commands.executeCommand("hexEditor.compareSelected", a, [a, b]);

			const docs = await waitForHexDocuments(a, b);
			const original = docs.find(d => isFor(d, a))!;
			const modified = docs.find(d => isFor(d, b))!;
			expect(original.uri.scheme).to.equal("hexdiff");
			expect(modified.uri.scheme).to.equal("hexdiff");
			expect(parseQuery(original.uri.query).side).to.equal("original");
			expect(parseQuery(modified.uri.query).side).to.equal("modified");
			expect(parseQuery(original.uri.query).token).to.equal(parseQuery(modified.uri.query).token);
			expect(vscode.window.tabGroups.activeTabGroup.activeTab?.input).not.to.be.instanceOf(
				vscode.TabInputTextDiff,
			);

			// Both sides are decorated with the differences between the files.
			for (const doc of [original, modified]) {
				const [messaging] = registry.getMessaging(doc);
				const ready = (await messaging.messageHandler({
					type: MessageType.ReadyRequest,
				})) as ReadyResponseMessage;
				expect(ready.decorators.length).to.be.greaterThan(0);
			}
		});
	}

	it("ignores invalid arguments", async () => {
		const { a, b } = await createFiles(".dat");
		for (const selected of [undefined, 5, [a], [a, "b"]]) {
			await vscode.commands.executeCommand("hexEditor.compareSelected", a, selected);
		}
		await new Promise(r => setTimeout(r, 200));
		expect(hexDocumentsFor(a, b)).to.have.lengthOf(0);
		expect(vscode.window.tabGroups.all.flatMap(g => g.tabs)).to.have.lengthOf(0);
	});

	it("keeps each file's own query", () => {
		const [original, modified] = getCompareUris(
			vscode.Uri.file("/a.bin").with({ query: "baseAddress=0x10" }),
			vscode.Uri.file("/b.bin"),
			"7",
		);
		expect(parseQuery(original.query)).to.deep.equal({
			baseAddress: "0x10",
			side: "original",
			token: "7",
		});
		expect(parseQuery(modified.query)).to.deep.equal({ side: "modified", token: "7" });
	});
});
