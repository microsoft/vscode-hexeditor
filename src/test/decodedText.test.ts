/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { decodeAsciiByte } from "../../media/editor/decodedText";

describe("decoded text", () => {
	const decode = (bytes: number[], renderControlCharacters: boolean) =>
		bytes.map(b => decodeAsciiByte(b, renderControlCharacters));

	it("shows printable ASCII, and dots for other bytes", () => {
		expect(decode([0x41, 0x20, 0x7e, 0x00, 0x0a, 0x7f, 0x80, 0xff], false)).to.deep.equal([
			{ text: "A", isSymbol: false },
			{ text: " ", isSymbol: false },
			{ text: "~", isSymbol: false },
			{ text: ".", isSymbol: true },
			{ text: ".", isSymbol: true },
			{ text: ".", isSymbol: true },
			{ text: ".", isSymbol: true },
			{ text: ".", isSymbol: true },
		]);
	});

	it("renders control characters and spaces as control pictures", () => {
		expect(decode([0x00, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x20, 0x7f], true)).to.deep.equal(
			["␀", "␉", "␊", "␍", "␛", "␟", "␣", "␡"].map(text => ({ text, isSymbol: true })),
		);
		expect(decode([0x41, 0x80, 0xff], true)).to.deep.equal([
			{ text: "A", isSymbol: false },
			{ text: ".", isSymbol: true },
			{ text: ".", isSymbol: true },
		]);
	});
});
