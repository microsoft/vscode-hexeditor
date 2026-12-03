/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { DisplayOffsetMap } from "../../shared/diffOffsets";
import { Range } from "../../shared/util/range";

/**
 * Gets the selection the data inspector decodes, by displayed offset: the
 * selection, if it's a single run of at least two bytes of the file, in
 * whichever direction it was made. Otherwise, such as for a single byte or
 * several separate ranges, the data inspector decodes from the focused byte.
 * @param selection Selected ranges, sorted, as from `DisplayContext.getSelectionRanges()`.
 * @param map Maps displayed offsets to the file, so padding in the diff view isn't counted.
 */
export const getInspectedSelection = (
	selection: readonly Range[],
	map: Pick<DisplayOffsetMap, "toFile">,
): Range | undefined => {
	if (!selection.length) {
		return undefined;
	}

	// Adjacent ranges, such as bytes added one by one with Ctrl+Click, are one run.
	for (let i = 1; i < selection.length; i++) {
		if (selection[i].start !== selection[i - 1].end) {
			return undefined;
		}
	}

	const start = selection[0].start;
	const end = selection[selection.length - 1].end;
	return map.toFile(end) - map.toFile(start) >= 2 ? new Range(start, end) : undefined;
};
