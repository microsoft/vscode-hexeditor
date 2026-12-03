/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/
import { expect } from "chai";
import { getRangeSelectionsFromStack, Range, RangeDirection } from "../../shared/util/range";

describe("Range", () => {
	it("normalizes reversed bounds and records the direction", () => {
		const r = new Range(20, 10);
		expect([r.start, r.end, r.size]).to.deep.equal([10, 20, 10]);
		expect(r.direction).to.equal(RangeDirection.Descending);
		expect(new Range(10, 20).direction).to.equal(RangeDirection.Ascending);
		expect(new Range(5).end).to.equal(Number.MAX_SAFE_INTEGER);
	});

	it("rejects negative starts", () => {
		expect(() => new Range(-1, 5)).to.throw();
	});

	it("creates single and inclusive ranges", () => {
		expect(Range.single(7)).to.deep.equal(new Range(7, 8));
		expect(Range.inclusive(3, 5)).to.deep.equal(new Range(3, 6));
		const reversed = Range.inclusive(5, 3);
		expect([reversed.start, reversed.end]).to.deep.equal([3, 6]);
		expect(reversed.direction).to.equal(RangeDirection.Descending);
	});

	it("includes its start but not its end", () => {
		const r = new Range(10, 20);
		expect([9, 10, 19, 20].map(n => r.includes(n))).to.deep.equal([false, true, true, false]);
	});

	it("expands to contain values, keeping the direction", () => {
		const r = new Range(20, 10);
		expect(r.expandToContain(15)).to.equal(r);
		const lower = r.expandToContain(5);
		expect([lower.start, lower.end, lower.direction]).to.deep.equal([
			5,
			20,
			RangeDirection.Descending,
		]);
		const upper = r.expandToContain(20);
		expect([upper.start, upper.end]).to.deep.equal([10, 21]);
	});

	it("detects overlaps, treating ranges as half-open", () => {
		const r = new Range(10, 20);
		expect(r.overlaps(new Range(19, 30))).to.equal(true);
		expect(r.overlaps(new Range(0, 11))).to.equal(true);
		expect(r.overlaps(new Range(12, 15))).to.equal(true);
		expect(r.overlaps(new Range(20, 30))).to.equal(false);
		expect(r.overlaps(new Range(0, 10))).to.equal(false);
	});

	it("computes the symmetric difference", () => {
		const r = new Range(10, 20);
		const plain = (ranges: Range[]) => ranges.map(x => [x.start, x.end]);
		expect(plain(r.difference(new Range(30, 40)))).to.deep.equal([
			[10, 20],
			[30, 40],
		]);
		expect(plain(r.difference(new Range(15, 25)))).to.deep.equal([
			[10, 15],
			[20, 25],
		]);
		expect(plain(r.difference(new Range(12, 15)))).to.deep.equal([
			[10, 12],
			[15, 20],
		]);
		expect(plain(r.difference(new Range(10, 15)))).to.deep.equal([[15, 20]]);
		expect(plain(r.difference(new Range(10, 20)))).to.deep.equal([]);
	});

	describe("getRangeSelectionsFromStack", () => {
		it("works for a single", () => {
			expect(getRangeSelectionsFromStack([new Range(10, 20)])).to.deep.equal([new Range(10, 20)]);
		});

		it("works for non-overlapping", () => {
			expect(getRangeSelectionsFromStack([new Range(10, 20), new Range(30, 40)])).to.deep.equal([
				new Range(10, 20),
				new Range(30, 40),
			]);
		});

		it("excludes overlapping", () => {
			expect(
				getRangeSelectionsFromStack([new Range(10, 20), new Range(30, 40), new Range(15, 35)]),
			).to.deep.equal([new Range(10, 15), new Range(20, 30), new Range(35, 40)]);
		});

		it("excludes identity", () => {
			expect(getRangeSelectionsFromStack([new Range(10, 20), new Range(10, 20)])).to.deep.equal([]);
		});

		it("includes identity", () => {
			expect(
				getRangeSelectionsFromStack([new Range(10, 20), new Range(10, 20), new Range(10, 20)]),
			).to.deep.equal([new Range(10, 20)]);
		});

		it("pyramid#1", () => {
			expect(
				getRangeSelectionsFromStack([
					new Range(0, 100),
					new Range(10, 90),
					new Range(20, 80),
					new Range(30, 70),
					new Range(40, 60),
				]),
			).to.deep.equal([
				new Range(0, 10),
				new Range(20, 30),
				new Range(40, 60),
				new Range(70, 80),
				new Range(90, 100),
			]);
		});

		it("handles adjacent and empty stacks", () => {
			expect(getRangeSelectionsFromStack([])).to.deep.equal([]);
			expect(
				getRangeSelectionsFromStack([new Range(10, 20), new Range(20, 30)]).map(r => [
					r.start,
					r.end,
				]),
			).to.deep.equal([
				[10, 20],
				[20, 30],
			]);
		});

		it("pyramid#2", () => {
			expect(
				getRangeSelectionsFromStack([
					new Range(0, 50),
					new Range(10, 60),
					new Range(20, 70),
					new Range(30, 80),
				]),
			).to.deep.equal([new Range(0, 10), new Range(20, 30), new Range(50, 60), new Range(70, 80)]);
		});
	});
});
