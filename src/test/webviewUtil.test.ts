/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { Range } from "../../shared/util/range";
import {
	clamp,
	clsx,
	getAsciiCharacter,
	hexDecode,
	isHexString,
	parseHexDigit,
	withinAnyRange,
} from "../../media/editor/util";

describe("webview util", () => {
	it("parses hex digits in either case", () => {
		expect(Array.from("0123456789abcdef", parseHexDigit)).to.deep.equal(
			Array.from({ length: 16 }, (_, i) => i),
		);
		expect(Array.from("ABCDEF", parseHexDigit)).to.deep.equal([10, 11, 12, 13, 14, 15]);
		expect(["g", "G", "", " ", "x", "0x"].map(parseHexDigit)).to.deep.equal(
			new Array(6).fill(undefined),
		);
	});

	it("validates hex strings", () => {
		expect(isHexString("09afAF")).to.equal(true);
		expect(isHexString("")).to.equal(true);
		expect(isHexString("0x1")).to.equal(false);
		expect(isHexString("aa bb")).to.equal(false);
	});

	it("decodes hex, padding odd lengths and zeroing invalid digits", () => {
		expect(Array.from(hexDecode("00ff10"))).to.deep.equal([0x00, 0xff, 0x10]);
		expect(Array.from(hexDecode("ABc"))).to.deep.equal([0xab, 0xc0]);
		expect(Array.from(hexDecode("zz1"))).to.deep.equal([0x00, 0x10]);
		expect(Array.from(hexDecode(""))).to.deep.equal([]);
	});

	it("only renders printable ASCII characters", () => {
		expect([0, 31, 127, 128, 255].map(getAsciiCharacter)).to.deep.equal(
			new Array(5).fill(undefined),
		);
		expect([32, 65, 126].map(getAsciiCharacter)).to.deep.equal([" ", "A", "~"]);
	});

	it("checks membership in any range", () => {
		const ranges = [new Range(0, 2), new Range(10, 12)];
		expect([0, 1, 2, 9, 11, 12].map(n => withinAnyRange(n, ranges))).to.deep.equal([
			true,
			true,
			false,
			false,
			true,
			false,
		]);
		expect(withinAnyRange(1, [])).to.equal(false);
	});

	it("clamps values", () => {
		expect(clamp(0, 5, 10)).to.equal(5);
		expect(clamp(0, -1, 10)).to.equal(0);
		expect(clamp(0, 11, 10)).to.equal(10);
	});

	it("joins truthy class names", () => {
		expect(clsx("a", false, undefined, "b", null, "")).to.equal("a b");
		expect(clsx(false, null)).to.equal(undefined);
	});
});
