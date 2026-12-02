/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

export interface INavigationState {
	/** Currently focused byte. */
	byte: number;
	columnWidth: number;
	/** Number of bytes visible in the editor. */
	displayedBytes: number;
	fileSize: number | undefined;
	isMac: boolean;
}

/**
 * Gets how many bytes a key press moves the focused byte by, or 0 if the key
 * doesn't navigate. The result can move past the start or end of the file, so
 * the caller should clamp the new position.
 */
export const getNavigationDelta = (
	e: Pick<KeyboardEvent, "key" | "metaKey" | "altKey">,
	{ byte, columnWidth, displayedBytes, fileSize, isMac }: INavigationState,
): number => {
	const lastByte = fileSize === undefined ? byte + displayedBytes : fileSize - 1;

	// Like the text editor on macOS, Cmd+Left/Right go to the start/end of the
	// row and Cmd+Up/Down go to the start/end of the file.
	if (isMac && e.metaKey) {
		const rowStart = byte - (byte % columnWidth);
		switch (e.key) {
			case "ArrowLeft":
				return rowStart - byte;
			case "ArrowRight":
				return Math.min(rowStart + columnWidth - 1, lastByte) - byte;
			case "ArrowUp":
				return -byte;
			case "ArrowDown":
				return lastByte - byte;
		}
	}

	let delta = 0;
	switch (e.key) {
		case "ArrowLeft":
			delta = -1;
			break;
		case "ArrowRight":
			delta = 1;
			break;
		case "ArrowDown":
			delta = columnWidth;
			break;
		case "ArrowUp":
			delta = -columnWidth;
			break;
		case "Home":
			delta = -byte;
			break;
		case "End":
			delta = lastByte - byte;
			break;
		case "PageUp":
			delta = -displayedBytes;
			break;
		case "PageDown":
		case "Space":
			delta = displayedBytes;
			break;
	}

	return e.altKey ? delta * 8 : delta;
};
