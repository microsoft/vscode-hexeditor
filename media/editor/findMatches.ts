/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { SearchResult } from "../../shared/protocol";
import { binarySearch } from "../../shared/util/binarySearch";

/** How a byte is highlighted as a search match. */
export const enum FindMatchFlags {
	None = 0,
	/** The byte is in a match other than the current one. */
	Match = 1 << 0,
	/** A match other than the current one starts at the byte. */
	MatchStart = 1 << 1,
	/** A match other than the current one ends at the byte. */
	MatchEnd = 1 << 2,
	/** The byte is in the current match. */
	Current = 1 << 3,
	/** The current match starts at the byte. */
	CurrentStart = 1 << 4,
	/** The current match ends at the byte. */
	CurrentEnd = 1 << 5,
}

const firstEndingAfter = binarySearch<SearchResult>(r => r.to);

/**
 * Gets how each byte of the row `[rowStart, rowStart + rowLength)` is
 * highlighted as a search match, or undefined if no match is in the row.
 *
 * The results must be sorted, and a result that starts later must not end
 * earlier: literal matches all have the same length, and regex matches don't
 * overlap. That lets each row find its matches with a binary search, rather
 * than looking through every result.
 */
export const getRowFindMatches = (
	results: readonly SearchResult[],
	current: SearchResult | undefined,
	rowStart: number,
	rowLength: number,
): Uint8Array | undefined => {
	const rowEnd = rowStart + rowLength;
	let flags: Uint8Array | undefined;
	for (
		let i = firstEndingAfter(rowStart + 1, results);
		i < results.length && results[i].from < rowEnd;
		i++
	) {
		const { from, to } = results[i];
		if (to <= from) {
			continue;
		}

		const isCurrent = current !== undefined && current.from === from && current.to === to;
		flags ??= new Uint8Array(rowLength);
		const start = Math.max(from, rowStart) - rowStart;
		const end = Math.min(to, rowEnd) - rowStart;
		for (let b = start; b < end; b++) {
			flags[b] |= isCurrent ? FindMatchFlags.Current : FindMatchFlags.Match;
		}
		if (from >= rowStart) {
			flags[start] |= isCurrent ? FindMatchFlags.CurrentStart : FindMatchFlags.MatchStart;
		}
		if (to <= rowEnd) {
			flags[end - 1] |= isCurrent ? FindMatchFlags.CurrentEnd : FindMatchFlags.MatchEnd;
		}
	}

	return flags;
};
