/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getInspectedSelection } from "../../media/editor/inspectedSelection";
import { HexDecoratorType } from "../../shared/decorators";
import { DisplayOffsetMap } from "../../shared/diffOffsets";
import { Range } from "../../shared/util/range";

describe("getInspectedSelection", () => {
	const noPadding = new DisplayOffsetMap([]);
	const inspect = (...ranges: Range[]) => getInspectedSelection(ranges, noPadding);

	it("inspects a selection of several bytes from its start, in either direction", () => {
		expect(inspect(new Range(4, 8))).to.deep.include({ start: 4, end: 8 });
		expect(inspect(Range.inclusive(7, 4))).to.deep.include({ start: 4, end: 8 });
		expect(inspect(new Range(4, 6))).to.deep.include({ start: 4, end: 6 });
	});

	it("inspects from the focused byte for a single byte or no selection", () => {
		expect(inspect(Range.single(4))).to.equal(undefined);
		expect(inspect()).to.equal(undefined);
	});

	it("inspects from the focused byte for separate ranges", () => {
		expect(inspect(new Range(0, 2), new Range(4, 8))).to.equal(undefined);
	});

	it("inspects adjacent ranges as one selection", () => {
		expect(inspect(Range.single(4), Range.single(5))).to.deep.include({ start: 4, end: 6 });
	});

	it("doesn't count padding of the diff view as selected bytes", () => {
		// File bytes 0-1 at 0-1, padding 2-5, file bytes 2+ at 6+
		const map = new DisplayOffsetMap([
			{ type: HexDecoratorType.Empty, range: { start: 2, end: 6 } },
		]);
		expect(getInspectedSelection([new Range(1, 6)], map)).to.equal(undefined);
		expect(getInspectedSelection([new Range(1, 7)], map)).to.deep.include({ start: 1, end: 7 });
		expect(getInspectedSelection([new Range(2, 8)], map)).to.deep.include({ start: 2, end: 8 });
	});
});
