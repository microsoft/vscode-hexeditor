/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { DecodedKind, decodeCells, encodeCharacter } from "../../media/editor/decodedText";

/** Decodes bytes into a list of cells, as `text` for characters, `[text]` for symbols, and `-` for continuation bytes. */
const decode = (
	encoding: string,
	bytes: number[] | Uint8Array,
	{ renderControlCharacters = false, start = 0, end = bytes.length, offset = 0 } = {},
) => {
	const cells = decodeCells(
		encoding,
		renderControlCharacters,
		Uint8Array.from(bytes),
		start,
		end,
		offset,
	);
	return Array.from(cells.kinds, (kind, i) =>
		kind === DecodedKind.Continuation
			? "-"
			: kind === DecodedKind.Symbol
				? `[${cells.text[i]}]`
				: cells.text[i],
	);
};

const utf8 = (text: string) => Array.from(new TextEncoder().encode(text));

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

	it("shows UTF-8 characters at their first byte", () => {
		expect(decode("utf-8", utf8("aé€😀"))).to.deep.equal([
			"a",
			"é",
			"-",
			"€",
			"-",
			"-",
			"😀",
			"-",
			"-",
			"-",
		]);
		expect(decode("utf-8", utf8("Καλη"))).to.deep.equal(["Κ", "-", "α", "-", "λ", "-", "η", "-"]);
		expect(decode("utf-8", utf8("日本"))).to.deep.equal(["日", "-", "-", "本", "-", "-"]);
		// Combining marks are shown on a dotted circle.
		expect(decode("utf-8", utf8("e\u0301"))).to.deep.equal(["e", "\u25cc\u0301", "-"]);
	});

	it("shows invalid UTF-8 like TextDecoder replaces it", () => {
		// A lone continuation byte, an overlong encoding, a truncated sequence
		// followed by ASCII, a surrogate, and bytes that never appear in UTF-8.
		const bytes = [0x80, 0xc0, 0xaf, 0xe3, 0x81, 0x41, 0xed, 0xa0, 0x80, 0xf5, 0xff, 0xe3, 0x81];
		const cells = decode("utf-8", bytes);
		expect(cells).to.deep.equal([
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"-",
			"A",
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"[\ufffd]",
			"-",
		]);
		const replaced = new TextDecoder().decode(Uint8Array.from(bytes));
		expect(cells.filter(c => c !== "-").join("")).to.equal(
			Array.from(replaced, c => (c === "\ufffd" ? "[\ufffd]" : c)).join(""),
		);
	});

	it("finds UTF-8 characters that cross the edges of a range", () => {
		const bytes = utf8("ab€cd😀");
		// The range starts in the middle of €, and ends in the middle of 😀.
		expect(decode("utf-8", bytes, { start: 3, end: 8 })).to.deep.equal(["-", "-", "c", "d", "😀"]);
		// Without the bytes after the range, 😀 is cut off.
		expect(decode("utf-8", bytes.slice(0, 8), { start: 3 })).to.deep.equal([
			"-",
			"-",
			"c",
			"d",
			"[\ufffd]",
		]);
	});

	it("decodes UTF-16 code units at even offsets", () => {
		const le = [0x48, 0x00, 0x3d, 0xd8, 0x00, 0xde, 0xe5, 0x65];
		expect(decode("utf-16le", le)).to.deep.equal(["H", "-", "😀", "-", "-", "-", "日", "-"]);
		const be = [0x00, 0x48, 0xd8, 0x3d, 0xde, 0x00];
		expect(decode("utf-16be", be)).to.deep.equal(["H", "-", "😀", "-", "-", "-"]);
		// A range that starts at an odd offset starts in the middle of a code unit.
		expect(decode("utf-16le", le, { start: 1, end: 7 })).to.deep.equal([
			"-",
			"😀",
			"-",
			"-",
			"-",
			"日",
		]);
		// Lone surrogates and a trailing odd byte are invalid.
		expect(decode("utf-16le", [0x00, 0xdc, 0x3d, 0xd8, 0x41, 0x00, 0x41])).to.deep.equal([
			"[\ufffd]",
			"-",
			"[\ufffd]",
			"-",
			"A",
			"-",
			"[\ufffd]",
		]);
	});

	it("decodes Japanese, Chinese and Korean encodings", () => {
		// "日本" and a half-width katakana
		expect(decode("shift_jis", [0x93, 0xfa, 0x96, 0x7b, 0x41, 0xb1])).to.deep.equal([
			"日",
			"-",
			"本",
			"-",
			"A",
			"ｱ",
		]);
		expect(decode("euc-jp", [0xc6, 0xfc, 0xcb, 0xdc, 0x8e, 0xb1])).to.deep.equal([
			"日",
			"-",
			"本",
			"-",
			"ｱ",
			"-",
		]);
		// GB18030 has characters of two and four bytes, and the last character is cut off.
		expect(decode("gb18030", [0xd6, 0xd0, 0x94, 0x39, 0xfc, 0x36, 0xb1])).to.deep.equal([
			"中",
			"-",
			"😀",
			"-",
			"-",
			"-",
			"[\ufffd]",
		]);
		// The 3-byte JIS X 0212 characters of EUC-JP
		expect(decode("euc-jp", [0x8f, 0xab, 0xb1])).to.deep.equal(["é", "-", "-"]);
		expect(decode("big5", [0xa4, 0xa4, 0x41])).to.deep.equal(["中", "-", "A"]);
		expect(decode("euc-kr", [0xc7, 0xd1, 0x41])).to.deep.equal(["한", "-", "A"]);
		// A second byte that can't follow the first one makes the first invalid.
		expect(decode("shift_jis", [0x93, 0x20])).to.deep.equal(["[\ufffd]", " "]);
	});

	it("finds Shift_JIS characters that cross into a range after a byte that can't be part of one", () => {
		// "A日本" where the range starts at the second byte of 日
		const bytes = [0x41, 0x93, 0xfa, 0x96, 0x7b];
		expect(decode("shift_jis", bytes, { start: 2 })).to.deep.equal(["-", "本", "-"]);
	});

	it("encodes typed characters in the encoding", () => {
		const encode = (encoding: string, char: string) =>
			Array.from(encodeCharacter(encoding, char) ?? []);
		expect(encode("ascii", "A")).to.deep.equal([0x41]);
		// Like the editor always has, other characters enter their code as a byte.
		expect(encode("ascii", "é")).to.deep.equal([0xe9]);
		expect(encode("ibm037", "A")).to.deep.equal([0xc1]);
		expect(encode("ibm037", " ")).to.deep.equal([0x40]);
		expect(encode("windows-1252", "€")).to.deep.equal([0x80]);
		expect(encode("koi8-r", "ж")).to.deep.equal([0xd6]);
		expect(encode("utf-8", "é")).to.deep.equal([0xc3, 0xa9]);
		expect(encode("utf-16le", "😀")).to.deep.equal([0x3d, 0xd8, 0x00, 0xde]);
		expect(encode("utf-16be", "A")).to.deep.equal([0x00, 0x41]);
		expect(encode("shift_jis", "A")).to.deep.equal([0x41]);
		// Characters that the encoding doesn't have, and keys that aren't characters
		expect(encodeCharacter("shift_jis", "日")).to.equal(undefined);
		expect(encodeCharacter("windows-1252", "日")).to.equal(undefined);
		expect(encodeCharacter("utf-8", "Enter")).to.equal(undefined);
	});
});
