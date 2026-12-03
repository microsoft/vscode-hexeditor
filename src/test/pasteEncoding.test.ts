/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import {
	canDecodePaste,
	decodePaste,
	getDefaultPasteEncoding,
	PasteEncoding,
} from "../../media/editor/pasteEncoding";
import { CopyFormat } from "../../shared/protocol";

describe("paste encoding", () => {
	const decodeHex = (text: string) => Array.from(decodePaste[PasteEncoding.Hex](text));

	it("decodes hex bytes separated by whitespace, as copied by default", () => {
		expect(decodeHex("AA BB CC")).to.deep.equal([0xaa, 0xbb, 0xcc]);
		expect(decodeHex("aabbcc")).to.deep.equal([0xaa, 0xbb, 0xcc]);
		expect(decodeHex(" 0a 0B\r\n\tff ")).to.deep.equal([0x0a, 0x0b, 0xff]);
	});

	it("rejects text that isn't whole hex bytes", () => {
		for (const text of ["", " ", "AAB", "A ABB", "zz", "0xAA", "AA,BB"]) {
			expect(canDecodePaste[PasteEncoding.Hex](text), text).to.equal(false);
			expect(() => decodePaste[PasteEncoding.Hex](text), text).to.throw();
		}
	});

	it("starts with hex when pasting hex bytes into the bytes", () => {
		expect(getDefaultPasteEncoding("AA BB CC", false, CopyFormat.HexOctets)).to.equal(
			PasteEncoding.Hex,
		);
		expect(getDefaultPasteEncoding("aabbcc", false, CopyFormat.Hex)).to.equal(PasteEncoding.Hex);
	});

	it("starts with UTF-8 for other text and for pastes into the decoded text", () => {
		expect(getDefaultPasteEncoding("hello", false, CopyFormat.HexOctets)).to.equal(
			PasteEncoding.Utf8,
		);
		expect(getDefaultPasteEncoding("AA BB", true, CopyFormat.HexOctets)).to.equal(
			PasteEncoding.Utf8,
		);
	});

	it("starts with Base64 when bytes are copied as Base64", () => {
		expect(getDefaultPasteEncoding("qrvM", false, CopyFormat.Base64)).to.equal(
			PasteEncoding.Base64,
		);
		expect(getDefaultPasteEncoding("qrvM", false, CopyFormat.HexOctets)).to.equal(
			PasteEncoding.Utf8,
		);
	});
});
