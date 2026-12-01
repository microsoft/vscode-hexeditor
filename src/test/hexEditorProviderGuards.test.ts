/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { FromWebviewMessage, MessageType, PasteMode } from "../../shared/protocol";
import { serializeEdits } from "../../shared/serialization";
import { HexDocument } from "../hexDocument";
import { HexEditorProvider } from "../hexEditorProvider";

describe("HexEditorProvider guards", () => {
	const createDocument = (isReadonly: boolean) => {
		const contents = new Uint8Array([1, 2, 3, 4]);
		const accessor: FileAccessor = {
			uri: "file:///test.bin",
			isReadonly,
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
			new HexDocumentModel({ accessor, isFiniteSize: true, supportsLengthChanges: true }),
			false,
			0,
		);
	};

	const createProvider = () => {
		const provider = new HexEditorProvider({} as any, {} as any, {} as any, {} as any);
		const changes: unknown[] = [];
		provider.onDidChangeCustomDocument(e => changes.push(e));
		const send = (document: HexDocument, message: FromWebviewMessage) =>
			(provider as any).onMessage({ sendEvent: () => undefined }, document, message);
		return { provider, changes, send };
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

	it("applies edits for writable documents", async () => {
		const document = createDocument(false);
		const { changes, send } = createProvider();
		for (const message of editMessages) {
			await send(document, message);
		}

		expect(document.edits).to.have.lengthOf(3);
		expect(changes).to.have.lengthOf(3);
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
