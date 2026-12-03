/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { Range } from "../../shared/util/range";

/** State of a row selection the user is making by dragging in the offset gutter. */
export interface IRowSelection {
	/** Byte in the row the selection started from. */
	anchor: number;
	columnWidth: number;
	fileSize: number;
}

/**
 * Gets the range covering every row from the row containing the selection's
 * anchor to the row containing the `target` byte, inclusive. The range is
 * clamped to the end of the file, and is undefined if it would be empty.
 */
export const getRowSelectionRange = (
	{ anchor, columnWidth, fileSize }: IRowSelection,
	target: number,
): Range | undefined => {
	const anchorRow = Math.floor(anchor / columnWidth) * columnWidth;
	const targetRow = Math.floor(target / columnWidth) * columnWidth;
	const start = Math.min(anchorRow, targetRow);
	const end = Math.min(Math.max(anchorRow, targetRow) + columnWidth, fileSize);
	return end > start ? new Range(start, end) : undefined;
};
