/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { FindMatchFlags as F, getRowFindMatches } from "../../media/editor/findMatches";
import { SearchResult } from "../../shared/protocol";

describe("getRowFindMatches", () => {
	const result = (from: number, to: number): SearchResult => ({
		from,
		to,
		previous: new Uint8Array(to - from),
	});
	const flagsOf = (...args: Parameters<typeof getRowFindMatches>) => {
		const flags = getRowFindMatches(...args);
		return flags && Array.from(flags);
	};

	it("is undefined for a row without matches", () => {
		const results = [result(2, 4), result(20, 22)];
		expect(getRowFindMatches(results, undefined, 8, 8)).to.equal(undefined);
		expect(getRowFindMatches([], undefined, 0, 8)).to.equal(undefined);
	});

	it("highlights the matches in the row, and where each starts and ends", () => {
		const results = [result(1, 3), result(5, 6)];
		expect(flagsOf(results, undefined, 0, 8)).to.deep.equal([
			0,
			F.Match | F.MatchStart,
			F.Match | F.MatchEnd,
			0,
			0,
			F.Match | F.MatchStart | F.MatchEnd,
			0,
			0,
		]);
	});

	it("highlights the current match apart from the others", () => {
		const results = [result(0, 2), result(2, 4)];
		expect(flagsOf(results, result(2, 4), 0, 4)).to.deep.equal([
			F.Match | F.MatchStart,
			F.Match | F.MatchEnd,
			F.Current | F.CurrentStart,
			F.Current | F.CurrentEnd,
		]);
	});

	it("highlights the part of matches that cross into or out of the row", () => {
		const results = [result(2, 6), result(7, 10)];
		expect(flagsOf(results, undefined, 4, 4)).to.deep.equal([
			F.Match,
			F.Match | F.MatchEnd,
			0,
			F.Match | F.MatchStart,
		]);
		expect(flagsOf([result(0, 20)], undefined, 8, 4)).to.deep.equal([
			F.Match,
			F.Match,
			F.Match,
			F.Match,
		]);
	});

	it("highlights overlapping matches", () => {
		// Searching "AA" in "AAAA"
		const results = [result(0, 2), result(1, 3), result(2, 4)];
		expect(flagsOf(results, undefined, 0, 4)).to.deep.equal([
			F.Match | F.MatchStart,
			F.Match | F.MatchStart | F.MatchEnd,
			F.Match | F.MatchStart | F.MatchEnd,
			F.Match | F.MatchEnd,
		]);
	});

	it("ignores empty matches", () => {
		expect(getRowFindMatches([result(2, 2)], undefined, 0, 4)).to.equal(undefined);
	});

	it("only looks at the results around the row", () => {
		const results = Array.from({ length: 100_000 }, (_, i) => result(i * 4, i * 4 + 2));
		let reads = 0;
		const counted = new Proxy(results, {
			get(target, key, receiver) {
				if (typeof key === "string" && /^\d+$/.test(key)) {
					reads++;
				}
				return Reflect.get(target, key, receiver);
			},
		});

		expect(flagsOf(counted, undefined, 200_000, 8)).to.deep.equal([
			F.Match | F.MatchStart,
			F.Match | F.MatchEnd,
			0,
			0,
			F.Match | F.MatchStart,
			F.Match | F.MatchEnd,
			0,
			0,
		]);
		expect(reads).to.be.lessThan(50);
	});
});
