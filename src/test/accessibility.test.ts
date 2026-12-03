/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDecoratorType } from "../../shared/decorators";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { SetEditsReason } from "../../shared/protocol";
import {
	formatParts,
	formatString,
	getCellLabel,
	getGridColumnIndex,
	getGridEntryByte,
	getGridRowCount,
	getGridRowIndex,
	getHostEditsAnnouncement,
	getMatchAnnouncement,
	getTypedEditAnnouncement,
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
	oneByte: "1 byte",
	byteCount: "%1% bytes",
	announceInserted: "Inserted %1%",
	announceReplaced: "Replaced %1% with %2%",
	announceUndo: "Undo at offset %1%",
	announceRedo: "Redo at offset %1%",
	announcePasted: "Pasted %1% at offset %2%",
	announceMatch: "%1% of %2%, offset %3%",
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

	it("formatParts puts arguments between the parts of a string", () => {
		const element = { element: true };
		expect(formatParts<unknown>("%1% of %2%", "1", element)).to.deep.equal(["1", " of ", element]);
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

		it("reads the character the encoding decodes the byte to", () => {
			expect(
				getCellLabel(strings, { value: 0xc3, fileOffset: 0x1f, isChar: true, character: "é" }),
			).to.equal("é, offset 0x1F");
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

	it("announces typed bytes", () => {
		expect(
			getTypedEditAnnouncement(strings, { op: HexDocumentEditOp.Insert, value: 0xab }),
		).to.equal("Inserted AB");
		expect(
			getTypedEditAnnouncement(strings, {
				op: HexDocumentEditOp.Replace,
				previous: 1,
				value: 0xab,
			}),
		).to.equal("Replaced 01 with AB");
	});

	it("announces each byte of characters that are several bytes", () => {
		expect(
			getTypedEditAnnouncement(strings, {
				op: HexDocumentEditOp.Replace,
				previous: Uint8Array.of(0x41, 0x42),
				value: Uint8Array.of(0xc3, 0xa9),
			}),
		).to.equal("Replaced 41 42 with C3 A9");
	});

	describe("getHostEditsAnnouncement", () => {
		const typed: HexDocumentEdit = {
			op: HexDocumentEditOp.Replace,
			offset: 3,
			value: new Uint8Array([1]),
			previous: new Uint8Array([0]),
		};
		const pasted: HexDocumentEdit[] = [
			{
				op: HexDocumentEditOp.Replace,
				offset: 0x20,
				value: new Uint8Array([1, 2]),
				previous: new Uint8Array([0, 0]),
			},
			{ op: HexDocumentEditOp.Insert, offset: 0x22, value: new Uint8Array([3, 4, 5]) },
		];

		it("announces the bytes and offset of a paste", () => {
			expect(
				getHostEditsAnnouncement(strings, [typed], [typed, ...pasted], SetEditsReason.Paste),
			).to.equal("Pasted 5 bytes at offset 0x20");
		});

		it("announces where undo and redo changed bytes", () => {
			expect(
				getHostEditsAnnouncement(strings, [typed, ...pasted], [typed], SetEditsReason.Undo),
			).to.equal("Undo at offset 0x20");
			expect(getHostEditsAnnouncement(strings, [], [typed], SetEditsReason.Redo)).to.equal(
				"Redo at offset 0x3",
			);
		});

		it("doesn't announce when no edits were added or removed", () => {
			expect(getHostEditsAnnouncement(strings, [typed], [typed], SetEditsReason.Undo)).to.equal(
				undefined,
			);
			expect(getHostEditsAnnouncement(strings, [typed], [], SetEditsReason.Redo)).to.equal(
				undefined,
			);
		});
	});

	it("announces which match was found where", () => {
		expect(getMatchAnnouncement(strings, 0, 12, 0x1a)).to.equal("1 of 12, offset 0x1A");
	});
});
