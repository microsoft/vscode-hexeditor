/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { findDifference } from "../../shared/diffOffsets";
import { GoToDifferenceResponseMessage, MessageType } from "../../shared/protocol";
import { DisplayContext, FocusedElement } from "./dataDisplayContext";
import * as select from "./state";

/** Selects and reveals differences of the diff view when the extension host asks. */
export const registerDiffNavigation = (ctx: DisplayContext): void => {
	select.registerHandler(
		MessageType.GoToDifferenceRequest,
		async ({ direction }): Promise<GoToDifferenceResponseMessage> => {
			const { store } = select;
			const differences = store.get(select.differences);
			const top = store.get(select.offset);
			// Without a focused byte, start from the top of the screen.
			const from = ctx.focusedElement?.byte ?? (direction === 1 ? top - 1 : top);
			const index = findDifference(differences, from, direction);
			if (index !== undefined) {
				const difference = differences[index];
				const columnWidth = store.get(select.columnWidth);
				const displayed = select.getDisplayedBytes(store.get(select.dimensions), columnWidth);
				if (difference.start < top || difference.end > top + displayed) {
					// Show the difference a third of the way down, with some context above it.
					const rowsAbove = Math.floor(displayed / columnWidth / 3);
					store.set(select.scrollToOffset, Math.max(0, difference.start - rowsAbove * columnWidth));
				}
				ctx.focusedElement = new FocusedElement(false, difference.start);
				ctx.setSelectionRanges([difference]);
				// Reveal the difference on the other side too, even if this side didn't scroll.
				select.sendDisplayedOffset();
			}

			return { type: MessageType.GoToDifferenceResponse, index, count: differences.length };
		},
	);
};
