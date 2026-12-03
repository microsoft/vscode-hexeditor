/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getInspectableTypes, inspectableTypes } from "../../media/editor/dataInspectorProperties";

describe("data inspector types", () => {
	const convert = (label: string, bytes: number[], littleEndian = true) => {
		const type = inspectableTypes.find(t => t.label === label);
		if (!type) {
			throw new Error(`no inspectable type ${label}`);
		}
		return type.convert(new DataView(new Uint8Array(bytes).buffer), littleEndian);
	};

	it("shows binary and octal", () => {
		expect(convert("binary", [0b101])).to.equal("00000101");
		expect(convert("octal", [0o17])).to.equal("017");
		expect(convert("octal", [0xff])).to.equal("377");
	});

	it("decodes 8, 16 and 32 bit integers", () => {
		expect(convert("uint8", [200])).to.equal("200");
		expect(convert("int8", [200])).to.equal("-56");
		expect(convert("uint16", [0x34, 0x12])).to.equal("4660");
		expect(convert("uint16", [0x34, 0x12], false)).to.equal("13330");
		expect(convert("int16", [0xff, 0xff])).to.equal("-1");
		expect(convert("uint32", [0xff, 0xff, 0xff, 0xff])).to.equal("4294967295");
		expect(convert("int32", [0x00, 0x00, 0x00, 0x80])).to.equal("-2147483648");
		expect(convert("int32", [0x00, 0x00, 0x00, 0x80], false)).to.equal("128");
	});

	it("decodes 24 bit integers in both byte orders", () => {
		expect(convert("uint24", [0x01, 0x02, 0x03])).to.equal("197121");
		expect(convert("uint24", [0x01, 0x02, 0x03], false)).to.equal("66051");
		expect(convert("int24", [0xff, 0xff, 0xff])).to.equal("-1");
		expect(convert("int24", [0x00, 0x00, 0x80])).to.equal("-8388608");
		expect(convert("int24", [0x7f, 0xff, 0xff], false)).to.equal("8388607");
	});

	it("decodes 64 bit integers without losing precision", () => {
		expect(convert("uint64", [1, 0, 0, 0, 0, 0, 0, 0])).to.equal("1");
		expect(convert("uint64", [1, 0, 0, 0, 0, 0, 0, 0], false)).to.equal("72057594037927936");
		expect(convert("uint64", [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])).to.equal(
			"18446744073709551615",
		);
		expect(convert("int64", [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])).to.equal("-1");
	});

	it("decodes LEB128", () => {
		expect(convert("ULEB128", [0xe5, 0x8e, 0x26])).to.equal("624485");
		expect(convert("ULEB128", [0x7f, 0xff])).to.equal("127");
		expect(convert("SLEB128", [0xc0, 0xbb, 0x78])).to.equal("-123456");
		expect(convert("SLEB128", [0x7f])).to.equal("-1");
		expect(convert("SLEB128", [0x3f])).to.equal("63");
	});

	it("shows nothing for unterminated LEB128", () => {
		expect(convert("ULEB128", [0x80, 0x80])).to.equal("");
		expect(convert("SLEB128", [0xff])).to.equal("");
	});

	it("decodes half precision and bfloat16 floats", () => {
		expect(convert("float16", [0x00, 0x3c])).to.equal("1");
		expect(convert("float16", [0x3c, 0x00], false)).to.equal("1");
		expect(convert("float16", [0x00, 0xc0])).to.equal("-2");
		expect(convert("float16", [0xff, 0x7b])).to.equal("65504");
		expect(convert("float16", [0x01, 0x00])).to.equal(String(2 ** -24));
		expect(convert("float16", [0x00, 0x7c])).to.equal("Infinity");
		expect(convert("float16", [0x00, 0xfc])).to.equal("-Infinity");
		expect(convert("float16", [0x01, 0x7c])).to.equal("NaN");
		expect(convert("bfloat16", [0x80, 0x3f])).to.equal("1");
		expect(convert("bfloat16", [0x49, 0x40])).to.equal("3.140625");
	});

	it("decodes single and double precision floats", () => {
		expect(convert("float32", [0x00, 0x00, 0x80, 0x3f])).to.equal("1");
		expect(convert("float32", [0x3f, 0x80, 0x00, 0x00], false)).to.equal("1");
		expect(convert("float64", [0, 0, 0, 0, 0, 0, 0xf8, 0x3f])).to.equal("1.5");
	});

	it("formats GUIDs with mixed-endian fields when little endian", () => {
		const bytes = Array.from({ length: 16 }, (_, i) => i);
		expect(convert("GUID", bytes)).to.equal("{03020100-0504-0706-0809-0A0B0C0D0E0F}");
		expect(convert("GUID", bytes, false)).to.equal("{00010203-0405-0607-0809-0A0B0C0D0E0F}");
	});

	it("shows the first decoded character for text encodings", () => {
		expect(convert("ASCII", [0x41, 0x42])).to.equal("A");
		expect(convert("UTF-8", [0xe2, 0x9c, 0x93, 0x41])).to.equal("✓");
		expect(convert("UTF-16", [0x41, 0x00, 0x42, 0x00])).to.equal("A");
		expect(convert("UTF-16", [0x00, 0x41, 0x00, 0x42], false)).to.equal("A");
	});

	describe("for a selection", () => {
		const labels = (selected?: number) => getInspectableTypes(selected).map(t => t.label);

		it("shows every type when inspecting from the focused byte", () => {
			expect(getInspectableTypes()).to.equal(inspectableTypes);
		});

		it("shows only the types that fit within the selection", () => {
			expect(labels(2)).to.include.members(["uint8", "uint16", "int16", "float16", "UTF-16"]);
			expect(labels(2)).not.to.include.members(["uint24", "uint32", "float32", "GUID"]);
			expect(labels(3)).to.include.members(["uint16", "uint24", "int24"]);
			expect(labels(3)).not.to.include.members(["uint32", "float32"]);
			expect(labels(4)).to.include.members(["uint24", "uint32", "int32", "float32"]);
			expect(labels(4)).not.to.include.members(["uint64", "float64"]);
			expect(labels(5)).to.deep.equal(labels(4));
			expect(labels(8)).to.include.members(["uint64", "int64", "float64"]);
			expect(labels(8)).not.to.include("GUID");
		});

		it("shows every type for a selection as wide as the widest type", () => {
			const widest = Math.max(...inspectableTypes.map(t => t.minBytes));
			expect(getInspectableTypes(widest)).to.deep.equal(inspectableTypes);
			expect(getInspectableTypes(1000)).to.deep.equal(inspectableTypes);
		});
	});
});
