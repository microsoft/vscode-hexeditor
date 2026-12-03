/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { getAsciiCharacter } from "./util";

/** How a byte is shown in the decoded text. */
export interface IDecodedByte {
	text: string;
	/** Whether the text is a symbol for the byte, rather than the character it encodes. */
	isSymbol: boolean;
}

/** Shown in the decoded text for bytes that have no printable character or symbol. */
export const placeholder = ".";

/**
 * Gets the symbol for a C0 control character, a space or DEL from the Unicode
 * Control Pictures block, such as ␀ for NUL or ␊ for a line feed. VS Code's
 * `editor.renderControlCharacters` uses the same symbols for control characters.
 */
export const getControlPicture = (codePoint: number): string | undefined => {
	if (codePoint < 0x20) {
		return String.fromCharCode(0x2400 + codePoint);
	} else if (codePoint === 0x20) {
		return "\u2423"; // ␣, which is easier to read than ␠
	} else if (codePoint === 0x7f) {
		return "\u2421"; // ␡
	}
	return undefined;
};

/** Gets how a byte is shown in the decoded text, decoded as ASCII. */
export const decodeAsciiByte = (byte: number, renderControlCharacters: boolean): IDecodedByte => {
	const picture = renderControlCharacters ? getControlPicture(byte) : undefined;
	if (picture !== undefined) {
		return { text: picture, isSymbol: true };
	}

	const char = getAsciiCharacter(byte);
	return char === undefined
		? { text: placeholder, isSymbol: true }
		: { text: char, isSymbol: false };
};
