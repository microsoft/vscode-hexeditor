/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import {
	CopyFormat,
	FromWebviewMessage,
	MessageType,
	PasteMode,
	ToWebviewMessage,
} from "../../shared/protocol";
import { serializeEdits } from "../../shared/serialization";
import { HexDocument } from "../hexDocument";
import { HexEditorProvider } from "../hexEditorProvider";

describe("HexEditorProvider guards", () => {
	const createDocument = (isReadonly: boolean, supportsLengthChanges = true) => {
		const contents = new Uint8Array([1, 2, 3, 4]);
		const accessor: FileAccessor = {
			uri: "file:///test.bin",
			isReadonly,
			supportsLengthChanges,
			pageSize: 1024,
			watch: () => new vscode.Disposable(() => undefined),
			getSize: async () => contents.length,
			read: async (offset, target) => {
				const data = contents.subarray(offset, offset + target.length);
				target.set(data);
				return data.length;
			},
			writeBulk: async () => undefined,
			writeStream: async () => undefined,
			dispose: () => undefined,
		};
		return new HexDocument(
			new HexDocumentModel({ accessor, isFiniteSize: true, supportsLengthChanges }),
			false,
			0,
		);
	};

	const createProvider = () => {
		const provider = new HexEditorProvider({} as any, {} as any, {} as any, {} as any);
		const changes: unknown[] = [];
		provider.onDidChangeCustomDocument(e => changes.push(e));
		const sent: ToWebviewMessage[] = [];
		const messaging = { sendEvent: (m: ToWebviewMessage) => sent.push(m) };
		const send = (document: HexDocument, message: FromWebviewMessage) =>
			(provider as any).onMessage(messaging, document, message);
		return { provider, changes, send, sent };
	};

	const editMessages: FromWebviewMessage[] = [
		{ type: MessageType.RequestDeletes, deletes: [{ start: 0, end: 2 }] },
		{
			type: MessageType.MakeEdits,
			edits: serializeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([9]) },
			]),
		},
		{ type: MessageType.DoPaste, offset: 0, data: new Uint8Array([9]), mode: PasteMode.Insert },
	];

	it("ignores edits for read-only documents", async () => {
		const document = createDocument(true);
		const { changes, send } = createProvider();
		for (const message of editMessages) {
			await send(document, message);
		}

		expect(document.edits).to.have.lengthOf(0);
		expect(changes).to.have.lengthOf(0);
	});

	it("doesn't paste copied bytes into read-only documents", async () => {
		const { changes, send } = createProvider();
		const previousClipboard = await vscode.env.clipboard.readText();
		let reply: unknown;
		const document = createDocument(true);
		try {
			await send(createDocument(false), {
				type: MessageType.DoCopy,
				selections: [[0, 2]],
				format: CopyFormat.HexOctets,
			});
			reply = await send(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text: "01 02",
				intoDecodedText: false,
				copyType: CopyFormat.HexOctets,
				mode: PasteMode.Insert,
			});
		} finally {
			await vscode.env.clipboard.writeText(previousClipboard);
		}

		expect(reply).to.equal(undefined);
		expect(document.edits).to.have.lengthOf(0);
		expect(changes).to.have.lengthOf(0);
	});

	it("applies edits for writable documents", async () => {
		const document = createDocument(false);
		const { changes, send } = createProvider();
		for (const message of editMessages) {
			await send(document, message);
		}

		expect(document.edits).to.have.lengthOf(3);
		expect(changes).to.have.lengthOf(3);
	});

	it("ignores messages with invalid offsets", async () => {
		const document = createDocument(false);
		const { changes, send } = createProvider();
		const invalid: FromWebviewMessage[] = [
			{ type: MessageType.ReadRangeRequest, offset: -1, bytes: 4 },
			{ type: MessageType.ReadRangeRequest, offset: 0, bytes: 1e12 },
			{ type: MessageType.ReadRangeRequest, offset: 0.5, bytes: 4 },
			{ type: MessageType.RequestDeletes, deletes: [{ start: 3, end: 1 }] },
			{ type: MessageType.DoPaste, offset: -1, data: new Uint8Array([9]), mode: PasteMode.Insert },
			{
				type: MessageType.RequestPaste,
				offset: -1,
				text: "09",
				intoDecodedText: false,
				copyType: CopyFormat.HexOctets,
				mode: PasteMode.Insert,
			},
			{
				type: MessageType.MakeEdits,
				edits: serializeEdits([
					{ op: HexDocumentEditOp.Insert, offset: -1, value: new Uint8Array([9]) },
				]),
			},
		];
		for (const message of invalid) {
			expect(await send(document, message)).to.equal(undefined);
		}
		expect(document.edits).to.have.lengthOf(0);
		expect(changes).to.have.lengthOf(0);

		// pages can be a bit larger than the page size
		const page = await send(document, {
			type: MessageType.ReadRangeRequest,
			offset: 0,
			bytes: 1030,
		});
		expect(new Uint8Array(page.data)).to.deep.equal(new Uint8Array([1, 2, 3, 4]));
	});

	describe("documents that can't change length", () => {
		it("stay in replace mode", () => {
			const document = createDocument(false, false);
			const modes: unknown[] = [];
			document.onDidChangeEditMode(m => modes.push(m));
			expect(document.editMode).to.equal(HexDocumentEditOp.Replace);
			document.editMode = HexDocumentEditOp.Insert;
			expect(document.editMode).to.equal(HexDocumentEditOp.Replace);
			expect(modes).to.deep.equal([]);
		});

		it("ignore inserts and deletes, undoing them in the webview", async () => {
			const document = createDocument(false, false);
			const { changes, send, sent } = createProvider();
			for (const message of editMessages) {
				await send(document, message);
			}

			expect(document.edits).to.have.lengthOf(0);
			expect(changes).to.have.lengthOf(0);
			expect(sent).to.deep.equal([{ type: MessageType.SetEdits, edits: serializeEdits([]) }]);
		});

		it("apply replacements, without growing the document when pasting", async () => {
			const document = createDocument(false, false);
			const { changes, send } = createProvider();
			await send(document, {
				type: MessageType.MakeEdits,
				edits: serializeEdits([
					{
						op: HexDocumentEditOp.Replace,
						offset: 0,
						value: new Uint8Array([9]),
						previous: new Uint8Array([1]),
					},
				]),
			});
			await send(document, {
				type: MessageType.DoPaste,
				offset: 2,
				data: new Uint8Array([7, 8, 9]),
				mode: PasteMode.Replace,
			});

			expect(changes).to.have.lengthOf(2);
			expect(Array.from(await document.readBufferWithEdits(0, 10))).to.deep.equal([9, 2, 7, 8]);
			expect(document.edits.every(e => e.op === HexDocumentEditOp.Replace)).to.equal(true);
		});
	});

	it("only persists editor settings that changed", async () => {
		const config = () => vscode.workspace.getConfiguration("hexeditor");
		const { provider } = createProvider();
		const current = (provider as any).readEditorSettings();
		try {
			await (provider as any).writeEditorSettings({
				...current,
				columnWidth: current.columnWidth + 1,
			});
			expect(config().inspect("columnWidth")?.globalValue).to.equal(current.columnWidth + 1);
			for (const key of Object.keys(current).filter(k => k !== "columnWidth")) {
				expect(config().inspect(key)?.globalValue, key).to.equal(undefined);
			}
		} finally {
			for (const key of Object.keys(current)) {
				await config().update(key, undefined, vscode.ConfigurationTarget.Global);
			}
		}
	});
});
