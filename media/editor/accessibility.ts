/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

// Helpers for making the editor usable with screen readers: the labels of
// cells, the text of announcements, and the position of cells in the grid.
// They don't use the DOM or the webview state, so they can be tested alone.

import { HexDecoratorType } from "../../shared/decorators";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { SetEditsReason } from "../../shared/protocol";
import { ILocalizedStrings } from "../../shared/strings";

/** Replaces the `%1%`, `%2%`, ... placeholders in a localized string with the arguments. */
export const formatString = (template: string, ...args: (string | number)[]): string =>
	template.replace(/%(\d)%/g, (match, n: string) =>
		Number(n) <= args.length ? String(args[Number(n) - 1]) : match,
	);

/**
 * Splits a localized string at its placeholders and puts the arguments
 * between the parts, so that arguments can be rendered as elements.
 */
export const formatParts = <T>(template: string, ...args: T[]): (string | T)[] =>
	template
		.split(/%(\d)%/)
		.map((part, i) => (i % 2 ? args[Number(part) - 1] : part))
		.filter(part => part !== "");

const numberFormat = new Intl.NumberFormat();

/** Formats a byte value the way the hex column shows it, like "0A". */
export const formatHexByte = (value: number): string =>
	value.toString(16).padStart(2, "0").toUpperCase();

/** Formats an offset for screen readers, like "0x1F". */
export const formatOffset = (offset: number): string => `0x${offset.toString(16).toUpperCase()}`;

export const formatByteCount = (
	strings: Pick<ILocalizedStrings, "oneByte" | "byteCount">,
	count: number,
): string =>
	count === 1 ? strings.oneByte : formatString(strings.byteCount, numberFormat.format(count));

/** ASCII abbreviations of the control characters 0x00 to 0x1F. */
const controlCharacterNames = [
	"NUL", "SOH", "STX", "ETX", "EOT", "ENQ", "ACK", "BEL", "BS", "HT", "LF", "VT", "FF", "CR", "SO", "SI",
	"DLE", "DC1", "DC2", "DC3", "DC4", "NAK", "SYN", "ETB", "CAN", "EM", "SUB", "ESC", "FS", "GS", "RS", "US",
]; // prettier-ignore

/**
 * Describes the decoded character of a byte for screen readers. The decoded
 * text shows a dot for bytes that aren't printable ASCII, which would all
 * sound the same, so control characters are read by their names instead.
 */
export const describeCharacter = (
	value: number,
	strings: Pick<ILocalizedStrings, "spaceCharacter" | "nonPrintableCharacter">,
): string => {
	if (value < 0x20) {
		return controlCharacterNames[value];
	} else if (value === 0x20) {
		return strings.spaceCharacter;
	} else if (value === 0x7f) {
		return "DEL";
	} else if (value > 0x7f) {
		return strings.nonPrintableCharacter;
	} else {
		return String.fromCharCode(value);
	}
};

export type CellLabelStrings = Pick<
	ILocalizedStrings,
	| "byteCellLabel"
	| "appendCellLabel"
	| "paddingCellLabel"
	| "insertedCellLabel"
	| "removedCellLabel"
	| "spaceCharacter"
	| "nonPrintableCharacter"
>;

export interface ICellLabelOptions {
	/** Value of the byte, or undefined for the cell that appends bytes to the file. */
	value: number | undefined;
	/** File offset of the byte, or undefined for padding in the diff view. */
	fileOffset: number | undefined;
	/** Whether the cell is in the decoded text rather than the hex column. */
	isChar: boolean;
	/** Character that the decoded text shows starting at the byte, in its encoding. */
	character?: string;
	decorator?: HexDecoratorType;
}

/**
 * Gets the accessible name of a cell: its value, read first so that moving
 * between cells is quick to follow, and its offset in the file.
 */
export const getCellLabel = (
	strings: CellLabelStrings,
	{ value, fileOffset, isChar, character, decorator }: ICellLabelOptions,
): string => {
	if (fileOffset === undefined || decorator === HexDecoratorType.Empty) {
		return strings.paddingCellLabel;
	}

	const offset = formatOffset(fileOffset);
	if (value === undefined) {
		return formatString(strings.appendCellLabel, offset);
	}

	const shown = isChar ? (character ?? describeCharacter(value, strings)) : formatHexByte(value);
	const label = formatString(strings.byteCellLabel, shown, offset);
	switch (decorator) {
		case HexDecoratorType.Insert:
			return formatString(strings.insertedCellLabel, label);
		case HexDecoratorType.Delete:
			return formatString(strings.removedCellLabel, label);
		default:
			return label;
	}
};

/**
 * Gets the number of rows in the grid, or -1 if the file size isn't known.
 * Editable files end with a cell for appending bytes, which is on a row of
 * its own when the last row is full.
 */
export const getGridRowCount = (
	fileSize: number | undefined,
	columnWidth: number,
	isReadonly: boolean,
): number => {
	if (fileSize === undefined) {
		return -1;
	}

	return isReadonly ? Math.ceil(fileSize / columnWidth) : Math.floor(fileSize / columnWidth) + 1;
};

/** Gets the 1-based `aria-rowindex` of the row starting at the byte. */
export const getGridRowIndex = (rowStart: number, columnWidth: number): number =>
	Math.floor(rowStart / columnWidth) + 1;

/**
 * Gets the 1-based `aria-colindex` of a cell. Each row has the hex cells of
 * its bytes followed by their decoded text cells.
 */
export const getGridColumnIndex = (byte: number, columnWidth: number, isChar: boolean): number =>
	(byte % columnWidth) + 1 + (isChar ? columnWidth : 0);

/**
 * Gets the last byte that can be focused: the cell that appends bytes, after
 * the last byte, unless the file is read-only. It's -1 if there are none.
 */
export const getLastFocusableByte = (fileSize: number | undefined, isReadonly: boolean): number =>
	fileSize === undefined ? Infinity : isReadonly ? fileSize - 1 : fileSize;

/**
 * Gets the byte to focus when the grid itself is focused, or undefined if it
 * has no cells. The grid is only in the tab order when the cell that should
 * be (the last focused byte) isn't rendered, because it was scrolled out of
 * view, so this picks the first byte in view rather than scrolling back.
 */
export const getGridEntryByte = (
	firstDisplayedByte: number,
	fileSize: number | undefined,
	isReadonly: boolean,
): number | undefined => {
	const last = getLastFocusableByte(fileSize, isReadonly);
	return last < 0 ? undefined : Math.max(0, Math.min(firstDisplayedByte, last));
};

/** Gets the announcement for a byte the user typed. */
const formatTypedBytes = (value: number | Uint8Array): string =>
	typeof value === "number" ? formatHexByte(value) : Array.from(value, formatHexByte).join(" ");

/** Characters typed in the decoded text may be several bytes in their encoding. */
export const getTypedEditAnnouncement = (
	strings: Pick<ILocalizedStrings, "announceInserted" | "announceReplaced">,
	edit:
		| { op: HexDocumentEditOp.Insert; value: number | Uint8Array }
		| { op: HexDocumentEditOp.Replace; value: number | Uint8Array; previous: number | Uint8Array },
): string =>
	edit.op === HexDocumentEditOp.Insert
		? formatString(strings.announceInserted, formatTypedBytes(edit.value))
		: formatString(
				strings.announceReplaced,
				formatTypedBytes(edit.previous),
				formatTypedBytes(edit.value),
			);

export type HostEditStrings = Pick<
	ILocalizedStrings,
	"announceUndo" | "announceRedo" | "announcePasted" | "oneByte" | "byteCount"
>;

/**
 * Gets the announcement for edits that the extension host applied, which
 * the user can't otherwise tell happened, since focus doesn't move to them.
 * Undo removes edits from the end of the list, while redo and paste add them.
 */
export const getHostEditsAnnouncement = (
	strings: HostEditStrings,
	previous: readonly HexDocumentEdit[],
	edits: readonly HexDocumentEdit[],
	reason: SetEditsReason,
): string | undefined => {
	const changed =
		reason === SetEditsReason.Undo
			? previous.slice(edits.length)
			: edits.length > previous.length
				? edits.slice(previous.length)
				: [];
	if (!changed.length) {
		return undefined;
	}

	let offset = Infinity;
	let bytes = 0;
	for (const edit of changed) {
		offset = Math.min(offset, edit.offset);
		if (edit.op !== HexDocumentEditOp.Delete) {
			bytes += edit.value.length;
		}
	}

	switch (reason) {
		case SetEditsReason.Undo:
			return formatString(strings.announceUndo, formatOffset(offset));
		case SetEditsReason.Redo:
			return formatString(strings.announceRedo, formatOffset(offset));
		case SetEditsReason.Paste:
			return formatString(
				strings.announcePasted,
				formatByteCount(strings, bytes),
				formatOffset(offset),
			);
	}
};

/** Gets the announcement for moving to a search result. */
export const getMatchAnnouncement = (
	strings: Pick<ILocalizedStrings, "announceMatch">,
	index: number,
	count: number,
	fileOffset: number,
): string =>
	formatString(
		strings.announceMatch,
		numberFormat.format(index + 1),
		numberFormat.format(count),
		formatOffset(fileOffset),
	);
