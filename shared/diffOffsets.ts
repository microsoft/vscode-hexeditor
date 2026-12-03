/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { HexDecorator, HexDecoratorType } from "./decorators";
import { FromWebviewMessage, MessageType, ToWebviewMessage } from "./protocol";
import { binarySearch } from "./util/binarySearch";
import { Range } from "./util/range";

interface IPaddingRun {
	/** Display offset of the first padding cell. */
	start: number;
	/** Display offset after the last padding cell. */
	end: number;
	/** File offset of the byte shown after the padding. */
	fileOffset: number;
}

const runByStart = binarySearch<IPaddingRun>(r => r.start);
const runByFileOffset = binarySearch<IPaddingRun>(r => r.fileOffset);

/**
 * Maps between the offsets the hex diff view displays, which count the empty
 * cells that pad each side to line up with the other side, and offsets in
 * the file. Outside of the diff view there's no padding, so both are equal.
 */
export class DisplayOffsetMap {
	private readonly runs: IPaddingRun[] = [];

	/** @param decorators Diff decorators; their `Empty` ranges are the padding. */
	constructor(decorators: readonly HexDecorator[]) {
		const empty = decorators
			.filter(d => d.type === HexDecoratorType.Empty && d.range.end > d.range.start)
			.map(d => d.range)
			.sort((a, b) => a.start - b.start);

		let padding = 0;
		for (const { start, end } of empty) {
			const last = this.runs[this.runs.length - 1];
			if (last && start <= last.end) {
				padding += Math.max(0, end - last.end);
				last.end = Math.max(last.end, end);
			} else {
				this.runs.push({ start, end, fileOffset: start - padding });
				padding += end - start;
			}
		}
	}

	/** Whether any cells are padding. */
	public get hasPadding(): boolean {
		return this.runs.length > 0;
	}

	/** Whether the cell at the display offset is padding rather than a byte of the file. */
	public isPadding(display: number): boolean {
		const run = this.runs[runByStart(display + 1, this.runs) - 1];
		return !!run && display < run.end;
	}

	/**
	 * Gets the number of bytes of the file displayed before the display offset.
	 * That's the file offset of a byte, and the file offset of the byte after
	 * the padding for padding cells. Ranges map as `[toFile(start), toFile(end))`.
	 */
	public toFile(display: number): number {
		const run = this.runs[runByStart(display + 1, this.runs) - 1];
		if (!run) {
			return display;
		}
		return run.fileOffset + Math.max(0, display - run.end);
	}

	/** Gets the file offset of the byte at the display offset, if it's not padding. */
	public toFileByte(display: number): number | undefined {
		return this.isPadding(display) ? undefined : this.toFile(display);
	}

	/** Gets the display offset of the byte at the file offset. */
	public toDisplay(fileOffset: number): number {
		const run = this.runs[runByFileOffset(fileOffset + 1, this.runs) - 1];
		return run ? run.end + fileOffset - run.fileOffset : fileOffset;
	}

	/**
	 * Gets the address shown for the display row `[start, start + length)`: the
	 * file offset of its first byte, or undefined if the row is all padding.
	 */
	public getRowAddress(start: number, length: number): number | undefined {
		const first = this.toFile(start);
		return this.toFile(start + length) > first ? first : undefined;
	}
}

/**
 * Gets the differences between the sides of a diff, in display offsets: runs
 * of adjacent inserted, deleted, or padding bytes. Both sides line up, so they
 * have the same differences.
 */
export const getDifferences = (decorators: readonly HexDecorator[]): Range[] => {
	const ranges = decorators
		.map(d => d.range)
		.filter(r => r.end > r.start)
		.sort((a, b) => a.start - b.start);

	const differences: Range[] = [];
	for (const { start, end } of ranges) {
		const last = differences[differences.length - 1];
		if (last && start <= last.end) {
			differences[differences.length - 1] = new Range(last.start, Math.max(last.end, end));
		} else {
			differences.push(new Range(start, end));
		}
	}
	return differences;
};

const differenceByStart = binarySearch<Range>(r => r.start);

/**
 * Gets the index of the difference to go to from the display offset: the
 * first one starting after it, or the last one starting before it. Wraps
 * around at either end. Returns undefined if there are no differences.
 */
export const findDifference = (
	differences: readonly Range[],
	from: number,
	direction: 1 | -1,
): number | undefined => {
	if (!differences.length) {
		return undefined;
	}

	if (direction === 1) {
		const next = differenceByStart(from + 1, differences);
		return next === differences.length ? 0 : next;
	}

	const previous = differenceByStart(from, differences) - 1;
	return previous < 0 ? differences.length - 1 : previous;
};

/**
 * Converts the display offsets in a message the webview sends to the
 * extension host into file offsets. Padding has no file offset, so it's
 * neither hovered nor inspected, and isn't copied.
 */
export const toFileOffsets = (
	message: FromWebviewMessage,
	map: DisplayOffsetMap,
): FromWebviewMessage => {
	if (!map.hasPadding) {
		return message;
	}

	switch (message.type) {
		case MessageType.SetInspectByte:
			// A selection maps as a range, which starts at its first byte of the file.
			if (message.offset !== undefined && message.end !== undefined) {
				return { ...message, offset: map.toFile(message.offset), end: map.toFile(message.end) };
			}
			return {
				...message,
				offset: message.offset === undefined ? undefined : map.toFileByte(message.offset),
			};
		case MessageType.SetHoveredByte:
			return {
				...message,
				hovered: message.hovered === undefined ? undefined : map.toFileByte(message.hovered),
			};
		case MessageType.SetSelectedCount:
			return {
				...message,
				focused: message.focused === undefined ? undefined : map.toFileByte(message.focused),
			};
		case MessageType.DoCopy:
			return {
				...message,
				selections: message.selections
					.map(([from, to]): [number, number] => [map.toFile(from), map.toFile(to)])
					.filter(([from, to]) => to > from),
			};
		default:
			return message;
	}
};

/** Converts the file offsets in a message from the extension host into display offsets. */
export const toDisplayOffsets = (
	message: ToWebviewMessage,
	map: DisplayOffsetMap,
): ToWebviewMessage => {
	if (!map.hasPadding) {
		return message;
	}

	switch (message.type) {
		case MessageType.GoToOffset:
		case MessageType.SetFocusedByte:
			return { ...message, offset: map.toDisplay(message.offset) };
		case MessageType.SetFocusedByteRange:
			return {
				...message,
				startingOffset: map.toDisplay(message.startingOffset),
				endingOffset: map.toDisplay(message.endingOffset),
			};
		case MessageType.SearchProgress:
			return {
				...message,
				data: {
					...message.data,
					results: message.data.results.map(r => ({
						...r,
						from: map.toDisplay(r.from),
						// Don't include padding after the last matched byte.
						to: r.to > r.from ? map.toDisplay(r.to - 1) + 1 : map.toDisplay(r.from),
					})),
				},
			};
		default:
			return message;
	}
};
