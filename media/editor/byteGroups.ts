/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { bytesPerGroupChoices } from "../../shared/protocol";

/**
 * Gets the number of bytes to show in each group from the
 * `hexeditor.bytesPerGroup` setting, which can be any value in settings.json.
 * Values that aren't one of the choices show bytes on their own.
 */
export const toBytesPerGroup = (value: unknown): number =>
	bytesPerGroupChoices.includes(value as number) ? (value as number) : 1;

/**
 * Gets whether the byte in the column of a row starts a group after the
 * first, and so has a gap before it. Groups start at the beginning of each
 * row, so if a row isn't a whole number of groups, its last group is shorter.
 */
export const startsGroup = (column: number, bytesPerGroup: number): boolean =>
	column > 0 && column % bytesPerGroup === 0;

/**
 * Roughly how wide a hex digit is, relative to the row height. Rows are 8px
 * taller than the font size, and monospace digits are about 0.6em wide.
 */
const approxDigitWidth = 0.4;

/**
 * Gets roughly how wide the bytes of a row are, in px. Single bytes are in
 * square cells as tall as the row. Grouped bytes are only as wide as their
 * two digits, so the digits of a group run together, with a digit-wide gap
 * between groups.
 */
export const getApproxBytesWidth = (
	columnWidth: number,
	bytesPerGroup: number,
	rowPxHeight: number,
): number => {
	if (bytesPerGroup <= 1) {
		return rowPxHeight * columnWidth;
	}

	const gaps = Math.ceil(columnWidth / bytesPerGroup) - 1;
	return rowPxHeight * approxDigitWidth * (columnWidth * 2 + gaps);
};
