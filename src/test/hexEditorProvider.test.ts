/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { CopyFormat, MessageType } from "../../shared/protocol";
import { HexDocument } from "../hexDocument";
import { HexEditorProvider } from "../hexEditorProvider";
import { getTestFileAccessor } from "./util";

describe("HexEditorProvider", () => {
	let previousClipboard: string;

	beforeEach(async () => {
		previousClipboard = await vscode.env.clipboard.readText();
	});

	afterEach(async () => {
		await vscode.env.clipboard.writeText(previousClipboard);
	});

	it("copies the selection with its unsaved edits", async () => {
		const document = new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array([0x00, 0x01, 0x02, 0x03])),
				supportsLengthChanges: true,
				isFiniteSize: true,
			}),
			false,
			0,
		);
		document.makeEdits([
			{
				op: HexDocumentEditOp.Replace,
				offset: 1,
				value: new Uint8Array([0xff]),
				previous: new Uint8Array([0x01]),
			},
			{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([0xaa]) },
		]);

		const provider = new HexEditorProvider(undefined!, undefined!, undefined!, undefined!);
		await (provider as any).onMessage(undefined, document, {
			type: MessageType.DoCopy,
			selections: [[0, 5]],
			format: CopyFormat.Hex,
		});

		expect(await vscode.env.clipboard.readText()).to.equal("aa00ff0203");
	});

	it("reads only the copied bytes, at most a page at a time", async () => {
		const contents = new Uint8Array(10_000).map((_, i) => i);
		const readLengths: number[] = [];
		const accessor: FileAccessor = {
			uri: "vscode-test:/memory",
			pageSize: 4 * 1024,
			watch: () => new vscode.Disposable(() => {}),
			getSize: async () => undefined,
			read: async (offset, target) => {
				readLengths.push(target.length);
				const bytes = contents.subarray(offset, offset + target.length);
				target.set(bytes);
				return bytes.length;
			},
			writeBulk: async () => {},
			writeStream: async () => {},
			dispose: () => {},
		};
		const document = new HexDocument(
			new HexDocumentModel({ accessor, supportsLengthChanges: true, isFiniteSize: false }),
			false,
			0,
		);

		const provider = new HexEditorProvider(undefined!, undefined!, undefined!, undefined!);
		await (provider as any).onMessage(undefined, document, {
			type: MessageType.DoCopy,
			selections: [[1, 2]],
			format: CopyFormat.Hex,
		});
		const singleByteClipboard = await vscode.env.clipboard.readText();
		const singleByteReads = readLengths.splice(0);

		await (provider as any).onMessage(undefined, document, {
			type: MessageType.DoCopy,
			selections: [[0, 9_000]],
			format: CopyFormat.Hex,
		});
		const largeClipboard = await vscode.env.clipboard.readText();

		expect({
			singleByteClipboard,
			singleByteReads,
			largestRead: Math.max(...readLengths),
			largeClipboardIsExact:
				largeClipboard === Buffer.from(contents.subarray(0, 9_000)).toString("hex"),
		}).to.deep.equal({
			singleByteClipboard: "01",
			singleByteReads: [1],
			largestRead: 4 * 1024,
			largeClipboardIsExact: true,
		});
	});
});
