/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { FileAccessor } from "../../shared/fileAccessor";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { HexDocument } from "../hexDocument";
import { findNextNonZeroByte, findPreviousNonZeroByte } from "../nonZeroByte";
import { getTestFileAccessor } from "./util";

describe("non-zero byte search", () => {
	// Larger than a read chunk, so the searches have to cross chunk boundaries.
	const size = 300 * 1024;

	const makeDocument = async (nonZero: number[]) => {
		const content = new Uint8Array(size);
		for (const offset of nonZero) {
			content[offset] = 0xff;
		}
		return new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(content),
				isFiniteSize: true,
				supportsLengthChanges: true,
			}),
			false,
			0,
		);
	};

	it("finds the next non-zero byte, including the starting byte", async () => {
		const document = await makeDocument([10, 200_000]);
		expect(await findNextNonZeroByte(document, 0)).to.equal(10);
		expect(await findNextNonZeroByte(document, 10)).to.equal(10);
		expect(await findNextNonZeroByte(document, 11)).to.equal(200_000);
	});

	it("finds the previous non-zero byte, including the starting byte", async () => {
		const document = await makeDocument([10, 200_000]);
		expect(await findPreviousNonZeroByte(document, size - 1)).to.equal(200_000);
		expect(await findPreviousNonZeroByte(document, 200_000)).to.equal(200_000);
		expect(await findPreviousNonZeroByte(document, 199_999)).to.equal(10);
	});

	it("returns undefined when only zeros remain", async () => {
		const document = await makeDocument([10]);
		expect(await findNextNonZeroByte(document, 11)).to.equal(undefined);
		expect(await findPreviousNonZeroByte(document, 9)).to.equal(undefined);
		expect(await findPreviousNonZeroByte(document, -1)).to.equal(undefined);
	});

	it("includes unsaved edits", async () => {
		const document = await makeDocument([10]);
		document.makeEdits([
			{
				op: HexDocumentEditOp.Replace,
				offset: 10,
				previous: new Uint8Array([0xff]),
				value: new Uint8Array([0]),
			},
			{ op: HexDocumentEditOp.Insert, offset: 150_000, value: new Uint8Array([1]) },
		]);
		expect(await findNextNonZeroByte(document, 0)).to.equal(150_000);
		expect(await findPreviousNonZeroByte(document, size)).to.equal(150_000);
	});

	it("reads no more than a page at a time (#559)", async () => {
		const readSizes: number[] = [];
		const content = new Uint8Array(64 * 1024);
		content[40_000] = 1;
		// Simulates debug memory, which prefers small pages
		const accessor: FileAccessor = {
			uri: "vscode-debug-memory:/session/ref/memory.bin",
			pageSize: 4096,
			supportsIncremetalAccess: true,
			watch: () => new vscode.Disposable(() => {}),
			getSize: async () => content.length,
			read: async (offset, target) => {
				readSizes.push(target.byteLength);
				const bytes = content.subarray(offset, offset + target.byteLength);
				target.set(bytes);
				return bytes.length;
			},
			writeBulk: async () => {},
			writeStream: async () => {},
			dispose: () => {},
		};
		const document = new HexDocument(
			new HexDocumentModel({ accessor, isFiniteSize: true, supportsLengthChanges: false }),
			false,
			0,
		);

		expect(await findNextNonZeroByte(document, 0)).to.equal(40_000);
		expect(await findPreviousNonZeroByte(document, content.length - 1)).to.equal(40_000);
		expect(Math.max(...readSizes)).to.be.at.most(4096);
		document.dispose();
	});
});
