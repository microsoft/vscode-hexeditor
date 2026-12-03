/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { CopyFormat } from "../../shared/protocol";
import { copyAsFormatters } from "../copyAs";

describe("copyAs", () => {
	const bytes = new Uint8Array([0x00, 0x0f, 0xab, 0xff, 0x41, 0x42, 0x0a, 0x7f, 0x80]);
	const eol = process.platform === "win32" ? "\r\n" : "\n";
	const format = (f: CopyFormat, buffer = bytes, filename = "data") =>
		copyAsFormatters[f](buffer, filename);

	it("formats hex octets as uppercase, space-separated pairs", () => {
		expect(format(CopyFormat.HexOctets)).to.equal("00 0F AB FF 41 42 0A 7F 80");
	});

	it("formats hex as a lowercase string without separators", () => {
		expect(format(CopyFormat.Hex)).to.equal("000fabff41420a7f80");
	});

	it("formats literals as \\x escapes", () => {
		expect(format(CopyFormat.Literal)).to.equal("\\x00\\x0f\\xab\\xff\\x41\\x42\\x0a\\x7f\\x80");
	});

	it("decodes UTF-8 text, replacing invalid sequences", () => {
		expect(format(CopyFormat.Utf8, new TextEncoder().encode("héllo ✓"))).to.equal("héllo ✓");
		expect(format(CopyFormat.Utf8, new Uint8Array([0x41, 0xff, 0x42]))).to.equal("A\ufffdB");
	});

	it("formats a C array, eight bytes per line", () => {
		expect(format(CopyFormat.C)).to.equal(
			[
				"unsigned char data[9] =",
				"{",
				"\t0x00, 0x0f, 0xab, 0xff, 0x41, 0x42, 0x0a, 0x7f, ",
				"\t0x80, ",
				"};",
				"",
			].join(eol),
		);
	});

	it("formats a Go byte slice", () => {
		expect(format(CopyFormat.Go)).to.equal(
			[
				"// data (9 bytes)",
				"var data = []byte{",
				"\t0x00, 0x0f, 0xab, 0xff, 0x41, 0x42, 0x0a, 0x7f, ",
				"\t0x80, ",
				"}",
				"",
			].join(eol),
		);
	});

	it("formats a Java byte array", () => {
		expect(format(CopyFormat.Java)).to.equal(
			[
				"byte data[] =",
				"{",
				"\t0x00, 0x0f, 0xab, 0xff, 0x41, 0x42, 0x0a, 0x7f, ",
				"\t0x80, ",
				"};",
				"",
			].join(eol),
		);
	});

	it("formats JSON as an array of byte values", () => {
		expect(format(CopyFormat.JSON)).to.equal("[0,15,171,255,65,66,10,127,128]");
		expect(JSON.parse(format(CopyFormat.JSON))).to.deep.equal(Array.from(bytes));
	});

	it("formats base64", () => {
		expect(format(CopyFormat.Base64)).to.equal("AA+r/0FCCn+A");
		expect(format(CopyFormat.Base64, new TextEncoder().encode("hello"))).to.equal("aGVsbG8=");
	});

	describe("hex dump", () => {
		// The expected dumps are what `hexdump -C -v [-s <offset> -n <length>]` prints.
		const hello = new TextEncoder().encode("Hello, World!\n\x00\x01\x02\x03");

		it("formats lines of offsets, two groups of 8 bytes, and ASCII, like hexdump -C", () => {
			expect(format(CopyFormat.HexDump, hello)).to.equal(
				[
					"00000000  48 65 6c 6c 6f 2c 20 57  6f 72 6c 64 21 0a 00 01  |Hello, World!...|",
					"00000010  02 03                                             |..|",
					"00000012",
					"",
				].join(eol),
			);
			expect(format(CopyFormat.HexDump, hello.subarray(0, 16))).to.equal(
				[
					"00000000  48 65 6c 6c 6f 2c 20 57  6f 72 6c 64 21 0a 00 01  |Hello, World!...|",
					"00000010",
					"",
				].join(eol),
			);
			expect(format(CopyFormat.HexDump, hello.subarray(0, 9))).to.equal(
				[
					"00000000  48 65 6c 6c 6f 2c 20 57  6f                       |Hello, Wo|",
					"00000009",
					"",
				].join(eol),
			);
		});

		it("starts at the offset of the copied bytes", () => {
			expect(
				copyAsFormatters[CopyFormat.HexDump](hello.subarray(3), "data", [
					{ offset: 3, length: 15 },
				]),
			).to.equal(
				[
					"00000003  6c 6f 2c 20 57 6f 72 6c  64 21 0a 00 01 02 03     |lo, World!.....|",
					"00000012",
					"",
				].join(eol),
			);
		});

		it("formats each range of a multi-range selection as its own block", () => {
			const buffer = new Uint8Array([0x41, 0x42, 0x7f, 0x80, 0x20]);
			expect(
				copyAsFormatters[CopyFormat.HexDump](buffer, "data", [
					{ offset: 0x10, length: 2 },
					{ offset: 0x1000, length: 3 },
				]),
			).to.equal(
				[
					"00000010  41 42                                             |AB|",
					"00000012",
					"",
					"00001000  7f 80 20                                          |.. |",
					"00001003",
					"",
				].join(eol),
			);
		});
	});

	it("handles an empty selection in every format", () => {
		const empty = new Uint8Array();
		expect(format(CopyFormat.HexOctets, empty)).to.equal("");
		expect(format(CopyFormat.Hex, empty)).to.equal("");
		expect(format(CopyFormat.Literal, empty)).to.equal("");
		expect(format(CopyFormat.Utf8, empty)).to.equal("");
		expect(format(CopyFormat.Base64, empty)).to.equal("");
		expect(format(CopyFormat.JSON, empty)).to.equal("[]");
		expect(format(CopyFormat.HexDump, empty)).to.equal("");
		expect(format(CopyFormat.C, empty)).to.equal(
			["unsigned char data[0] =", "{", "};", ""].join(eol),
		);
		expect(format(CopyFormat.Go, empty)).to.equal(
			["// data (0 bytes)", "var data = []byte{", "}", ""].join(eol),
		);
		expect(format(CopyFormat.Java, empty)).to.equal(["byte data[] =", "{", "};", ""].join(eol));
	});
});
