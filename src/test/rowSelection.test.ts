/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getRowSelectionRange } from "../../media/editor/rowSelection";
import { Range } from "../../shared/util/range";

describe("getRowSelectionRange", () => {
	const rowsFrom = (anchor: number, fileSize = 100) => ({ anchor, columnWidth: 16, fileSize });

	it("selects the whole row containing the anchor", () => {
		expect(getRowSelectionRange(rowsFrom(20), 20)).to.deep.equal(new Range(16, 32));
	});

	it("selects every row between the anchor and the target, in either direction", () => {
		expect(getRowSelectionRange(rowsFrom(20), 50)).to.deep.equal(new Range(16, 64));
		expect(getRowSelectionRange(rowsFrom(50), 20)).to.deep.equal(new Range(16, 64));
	});

	it("clamps the last row to the end of the file", () => {
		expect(getRowSelectionRange(rowsFrom(20), 99)).to.deep.equal(new Range(16, 100));
		expect(getRowSelectionRange(rowsFrom(20), 100)).to.deep.equal(new Range(16, 100));
	});

	it("is empty for the row after the end of the file", () => {
		expect(getRowSelectionRange(rowsFrom(96, 96), 96)).to.equal(undefined);
	});
});
