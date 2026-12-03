/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { DecodedKind, decodeCells } from "../../media/editor/decodedText";

/** Decodes bytes into a list of cells, as `text` for characters and `[text]` for symbols. */
const decode = (encoding: string, bytes: number[], { renderControlCharacters = false } = {}) => {
	const cells = decodeCells(encoding, renderControlCharacters, Uint8Array.from(bytes));
	return Array.from(cells.kinds, (kind, i) =>
		kind === DecodedKind.Symbol ? `[${cells.text[i]}]` : cells.text[i],
	);
};

describe("decoded text", () => {
	it("shows printable ASCII, and dots for other bytes", () => {
		expect(decode("ascii", [0x41, 0x20, 0x7e, 0x00, 0x0a, 0x7f, 0x80, 0xff])).to.deep.equal([
			"A",
			" ",
			"~",
			"[.]",
			"[.]",
			"[.]",
			"[.]",
			"[.]",
		]);
		expect(decode("not an encoding", [0x41, 0xe9])).to.deep.equal(["A", "[.]"]);
	});

	it("renders control characters and spaces as control pictures", () => {
		expect(
			decode("ascii", [0x00, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x20, 0x7f, 0x41, 0x80], {
				renderControlCharacters: true,
			}),
		).to.deep.equal(["[␀]", "[␉]", "[␊]", "[␍]", "[␛]", "[␟]", "[␣]", "[␡]", "A", "[.]"]);
	});

	it("decodes single-byte encodings", () => {
		expect(decode("windows-1252", [0x41, 0x80, 0xe9, 0x81, 0x0a])).to.deep.equal([
			"A",
			"€",
			"é",
			"[.]",
			"[.]",
		]);
		// TextDecoder treats ISO-8859-1 as windows-1252, which has no C1 controls.
		expect(decode("iso-8859-1", [0x80, 0xe9])).to.deep.equal(["[.]", "é"]);
		expect(decode("iso-8859-15", [0xa4])).to.deep.equal(["€"]);
		expect(decode("koi8-r", [0xc1, 0xe1])).to.deep.equal(["а", "А"]);
		expect(decode("ibm437", [0x82, 0xb0, 0xc9])).to.deep.equal(["é", "░", "╔"]);
		// Bytes that windows-1253 doesn't map are invalid.
		expect(decode("windows-1253", [0xc1, 0xaa])).to.deep.equal(["Α", "[\ufffd]"]);
	});

	it("decodes EBCDIC", () => {
		const hello = [0xc8, 0x85, 0x93, 0x93, 0x96, 0x40, 0xe6, 0x96, 0x99, 0x93, 0x84, 0x5a];
		expect(decode("ibm037", hello).join("")).to.equal("Hello World!");
		expect(decode("ibm037", [0x4a, 0xba, 0xbb, 0x9f])).to.deep.equal(["¢", "[", "]", "¤"]);
		expect(decode("ibm500", [0x4a, 0x5a])).to.deep.equal(["[", "]"]);
		expect(decode("ibm1047", [0xad, 0xbd, 0x5f])).to.deep.equal(["[", "]", "^"]);
		expect(decode("ibm1140", [0x9f])).to.deep.equal(["€"]);
		// EBCDIC's line feed and newline
		expect(decode("ibm037", [0x25, 0x15], { renderControlCharacters: true })).to.deep.equal([
			"[␊]",
			"[␤]",
		]);
	});
});
