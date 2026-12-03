/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { ByteColors } from "../../shared/protocol";

/**
 * Group of byte values that share a color. Each group has a `byte-<group>`
 * class in dataDisplay.css.
 */
export type ByteColorGroup =
	"zero" | "ascii-printable" | "ascii-other" | "non-ascii" | "ff" | `nibble-${string}`;

/**
 * Gets the color group of a byte for the `hexeditor.byteColors` setting, or
 * undefined if the byte isn't colored.
 */
export const getByteColorGroup = (
	byteColors: ByteColors,
	byte: number,
): ByteColorGroup | undefined => {
	switch (byteColors) {
		case ByteColors.DimZeros:
			return byte === 0 ? "zero" : undefined;
		case ByteColors.Categories:
			// The categories of hexyl: printable ASCII, other ASCII (whitespace and
			// control characters), and non-ASCII.
			return byte === 0
				? "zero"
				: byte > 0x20 && byte < 0x7f
					? "ascii-printable"
					: byte < 0x80
						? "ascii-other"
						: "non-ascii";
		case ByteColors.Rainbow:
			return byte === 0 ? "zero" : byte === 0xff ? "ff" : `nibble-${(byte >> 4).toString(16)}`;
		default:
			return undefined;
	}
};
