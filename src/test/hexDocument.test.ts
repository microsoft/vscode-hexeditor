/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { TelemetryReporter } from "@vscode/extension-telemetry";
import { expect } from "chai";
import { promises as fs } from "fs";
import * as vscode from "vscode";
import { DiffExtensionHostMessageHandler } from "../../shared/diffWorkerProtocol";
import { HexDiffModel } from "../../shared/hexDiffModel";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { Backup } from "../backup";
import { HexDocument } from "../hexDocument";
import { getTempFile } from "./util";

describe("HexDocument", () => {
	const telemetry = { sendTelemetryEvent: () => {} } as unknown as TelemetryReporter;
	const original = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
	const documents: HexDocument[] = [];

	const open = async (
		uri: vscode.Uri,
		context: Partial<vscode.CustomDocumentOpenContext> = {},
	): Promise<HexDocument> => {
		const { document } = await HexDocument.create(
			uri,
			{ backupId: undefined, untitledDocumentData: undefined, ...context },
			telemetry,
			undefined,
		);
		documents.push(document);
		return document;
	};

	const readAllWithEdits = async (doc: HexDocument) =>
		Array.from(await doc.readBufferWithEdits(0, 1024));

	afterEach(() => {
		documents.forEach(d => d.dispose());
		documents.length = 0;
	});

	it("parses the base address from the uri", async () => {
		const file = await getTempFile(original);
		expect((await open(file)).baseAddress).to.equal(0);
		expect((await open(file.with({ query: "baseAddress=0x1F0" }))).baseAddress).to.equal(0x1f0);
		expect((await open(file.with({ query: "baseAddress=32" }))).baseAddress).to.equal(32);
		expect((await open(file.with({ query: "baseAddress=0xZZ" }))).baseAddress).to.equal(0);
		expect((await open(file.with({ query: "baseAddress=-5" }))).baseAddress).to.equal(0);
	});

	it("is read-only when showing a side of the diff view", async () => {
		const builder = new HexDiffModel.Builder({} as DiffExtensionHostMessageHandler);
		const sides = await Promise.all(
			(["original", "modified"] as const).map(async side => {
				const uri = (await getTempFile(original)).with({ query: `side=${side}&token=t` });
				const context = { backupId: undefined, untitledDocumentData: undefined };
				const { document } = await HexDocument.create(uri, context, telemetry, builder);
				documents.push(document);
				return document;
			}),
		);
		expect(sides.map(d => d.isReadonly)).to.deep.equal([true, true]);
		expect((await open(await getTempFile(original))).isReadonly).to.equal(false);
	});

	it("restores unsaved edits from a backup", async () => {
		const edits: HexDocumentEdit[] = [
			{ op: HexDocumentEditOp.Insert, offset: 1, value: new Uint8Array([42]) },
		];
		const backupUri = await getTempFile();
		await new Backup(backupUri).write(edits);

		const doc = await open(await getTempFile(original), { backupId: backupUri.toString() });
		expect(doc.isSynced).to.equal(false);
		expect(doc.unsavedEditIndex).to.equal(0);
		expect(doc.edits).to.deep.equal(edits);
		expect(await readAllWithEdits(doc)).to.deep.equal([0, 42, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
	});

	it("flags restored edits that were backed up for a different version of the file", async () => {
		const file = await getTempFile(original);
		const doc = await open(file);
		doc.insert(0, new Uint8Array([42]));
		const backupUri = await getTempFile();
		await doc.backup(backupUri);

		const restore = async () => {
			const restored = await HexDocument.create(
				file,
				{ backupId: backupUri.toString(), untitledDocumentData: undefined },
				telemetry,
				undefined,
			);
			documents.push(restored.document);
			return restored;
		};
		expect((await restore()).isBackupOutdated).to.equal(false);

		await fs.writeFile(file.fsPath, new Uint8Array([9, 9]));
		const outdated = await restore();
		expect(outdated.isBackupOutdated).to.equal(true);
		expect(outdated.document.edits).to.deep.equal(doc.edits);
	});

	it("opens without the edits of a backup that can't be read", async () => {
		const backupUri = await getTempFile(new TextEncoder().encode("{ not json"));
		const showErrorMessage = vscode.window.showErrorMessage;
		const errors: string[] = [];
		(vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string) => {
			errors.push(message);
			return Promise.resolve(undefined);
		};
		try {
			const doc = await open(await getTempFile(original), { backupId: backupUri.toString() });
			expect(doc.edits).to.deep.equal([]);
			expect(errors).to.have.lengthOf(1);
		} finally {
			vscode.window.showErrorMessage = showErrorMessage;
		}
	});

	it("flags large files that can't be read incrementally", async () => {
		const maxSize = vscode.workspace.getConfiguration().get<number>("hexeditor.maxFileSize")!;
		const big = await open(vscode.Uri.parse("untitled:big.bin"), {
			untitledDocumentData: new Uint8Array(maxSize * 1_000_000 + 1),
		});
		expect(big.isLargeFile).to.equal(true);

		const small = await open(vscode.Uri.parse("untitled:small.bin"), {
			untitledDocumentData: original,
		});
		expect(small.isLargeFile).to.equal(false);
	});

	it("reads with and without edits", async () => {
		const doc = await open(await getTempFile(original));
		doc.insert(0, new Uint8Array([100, 101]));

		expect(Array.from(await doc.readBuffer(0, 4))).to.deep.equal([0, 1, 2, 3]);
		expect(Array.from(await doc.readBuffer(8, 4))).to.deep.equal([8, 9]);
		expect(Array.from(await doc.readBufferWithEdits(0, 4))).to.deep.equal([100, 101, 0, 1]);
		expect(Array.from(await doc.readBufferWithEdits(10, 4))).to.deep.equal([8, 9]);
		expect(Array.from(await doc.readBufferWithEdits(3, 0))).to.deep.equal([]);
		expect(await doc.size()).to.equal(10);
	});

	it("reads nothing past the end of untitled documents", async () => {
		const doc = await open(vscode.Uri.parse("untitled:past-end.bin"), {
			untitledDocumentData: original,
		});
		expect(Array.from(await doc.readBuffer(8, 100))).to.deep.equal([8, 9]);
		expect((await doc.readBuffer(20, 100)).length).to.equal(0);
	});

	it("replaces bytes, inserting whatever extends past the end", async () => {
		const doc = await open(await getTempFile(original));
		const inBounds = await doc.replace(1, new Uint8Array([11, 12]));
		expect(await readAllWithEdits(doc)).to.deep.equal([0, 11, 12, 3, 4, 5, 6, 7, 8, 9]);
		expect(doc.edits).to.have.length(1);

		const pastEnd = await doc.replace(8, new Uint8Array([18, 19, 20, 21]));
		expect(await readAllWithEdits(doc)).to.deep.equal([0, 11, 12, 3, 4, 5, 6, 7, 18, 19, 20, 21]);
		expect(doc.edits.slice(1).map(e => e.op)).to.deep.equal([
			HexDocumentEditOp.Replace,
			HexDocumentEditOp.Insert,
		]);

		const atEnd = await doc.replace(12, new Uint8Array([22]));
		expect(await readAllWithEdits(doc)).to.deep.equal([
			0, 11, 12, 3, 4, 5, 6, 7, 18, 19, 20, 21, 22,
		]);

		atEnd.undo();
		pastEnd.undo();
		expect(await readAllWithEdits(doc)).to.deep.equal([0, 11, 12, 3, 4, 5, 6, 7, 8, 9]);
		inBounds.undo();
		expect(await readAllWithEdits(doc)).to.deep.equal(Array.from(original));
	});

	it("saves edits to disk", async () => {
		const file = await getTempFile(original);
		const doc = await open(file);
		doc.insert(10, new Uint8Array([10]));
		await doc.save();
		expect(doc.isSynced).to.equal(true);
		expect(Array.from(await fs.readFile(file.fsPath))).to.deep.equal([
			0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
		]);
	});

	it("finds each change to its file once, except changes it saved", async () => {
		const file = await getTempFile(original);
		const doc = await open(file);
		// For example, a late change event for the write that created the file.
		expect(await doc.hasFileChanged()).to.equal(false);

		await fs.writeFile(file.fsPath, new Uint8Array([1, 2, 3]));
		expect(await doc.hasFileChanged()).to.equal(true);
		expect(await doc.hasFileChanged()).to.equal(false);

		doc.insert(0, new Uint8Array([9]));
		await doc.save();
		expect(await doc.hasFileChanged()).to.equal(false);
	});

	it("reverts unsaved edits and notifies listeners", async () => {
		const file = await getTempFile(original);
		const doc = await open(file);
		let reverted = 0;
		doc.onDidRevert(() => reverted++);
		doc.insert(0, new Uint8Array([1]));
		await doc.revert();
		expect(reverted).to.equal(1);
		expect(doc.edits).to.deep.equal([]);
		expect(await readAllWithEdits(doc)).to.deep.equal(Array.from(original));
	});

	it("backs up unsaved edits", async () => {
		const doc = await open(await getTempFile(original));
		doc.insert(0, new Uint8Array([1]));
		await doc.save();
		doc.insert(0, new Uint8Array([2]));

		const destination = await getTempFile();
		const backup = await doc.backup(destination);
		expect(backup.id).to.equal(destination.toString());
		const { edits, file } = await new Backup(destination).read();
		expect(edits).to.deep.equal([
			{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([2]) },
		]);
		expect(file?.size).to.equal(11);

		await backup.delete();
		await expectMissing(destination.fsPath);
		await backup.delete(); // deleting twice is fine
	});

	it("saves as a new file without changing the document", async () => {
		const file = await getTempFile(original);
		const target = await getTempFile();
		const doc = await open(file);
		doc.insert(10, new Uint8Array([10, 11]));

		await doc.saveAs(target);
		const edited = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
		expect(Array.from(await fs.readFile(target.fsPath))).to.deep.equal(edited);
		expect(Array.from(await fs.readFile(file.fsPath))).to.deep.equal(Array.from(original));

		// VS Code opens the target in a new editor; this document is still for its own file.
		expect(doc.uri.toString()).to.equal(file.toString());
		expect(await doc.size()).to.equal(10);
		expect(await readAllWithEdits(doc)).to.deep.equal(edited);
	});

	it("saves as the same file", async () => {
		const file = await getTempFile(original);
		const doc = await open(file);
		doc.insert(0, new Uint8Array([42]));

		await doc.saveAs(file);
		expect(Array.from(await fs.readFile(file.fsPath))).to.deep.equal([42, ...original]);
		expect(doc.isSynced).to.equal(true);
	});

	it("doesn't save as when cancelled", async () => {
		const target = await getTempFile();
		const doc = await open(await getTempFile(original));
		const cts = new vscode.CancellationTokenSource();
		cts.cancel();
		await doc.saveAs(target, cts.token);
		await expectMissing(target.fsPath);
	});

	it("fires events for selection, hover and edit mode changes", async () => {
		const doc = await open(await getTempFile(original));
		const events: unknown[] = [];
		doc.onDidChangeSelectionState(e => events.push(["selection", e]));
		doc.onDidChangeHoverState(e => events.push(["hover", e]));
		doc.onDidChangeEditMode(e => events.push(["mode", e]));

		expect(doc.editMode).to.equal(HexDocumentEditOp.Insert);
		doc.selectionState = { selected: 3, focused: 2 };
		doc.hoverState = 5;
		doc.editMode = HexDocumentEditOp.Replace;

		expect(doc.selectionState).to.deep.equal({ selected: 3, focused: 2 });
		expect(doc.hoverState).to.equal(5);
		expect(doc.editMode).to.equal(HexDocumentEditOp.Replace);
		expect(events).to.deep.equal([
			["selection", { selected: 3, focused: 2 }],
			["hover", 5],
			["mode", HexDocumentEditOp.Replace],
		]);
	});
});

const expectMissing = async (path: string) => {
	try {
		await fs.stat(path);
	} catch {
		return;
	}
	throw new Error(`Expected ${path} not to exist`);
};
