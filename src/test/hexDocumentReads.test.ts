/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { HexDocument } from "../hexDocument";

describe("HexDocument reads", () => {
	it("reads only the requested bytes with edits (#559)", async () => {
		const readSizes: number[] = [];
		// Simulates debug memory, which has an unbounded size and small preferred pages
		const accessor: FileAccessor = {
			uri: "vscode-debug-memory:/session/ref/memory.bin",
			pageSize: 4096,
			supportsIncremetalAccess: true,
			watch: () => new vscode.Disposable(() => {}),
			getSize: async () => undefined,
			read: async (offset, target) => {
				readSizes.push(target.byteLength);
				for (let i = 0; i < target.byteLength; i++) {
					target[i] = (offset + i) & 0xff;
				}
				return target.byteLength;
			},
			writeBulk: async () => {},
			writeStream: async () => {},
			dispose: () => {},
		};
		const model = new HexDocumentModel({
			accessor,
			isFiniteSize: false,
			supportsLengthChanges: false,
		});
		const document = new HexDocument(model, false, 0);
		model.makeEdits([
			{
				op: HexDocumentEditOp.Replace,
				offset: 18,
				value: new Uint8Array([0xff]),
				previous: new Uint8Array([18]),
			},
		]);

		expect([...(await document.readBufferWithEdits(16, 8))]).to.deep.equal([
			16, 17, 0xff, 19, 20, 21, 22, 23,
		]);
		expect(Math.max(...readSizes)).to.be.at.most(8);

		document.dispose();
	});
});
