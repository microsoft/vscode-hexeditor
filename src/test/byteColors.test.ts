/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getByteColorGroup } from "../../media/editor/byteColors";
import { ByteColors } from "../../shared/protocol";

describe("byte colors", () => {
	const groups = (byteColors: ByteColors, bytes: number[]) =>
		bytes.map(b => getByteColorGroup(byteColors, b));

	it("doesn't color bytes by default or for unknown settings", () => {
		expect(groups(ByteColors.None, [0x00, 0x41, 0xff])).to.deep.equal([
			undefined,
			undefined,
			undefined,
		]);
		expect(groups("rainbowLight" as ByteColors, [0x00, 0x41])).to.deep.equal([
			undefined,
			undefined,
		]);
	});

	it("only dims zeros", () => {
		expect(groups(ByteColors.DimZeros, [0x00, 0x01, 0x20, 0xff])).to.deep.equal([
			"zero",
			undefined,
			undefined,
			undefined,
		]);
	});

	it("colors bytes by category", () => {
		expect(
			groups(ByteColors.Categories, [0x00, 0x01, 0x09, 0x20, 0x21, 0x41, 0x7e, 0x7f, 0x80, 0xff]),
		).to.deep.equal([
			"zero",
			"ascii-other",
			"ascii-other",
			"ascii-other",
			"ascii-printable",
			"ascii-printable",
			"ascii-printable",
			"ascii-other",
			"non-ascii",
			"non-ascii",
		]);
	});

	it("colors bytes by their first hex digit", () => {
		expect(
			groups(ByteColors.Rainbow, [0x00, 0x01, 0x0f, 0x10, 0x7f, 0x80, 0x9a, 0xf0, 0xfe, 0xff]),
		).to.deep.equal([
			"zero",
			"nibble-0",
			"nibble-0",
			"nibble-1",
			"nibble-7",
			"nibble-8",
			"nibble-9",
			"nibble-f",
			"nibble-f",
			"ff",
		]);
	});
});
