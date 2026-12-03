/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getApproxBytesWidth, startsGroup, toBytesPerGroup } from "../../media/editor/byteGroups";

describe("byteGroups", () => {
	describe("toBytesPerGroup", () => {
		it("uses the setting when it's one of the choices", () => {
			expect([1, 2, 4, 8, 16].map(toBytesPerGroup)).to.deep.equal([1, 2, 4, 8, 16]);
		});

		it("shows bytes on their own for other values from settings.json", () => {
			for (const value of [undefined, 0, -4, 3, 32, 2.5, "4", null]) {
				expect(toBytesPerGroup(value), String(value)).to.equal(1);
			}
		});
	});

	describe("startsGroup", () => {
		const groupStarts = (columnWidth: number, bytesPerGroup: number) =>
			Array.from({ length: columnWidth }, (_, i) => i).filter(i => startsGroup(i, bytesPerGroup));

		it("starts a group every bytesPerGroup bytes, never at the start of the row", () => {
			expect(groupStarts(16, 4)).to.deep.equal([4, 8, 12]);
			expect(groupStarts(16, 16)).to.deep.equal([]);
		});

		it("makes the last group of a row shorter if the row isn't a whole number of groups", () => {
			expect(groupStarts(10, 4)).to.deep.equal([4, 8]);
			expect(groupStarts(6, 8)).to.deep.equal([]);
		});
	});

	describe("getApproxBytesWidth", () => {
		it("counts a square cell per byte when bytes aren't grouped", () => {
			expect(getApproxBytesWidth(16, 1, 22)).to.equal(16 * 22);
		});

		it("counts two digits per grouped byte and a digit between groups", () => {
			// 32 digits and 3 gaps, at 0.4 of the row height each.
			expect(getApproxBytesWidth(16, 4, 20)).to.be.closeTo(35 * 8, 1e-9);
			// A shorter last group still has a gap before it: 20 digits and 2 gaps.
			expect(getApproxBytesWidth(10, 4, 20)).to.be.closeTo(22 * 8, 1e-9);
		});
	});
});
