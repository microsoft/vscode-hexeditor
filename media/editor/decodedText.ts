/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { ebcdic037, ebcdic1047, ebcdic1140, ebcdic500, ibm437 } from "./codePages";

/** How a cell of the decoded text shows its byte. */
export const enum DecodedKind {
	/** A printable character. */
	Character,
	/**
	 * A symbol: a control picture, or a placeholder for bytes that aren't a
	 * printable character or aren't valid in the encoding.
	 */
	Symbol,
}

/** Decoded text of bytes, with one cell for each byte. */
export interface IDecodedCells {
	readonly text: readonly string[];
	readonly kinds: Uint8Array;
}

/** Shown for bytes that aren't printable characters. */
export const placeholder = ".";

/** Shown for bytes that aren't valid in the encoding. */
export const replacementCharacter = "\ufffd";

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
	} else if (codePoint === 0x85) {
		return "\u2424"; // ␤ for NEL, the line break of EBCDIC
	}
	return undefined;
};

type Glyph = readonly [text: string, kind: DecodedKind];

const nonPrintable = /\p{C}/u;
const combiningMark = /\p{M}/u;
const glyphs = [new Map<number, Glyph>(), new Map<number, Glyph>()];

/** Gets how a cell shows a decoded character. */
const getGlyph = (codePoint: number, renderControlCharacters: boolean): Glyph => {
	const cache = glyphs[renderControlCharacters ? 1 : 0];
	let glyph = cache.get(codePoint);
	if (glyph === undefined) {
		const char = String.fromCodePoint(codePoint);
		const picture = renderControlCharacters ? getControlPicture(codePoint) : undefined;
		glyph =
			picture !== undefined
				? [picture, DecodedKind.Symbol]
				: codePoint === 0xfffd
					? [replacementCharacter, DecodedKind.Symbol]
					: nonPrintable.test(char)
						? [placeholder, DecodedKind.Symbol]
						: combiningMark.test(char)
							? // There's no character before it in the cell to combine with.
								["\u25cc" + char, DecodedKind.Character]
							: [char, DecodedKind.Character];
		cache.set(codePoint, glyph);
	}
	return glyph;
};

/** Writes the cells of bytes. */
class CellWriter implements IDecodedCells {
	public readonly text: string[];
	public readonly kinds: Uint8Array;

	constructor(
		length: number,
		private readonly renderControlCharacters: boolean,
	) {
		this.text = new Array<string>(length).fill("");
		this.kinds = new Uint8Array(length);
	}

	/** Sets the cell of a byte that's a character. */
	public character(index: number, codePoint: number) {
		[this.text[index], this.kinds[index]] = getGlyph(codePoint, this.renderControlCharacters);
	}

	/** Sets the cell of a byte that isn't text, such as non-ASCII bytes in ASCII. */
	public placeholder(index: number) {
		this.text[index] = placeholder;
		this.kinds[index] = DecodedKind.Symbol;
	}
}

interface IDecoder {
	decode(cells: CellWriter, bytes: Uint8Array): void;
}

/** ASCII, showing printable characters and placeholders for other bytes, as the editor always has. */
const ascii: IDecoder = {
	decode(cells, bytes) {
		for (let i = 0; i < bytes.length; i++) {
			if (bytes[i] < 0x80) {
				cells.character(i, bytes[i]);
			} else {
				cells.placeholder(i);
			}
		}
	},
};

/** Decodes an encoding with one byte per character, from the characters of each byte value. */
const singleByte = (chars: string): IDecoder => ({
	decode(cells, bytes) {
		for (let i = 0; i < bytes.length; i++) {
			cells.character(i, chars.charCodeAt(bytes[i]));
		}
	},
});

/** Gets the characters of each byte value from a single-byte encoding of TextDecoder. */
const fromTextDecoder = (label: string) =>
	new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i));

/** ISO-8859-1, which TextDecoder treats as windows-1252, maps each byte to the same code point. */
const latin1 = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join("");

/** An encoding the decoded text can be shown in. */
export interface IDecodedTextEncoding {
	/** Value of the `hexeditor.decodedTextEncoding` setting. */
	readonly id: string;
	readonly label: string;
	readonly createDecoder: () => IDecoder;
}

export const defaultDecodedTextEncoding = "ascii";

/** Encodings the decoded text can be shown in, in the order the settings show them. */
export const decodedTextEncodings: readonly IDecodedTextEncoding[] = [
	{ id: "ascii", label: "ASCII", createDecoder: () => ascii },
	...(
		[
			["windows-1252", "Windows-1252"],
			["iso-8859-1", "ISO-8859-1"],
			["iso-8859-15", "ISO-8859-15"],
			["macintosh", "Mac Roman"],
			["ibm437", "IBM437 (DOS)"],
			["windows-1250", "Windows-1250"],
			["iso-8859-2", "ISO-8859-2"],
			["windows-1251", "Windows-1251"],
			["koi8-r", "KOI8-R"],
			["koi8-u", "KOI8-U"],
			["ibm866", "IBM866"],
			["windows-1253", "Windows-1253"],
			["iso-8859-7", "ISO-8859-7"],
			["windows-1254", "Windows-1254"],
			["windows-1255", "Windows-1255"],
			["windows-1256", "Windows-1256"],
			["windows-1257", "Windows-1257"],
			["windows-1258", "Windows-1258"],
			["windows-874", "Windows-874"],
		] as const
	).map(([id, label]) => ({
		id,
		label,
		createDecoder: () =>
			singleByte(id === "iso-8859-1" ? latin1 : id === "ibm437" ? ibm437 : fromTextDecoder(id)),
	})),
	{ id: "ibm037", label: "EBCDIC 037", createDecoder: () => singleByte(ebcdic037) },
	{ id: "ibm500", label: "EBCDIC 500", createDecoder: () => singleByte(ebcdic500) },
	{ id: "ibm1047", label: "EBCDIC 1047", createDecoder: () => singleByte(ebcdic1047) },
	{ id: "ibm1140", label: "EBCDIC 1140", createDecoder: () => singleByte(ebcdic1140) },
];

const decoders = new Map<string, IDecoder>();

/** Gets the decoder of an encoding, or of ASCII for unknown encodings. */
const getDecoder = (encoding: string): IDecoder => {
	let decoder = decoders.get(encoding);
	if (decoder === undefined) {
		const definition = decodedTextEncodings.find(e => e.id === encoding);
		try {
			decoder = definition?.createDecoder() ?? ascii;
		} catch {
			decoder = ascii; // TextDecoder doesn't support the encoding
		}
		decoders.set(encoding, decoder);
	}
	return decoder;
};

/** Decodes bytes into cells of the decoded text. */
export const decodeCells = (
	encoding: string,
	renderControlCharacters: boolean,
	bytes: Uint8Array,
): IDecodedCells => {
	const cells = new CellWriter(bytes.length, renderControlCharacters);
	getDecoder(encoding).decode(cells, bytes);
	return cells;
};
