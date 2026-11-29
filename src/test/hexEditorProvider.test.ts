/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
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
});
