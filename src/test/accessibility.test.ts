/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDecoratorType } from "../../shared/decorators";
import {
	formatString,
	getCellLabel,
	getGridColumnIndex,
	getGridEntryByte,
	getGridRowCount,
	getGridRowIndex,
} from "../../media/editor/accessibility";

// Strings as the extension host fills them in, with %n% placeholders.
const strings = {
	byteCellLabel: "%1%, offset %2%",
	appendCellLabel: "End of file, offset %1%",
	paddingCellLabel: "Padding",
	insertedCellLabel: "%1%, inserted",
	removedCellLabel: "%1%, removed",
	spaceCharacter: "space",
	nonPrintableCharacter: "non-printable",
};

describe("accessibility", () => {
	describe("formatString", () => {
		it("fills in placeholders in any order", () => {
			expect(formatString("%2% then %1%", "a", 3)).to.equal("3 then a");
		});

		it("leaves placeholders without arguments", () => {
			expect(formatString("%1% of %2%", "a")).to.equal("a of %2%");
		});
	});

	describe("getCellLabel", () => {
		const label = (value: number | undefined, isChar: boolean, decorator?: HexDecoratorType) =>
			getCellLabel(strings, { value, fileOffset: 0x1f, isChar, decorator });

		it("reads hex cells as their value and offset", () => {
			expect(label(0x0a, false)).to.equal("0A, offset 0x1F");
		});

		it("reads decoded text cells as their character", () => {
			expect(label(0x48, true)).to.equal("H, offset 0x1F");
			expect(label(0x20, true)).to.equal("space, offset 0x1F");
		});

		it("reads characters shown as dots by name", () => {
			expect(label(0x00, true)).to.equal("NUL, offset 0x1F");
			expect(label(0x0a, true)).to.equal("LF, offset 0x1F");
			expect(label(0x7f, true)).to.equal("DEL, offset 0x1F");
			expect(label(0x80, true)).to.equal("non-printable, offset 0x1F");
		});

		it("labels the cell that appends bytes", () => {
			expect(label(undefined, false)).to.equal("End of file, offset 0x1F");
		});

		it("says which bytes of a diff were inserted or removed", () => {
			expect(label(0x0a, false, HexDecoratorType.Insert)).to.equal("0A, offset 0x1F, inserted");
			expect(label(0x48, true, HexDecoratorType.Delete)).to.equal("H, offset 0x1F, removed");
		});

		it("labels padding in the diff view, which has no file offset", () => {
			expect(getCellLabel(strings, { value: 0, fileOffset: undefined, isChar: false })).to.equal(
				"Padding",
			);
			expect(label(0, false, HexDecoratorType.Empty)).to.equal("Padding");
		});
	});

	describe("grid position", () => {
		it("counts a row for the cell that appends bytes when the last row is full", () => {
			expect(getGridRowCount(32, 16, false)).to.equal(3);
			expect(getGridRowCount(33, 16, false)).to.equal(3);
			expect(getGridRowCount(0, 16, false)).to.equal(1);
		});

		it("counts only rows with bytes in read-only files", () => {
			expect(getGridRowCount(32, 16, true)).to.equal(2);
			expect(getGridRowCount(33, 16, true)).to.equal(3);
			expect(getGridRowCount(0, 16, true)).to.equal(0);
		});

		it("has an unknown row count when the file size is unknown", () => {
			expect(getGridRowCount(undefined, 16, false)).to.equal(-1);
		});

		it("numbers rows and columns from 1, with decoded text after the hex", () => {
			expect(getGridRowIndex(0, 16)).to.equal(1);
			expect(getGridRowIndex(32, 16)).to.equal(3);
			expect(getGridColumnIndex(33, 16, false)).to.equal(2);
			expect(getGridColumnIndex(33, 16, true)).to.equal(18);
		});
	});

	describe("getGridEntryByte", () => {
		it("focuses the first byte in view", () => {
			expect(getGridEntryByte(160, 1000, false)).to.equal(160);
		});

		it("stays within the file", () => {
			expect(getGridEntryByte(160, 100, false)).to.equal(100);
			expect(getGridEntryByte(160, 100, true)).to.equal(99);
			expect(getGridEntryByte(160, undefined, false)).to.equal(160);
		});

		it("focuses the cell that appends to empty files, unless they're read-only", () => {
			expect(getGridEntryByte(0, 0, false)).to.equal(0);
			expect(getGridEntryByte(0, 0, true)).to.equal(undefined);
		});
	});
});
