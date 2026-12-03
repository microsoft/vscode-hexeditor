/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { deserializeEdits, serializeEdits } from "../../shared/serialization";

describe("serialization", () => {
	it("stores identical buffers once", () => {
		const a = new Uint8Array([1, 2, 3]);
		const edits: HexDocumentEdit[] = [
			{ op: HexDocumentEditOp.Insert, offset: 0, value: a },
			{ op: HexDocumentEditOp.Delete, offset: 5, previous: new Uint8Array([1, 2, 3]) },
			{ op: HexDocumentEditOp.Replace, offset: 9, value: a, previous: new Uint8Array([4]) },
		];
		const serialized = serializeEdits(edits);
		expect(Array.from(serialized.data)).to.deep.equal([1, 2, 3, 4]);
		expect(deserializeEdits(serialized)).to.deep.equal(edits);
	});

	it("gives each deserialized edit its own copy of shared data", () => {
		const shared = new Uint8Array([7, 7]);
		const [first, second] = deserializeEdits(
			serializeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 0, value: shared },
				{ op: HexDocumentEditOp.Insert, offset: 4, value: shared },
			]),
		) as { value: Uint8Array }[];
		first.value[0] = 0;
		expect(Array.from(second.value)).to.deep.equal([7, 7]);
		expect(Array.from(shared)).to.deep.equal([7, 7]);
	});

	it("round trips empty buffers and empty edit lists", () => {
		const edits: HexDocumentEdit[] = [
			{ op: HexDocumentEditOp.Delete, offset: 3, previous: new Uint8Array() },
			{
				op: HexDocumentEditOp.Replace,
				offset: 3,
				value: new Uint8Array(),
				previous: new Uint8Array(),
			},
		];
		expect(deserializeEdits(serializeEdits(edits))).to.deep.equal(edits);

		const empty = serializeEdits([]);
		expect(empty.data.length).to.equal(0);
		expect(deserializeEdits(empty)).to.deep.equal([]);
	});

	it("survives a structured clone, as when posted to the webview", () => {
		const edits: HexDocumentEdit[] = [
			{ op: HexDocumentEditOp.Insert, offset: 1, value: new Uint8Array([0xff, 0x00]) },
			{
				op: HexDocumentEditOp.Replace,
				offset: 0,
				value: new Uint8Array([9]),
				previous: new Uint8Array([0xff]),
			},
		];
		expect(deserializeEdits(structuredClone(serializeEdits(edits)))).to.deep.equal(edits);
	});
});
