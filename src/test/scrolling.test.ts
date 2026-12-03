/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import {
	getReleaseVelocity,
	getRevealScrollPosition,
	getScrollbarHandle,
	getScrollPositionForHandle,
	getWheelScrollDelta,
} from "../../media/editor/scrolling";

describe("scrolling", () => {
	describe("getScrollbarHandle", () => {
		const state = { size: 100, scrollStart: 0, scrollEnd: 400, position: 0, minHandleSize: 20 };

		it("hides the handle when the content fits", () => {
			expect(getScrollbarHandle({ ...state, scrollEnd: 100 })).to.equal(undefined);
		});

		it("sizes and places the handle by the visible part of the content", () => {
			expect(getScrollbarHandle(state)).to.deep.equal({ start: 0, size: 25 });
			expect(getScrollbarHandle({ ...state, position: 150 })).to.deep.equal({
				start: 37.5,
				size: 25,
			});
			expect(getScrollbarHandle({ ...state, position: 300 })).to.deep.equal({
				start: 75,
				size: 25,
			});
		});

		it("keeps a minimum handle size for long content", () => {
			expect(getScrollbarHandle({ ...state, scrollEnd: 10000, position: 9900 })).to.deep.equal({
				start: 80,
				size: 20,
			});
		});

		it("measures from the start of expanded scroll bounds", () => {
			expect(
				getScrollbarHandle({ ...state, scrollStart: 1000, scrollEnd: 1400, position: 1150 }),
			).to.deep.equal({ start: 37.5, size: 25 });
		});
	});

	describe("getScrollPositionForHandle", () => {
		const state = { size: 100, scrollStart: 1000, scrollEnd: 1400, minHandleSize: 20 };

		it("is the inverse of getScrollbarHandle", () => {
			for (const position of [1000, 1150, 1300]) {
				const handle = getScrollbarHandle({ ...state, position })!;
				expect(getScrollPositionForHandle(state, handle.start)).to.equal(position);
			}
		});

		it("clamps to the scrollable range", () => {
			expect(getScrollPositionForHandle(state, -50)).to.equal(1000);
			expect(getScrollPositionForHandle(state, 500)).to.equal(1300);
		});
	});

	describe("getWheelScrollDelta", () => {
		const wheel = (deltaX: number, deltaY: number, shiftKey = false) =>
			getWheelScrollDelta({ deltaX, deltaY, shiftKey });

		it("scrolls along the predominant axis", () => {
			expect(wheel(0, 40)).to.deep.equal({ x: 0, y: 40 });
			expect(wheel(-30, 0)).to.deep.equal({ x: -30, y: 0 });
			expect(wheel(3, 40)).to.deep.equal({ x: 0, y: 40 });
			expect(wheel(40, -3)).to.deep.equal({ x: 40, y: 0 });
		});

		it("scrolls horizontally with shift+wheel", () => {
			expect(wheel(0, 40, true)).to.deep.equal({ x: 40, y: 0 });
			// macOS already turns shift+wheel into horizontal deltas
			expect(wheel(40, 0, true)).to.deep.equal({ x: 40, y: 0 });
		});
	});

	describe("getRevealScrollPosition", () => {
		const reveal = (position: number, start: number, end: number, covered = 0) =>
			getRevealScrollPosition({ position, size: 300, covered }, start, end);

		it("doesn't scroll when the content is visible", () => {
			expect(reveal(200, 250, 270)).to.equal(200);
			expect(reveal(200, 200, 500)).to.equal(200);
		});

		it("scrolls just far enough to show content past the end", () => {
			expect(reveal(200, 520, 540)).to.equal(240);
		});

		it("scrolls back to the content's start", () => {
			expect(reveal(1000, 600, 620)).to.equal(600);
		});

		it("scrolls back all the way when that shows the content", () => {
			expect(reveal(1000, 250, 270)).to.equal(0);
		});

		it("aligns content larger than the view to its start", () => {
			expect(reveal(0, 400, 800)).to.equal(400);
			expect(reveal(1000, 400, 800)).to.equal(400);
		});

		it("doesn't count the covered start of the view as visible", () => {
			expect(reveal(1000, 1090, 1110, 80)).to.equal(1000);
			expect(reveal(1000, 1050, 1070, 80)).to.equal(970);
			expect(reveal(1000, 1290, 1310, 80)).to.equal(1010);
			expect(reveal(1000, 250, 270, 80)).to.equal(0);
			expect(reveal(0, 400, 700, 80)).to.equal(320);
		});
	});

	describe("getReleaseVelocity", () => {
		const moves = (count: number, interval: number, dx: number, dy: number) =>
			Array.from({ length: count }, (_, i) => ({ time: i * interval, x: i * dx, y: i * dy }));

		it("measures the recent movement", () => {
			expect(getReleaseVelocity(moves(5, 10, 0, -20), 45)).to.deep.equal({ x: 0, y: -2 });
		});

		it("ignores moves from before the last 100ms", () => {
			const samples = [
				{ time: 0, x: 0, y: 0 },
				...moves(11, 10, 5, 0).map(s => ({ ...s, time: s.time + 500 })),
			];
			expect(getReleaseVelocity(samples, 600)).to.deep.equal({ x: 0.5, y: 0 });
		});

		it("doesn't fling when the pointer rested before it was let go", () => {
			expect(getReleaseVelocity(moves(5, 10, 0, -20), 200)).to.deep.equal({ x: 0, y: 0 });
		});

		it("doesn't fling without movement", () => {
			expect(getReleaseVelocity([{ time: 0, x: 3, y: 4 }], 10)).to.deep.equal({ x: 0, y: 0 });
			expect(getReleaseVelocity([], 10)).to.deep.equal({ x: 0, y: 0 });
		});
	});
});
