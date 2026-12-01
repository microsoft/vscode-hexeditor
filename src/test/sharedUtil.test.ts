/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { binarySearch } from "../../shared/util/binarySearch";
import { memoizeLast } from "../../shared/util/memoize";
import { once } from "../../shared/util/once";
import { Uint8ArrayMap } from "../../shared/util/uint8ArrayMap";
import { formQuery, parseQuery } from "../../shared/util/uri";

describe("shared utilities", () => {
	describe("binarySearch", () => {
		const search = binarySearch<{ offset: number }>(n => n.offset);
		const nodes = [1, 3, 3, 5, 9].map(offset => ({ offset }));

		it("returns the index of the first node >= the value", () => {
			expect(search(0, nodes)).to.equal(0);
			expect(search(1, nodes)).to.equal(0);
			expect(search(2, nodes)).to.equal(1);
			expect(search(3, nodes)).to.equal(1);
			expect(search(4, nodes)).to.equal(3);
			expect(search(9, nodes)).to.equal(4);
		});

		it("returns the length when every node is smaller", () => {
			expect(search(10, nodes)).to.equal(nodes.length);
			expect(search(5, [])).to.equal(0);
		});
	});

	describe("memoizeLast", () => {
		it("only recomputes when the argument changes", () => {
			const calls: number[] = [];
			const fn = memoizeLast((n: number) => {
				calls.push(n);
				return n * 2;
			});

			expect(fn(1)).to.equal(2);
			expect(fn(1)).to.equal(2);
			expect(fn(2)).to.equal(4);
			expect(fn(1)).to.equal(2);
			expect(calls).to.deep.equal([1, 2, 1]);
		});

		it("compares arguments by identity", () => {
			let calls = 0;
			const fn = memoizeLast((o: object) => ++calls && o);
			const a = {};
			fn(a);
			fn(a);
			fn({});
			expect(calls).to.equal(2);
		});

		it("caches undefined results", () => {
			let calls = 0;
			const fn = memoizeLast((_n: number) => {
				calls++;
				return undefined;
			});
			fn(1);
			fn(1);
			expect(calls).to.equal(1);
		});
	});

	describe("once", () => {
		it("computes lazily and only once", () => {
			let calls = 0;
			const fn = once(() => ++calls);
			expect(fn.getValue()).to.equal(undefined);
			expect(calls).to.equal(0);
			expect(fn()).to.equal(1);
			expect(fn()).to.equal(1);
			expect(fn.getValue()).to.equal(1);
			expect(calls).to.equal(1);
		});

		it("recomputes after forget()", () => {
			let calls = 0;
			const fn = once(() => ++calls);
			fn();
			fn.forget();
			expect(fn.getValue()).to.equal(undefined);
			expect(fn()).to.equal(2);
		});

		it("caches falsy values", () => {
			let calls = 0;
			const fn = once(() => {
				calls++;
				return 0;
			});
			fn();
			fn();
			expect(calls).to.equal(1);
		});
	});

	describe("Uint8ArrayMap", () => {
		it("keys entries by buffer contents", () => {
			const map = new Uint8ArrayMap<string>();
			expect(map.set(new Uint8Array([1, 2, 3]), "a")).to.equal("a");
			expect(map.set(new Uint8Array([1, 2, 3]), "b")).to.equal("a");
			expect(map.set(new Uint8Array([1, 2]), "c")).to.equal("c");
			expect(map.set(new Uint8Array(), "d")).to.equal("d");
			expect([...map.values()].sort()).to.deep.equal(["a", "c", "d"]);
		});

		it("only invokes the value factory for new keys", () => {
			const map = new Uint8ArrayMap<number>();
			let calls = 0;
			const factory = () => ++calls;
			map.set(new Uint8Array([5]), factory);
			map.set(new Uint8Array([5]), factory);
			expect(calls).to.equal(1);
		});

		it("keeps distinct buffers with the same hash", () => {
			// [0, 31] and [1, 0] hash identically (h * 31 + byte)
			const map = new Uint8ArrayMap<string>();
			map.set(new Uint8Array([0, 31]), "x");
			map.set(new Uint8Array([1, 0]), "y");
			expect(map.set(new Uint8Array([0, 31]), "z")).to.equal("x");
			expect(map.set(new Uint8Array([1, 0]), "z")).to.equal("y");
			expect([...map.keys()].map(k => Array.from(k))).to.have.deep.members([
				[0, 31],
				[1, 0],
			]);
		});

		it("iterates entries", () => {
			const map = new Uint8ArrayMap<number>();
			map.set(new Uint8Array([1]), 10);
			map.set(new Uint8Array([2]), 20);
			expect([...map.entries()].map(([k, v]) => [Array.from(k), v])).to.have.deep.members([
				[[1], 10],
				[[2], 20],
			]);
		});
	});

	describe("uri query", () => {
		it("parses known keys with or without a leading ?", () => {
			expect(parseQuery("?baseAddress=0x100&token=abc&side=modified")).to.deep.equal({
				baseAddress: "0x100",
				token: "abc",
				side: "modified",
			});
			expect(parseQuery("side=original")).to.deep.equal({ side: "original" });
			expect(parseQuery("")).to.deep.equal({});
		});

		it("keeps '=' in values and ignores invalid sides", () => {
			expect(parseQuery("token=a=b&side=left")).to.deep.equal({ token: "a=b" });
		});

		it("forms a query that round-trips, skipping empty values", () => {
			const query = formQuery({ baseAddress: "16", token: "", side: "original" });
			expect(query).to.equal("baseAddress=16&side=original");
			expect(parseQuery(query)).to.deep.equal({ baseAddress: "16", side: "original" });
			expect(formQuery({})).to.equal("");
		});
	});
});
