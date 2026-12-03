/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import * as vscode from "vscode";
import {
	GoToDifferenceResponseMessage,
	MessageType,
	ReadyResponseMessage,
} from "../../shared/protocol";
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

	describe("with differences", function () {
		// Opening both sides and computing their differences can be slow on CI.
		this.timeout(60_000);
		const insertAt = 0x8000;
		const deleteAt = 0xc000;

		/**
		 * Opens a diff where the modified file has 4 bytes inserted and 2 bytes
		 * deleted, so the original shows 4 cells of padding at the insertion.
		 */
		const openDiff = async () => {
			const bytes = Array.from({ length: 0x10000 }, (_, i) => i % 251);
			const a = vscode.Uri.file(join(dir, "large-a.bin"));
			const b = vscode.Uri.file(join(dir, "large-b.bin"));
			await fs.writeFile(a.fsPath, new Uint8Array(bytes));
			await fs.writeFile(
				b.fsPath,
				new Uint8Array([
					...bytes.slice(0, insertAt),
					0xff,
					0xff,
					0xff,
					0xff,
					...bytes.slice(insertAt, deleteAt),
					...bytes.slice(deleteAt + 2),
				]),
			);
			await vscode.commands.executeCommand("hexEditor.compareSelected", a, [a, b]);
			const docs = await waitForHexDocuments(a, b);
			const original = docs.find(d => isFor(d, a))!;
			const modified = docs.find(d => isFor(d, b))!;
			for (const doc of [original, modified]) {
				// The webview handles host messages once it's ready.
				await waitFor(() => {
					messagingFor(doc).sendEvent({ type: MessageType.SetFocusedByte, offset: 1 });
					return doc.selectionState.focused === 1;
				}, 25_000);
			}
			return { original, modified };
		};

		const messagingFor = (doc: HexDocument) => [...registry.getMessaging(doc)][0];

		const waitFor = async (predicate: () => boolean, timeout = 10_000) => {
			for (const deadline = Date.now() + timeout; Date.now() < deadline;) {
				if (predicate()) {
					return;
				}
				await new Promise(r => setTimeout(r, 100));
			}
			expect(predicate()).to.equal(true, "timed out");
		};

		it("makes the focused side active", async () => {
			const { original, modified } = await openDiff();
			await waitFor(() => registry.activeDocument === modified);

			await messagingFor(original).messageHandler({ type: MessageType.EditorFocused });
			expect(registry.activeDocument).to.equal(original);
		});

		it("exchanges file offsets with the webview", async () => {
			const { original } = await openDiff();
			await messagingFor(original).messageHandler({ type: MessageType.EditorFocused });

			// The selection includes the 4 cells of padding at the insertion.
			messagingFor(original).sendEvent({
				type: MessageType.SetFocusedByteRange,
				startingOffset: insertAt - 2,
				endingOffset: insertAt + 1,
			});
			await waitFor(() => original.selectionState.focused === insertAt - 2);
			expect(original.selectionState.selected).to.equal(4);

			messagingFor(original).sendEvent({ type: MessageType.SetFocusedByte, offset: deleteAt });
			await waitFor(() => original.selectionState.focused === deleteAt);
			await vscode.commands.executeCommand("hexEditor.copyOffsetAsHex");
			expect(await vscode.env.clipboard.readText()).to.equal(deleteAt.toString(16).toUpperCase());
		});

		it("goes to the next and previous difference, wrapping around", async () => {
			const { original, modified } = await openDiff();
			await waitFor(() => registry.activeDocument === modified);
			const go = (direction: "Next" | "Previous") =>
				vscode.commands.executeCommand<GoToDifferenceResponseMessage | undefined>(
					`hexEditor.goTo${direction}Difference`,
				);
			const selection = (doc: HexDocument) => {
				const { selected, focused } = doc.selectionState;
				return { selected, focused };
			};

			// The modified side has the 4 inserted bytes, then padding for the deleted ones.
			expect(await go("Next")).to.include({ index: 0, count: 2 });
			await waitFor(() => modified.selectionState.focused === insertAt);
			expect(selection(modified)).to.deep.equal({ selected: 4, focused: insertAt });

			expect(await go("Next")).to.include({ index: 1, count: 2 });
			await waitFor(() => modified.selectionState.focused === undefined);
			expect(selection(modified)).to.deep.equal({ selected: 0, focused: undefined });

			expect(await go("Next")).to.include({ index: 0 });
			expect(await go("Previous")).to.include({ index: 1 });

			// The original side has the deleted bytes, which are displayed after the padding.
			await messagingFor(original).messageHandler({ type: MessageType.EditorFocused });
			expect(await go("Previous")).to.include({ index: 1 });
			await waitFor(() => original.selectionState.focused === deleteAt);
			expect(selection(original)).to.deep.equal({ selected: 2, focused: deleteAt });
		});

		it("scrolls both sides together", async () => {
			const { original, modified } = await openDiff();
			await waitFor(() => registry.activeDocument === modified);

			/** Records the displayed offsets each webview sends and receives. */
			const record = (doc: HexDocument) => {
				const messaging = messagingFor(doc);
				const recorded = { sent: [] as number[], received: [] as number[] };
				const { messageHandler, sendEvent } = messaging;
				messaging.messageHandler = msg => {
					if (msg.type === MessageType.DisplayedOffsetChanged) {
						recorded.sent.push(msg.offset);
					}
					return messageHandler(msg);
				};
				messaging.sendEvent = msg => {
					if (msg.type === MessageType.SetDisplayedOffset) {
						recorded.received.push(msg.offset);
					}
					return sendEvent.call(messaging, msg);
				};
				return recorded;
			};
			const originalOffsets = record(original);
			const modifiedOffsets = record(modified);

			// Going to the inserted bytes scrolls the modified side, then the original.
			await vscode.commands.executeCommand("hexEditor.goToNextDifference");
			await waitFor(() => originalOffsets.received.length > 0);
			const scrolledTo = originalOffsets.received[0];
			expect(scrolledTo).to.be.greaterThan(0).and.at.most(insertAt);
			expect(modifiedOffsets.sent).to.include(scrolledTo);

			// The original side doesn't send the offset back.
			await new Promise(r => setTimeout(r, 500));
			expect(originalOffsets.sent).to.deep.equal([]);
			expect(modifiedOffsets.received).to.deep.equal([]);

			// Offsets the original side scrolls to are relayed the other way.
			await messagingFor(original).messageHandler({
				type: MessageType.DisplayedOffsetChanged,
				offset: 0x100,
			});
			expect(modifiedOffsets.received).to.deep.equal([0x100]);
		});
	});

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
