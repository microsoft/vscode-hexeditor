/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import {
	flattenBuffers,
	getBaseName,
	getCorrectArrayBuffer,
	randomString,
	toInlineScriptJson,
	utf8Length,
} from "../util";

describe("util", () => {
	it("creates random alphanumeric strings", () => {
		expect(randomString()).to.match(/^[A-Za-z0-9]{32}$/);
		expect(randomString(5)).to.have.length(5);
		expect(randomString(0)).to.equal("");
		expect(randomString()).to.not.equal(randomString());
	});

	it("creates random strings from a secure random number generator", () => {
		const crypto = globalThis.crypto as { getRandomValues: Crypto["getRandomValues"] };
		const getRandomValues = crypto.getRandomValues;
		crypto.getRandomValues = (array => array) as Crypto["getRandomValues"];
		try {
			expect(randomString(4)).to.equal("AAAA");
		} finally {
			crypto.getRandomValues = getRandomValues;
		}
	});

	it("serializes JSON that can't end an inline script", () => {
		const value = { s: "</script><script>alert(1)</script>", n: [1, "<!--"] };
		const json = toInlineScriptJson(value);
		expect(json).not.to.contain("<");
		expect(JSON.parse(json)).to.deep.equal(value);
	});

	it("returns an ArrayBuffer containing exactly the array's bytes", () => {
		const whole = new Uint8Array([1, 2, 3]);
		expect(getCorrectArrayBuffer(whole)).to.equal(whole.buffer);

		const prefix = new Uint8Array([1, 2, 3, 4]).subarray(0, 2);
		expect(Array.from(new Uint8Array(getCorrectArrayBuffer(prefix)))).to.deep.equal([1, 2]);

		const middle = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
		expect(Array.from(new Uint8Array(getCorrectArrayBuffer(middle)))).to.deep.equal([2, 3]);
	});

	it("measures strings in UTF-8 bytes", () => {
		expect(utf8Length("")).to.equal(0);
		expect(utf8Length("abc")).to.equal(3);
		expect(utf8Length("héllo")).to.equal(6);
		expect(utf8Length("✓")).to.equal(3);
		expect(utf8Length("😀")).to.equal(4);
	});

	it("flattens buffers", () => {
		const backing = new Uint8Array([9, 9, 3, 4]);
		expect(
			Array.from(flattenBuffers([new Uint8Array([1, 2]), new Uint8Array(), backing.subarray(2)])),
		).to.deep.equal([1, 2, 3, 4]);
		expect(flattenBuffers([]).length).to.equal(0);
	});

	it("derives identifier-safe base names from paths", () => {
		expect(getBaseName("/a/b/file.bin")).to.equal("file");
		expect(getBaseName("/a/b/my-file.tar.gz")).to.equal("myfiletar");
		expect(getBaseName("/a/b/no_extension")).to.equal("noextension");
		expect(getBaseName("/a/.bashrc")).to.equal("bashrc");
		expect(getBaseName("relative name.txt")).to.equal("relativename");
	});
});
