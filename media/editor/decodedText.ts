/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { ebcdic037, ebcdic1047, ebcdic1140, ebcdic500, ibm437 } from "./codePages";

/** How a cell of the decoded text shows its byte. */
export const enum DecodedKind {
	/** The first byte of a printable character, which shows the character. */
	Character,
	/**
	 * A byte shown as a symbol: a control picture, or a placeholder for bytes
	 * that aren't a printable character or aren't valid in the encoding.
	 */
	Symbol,
	/** A byte after the first one of a character. */
	Continuation,
}

/** Decoded text of a range of bytes, with one cell for each byte. */
export interface IDecodedCells {
	/** Text of each byte's cell. Continuation bytes have none. */
	readonly text: readonly string[];
	readonly kinds: Uint8Array;
	/** Number of bytes of the character that starts at each byte, or 0 for continuation bytes. */
	readonly lengths: Uint8Array;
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

/** Writes the cells of the bytes between `start` and `end`, ignoring the bytes around them. */
class CellWriter implements IDecodedCells {
	public readonly text: string[];
	public readonly kinds: Uint8Array;
	public readonly lengths: Uint8Array;

	constructor(
		private readonly start: number,
		private readonly end: number,
		private readonly renderControlCharacters: boolean,
	) {
		this.text = new Array<string>(end - start).fill("");
		this.kinds = new Uint8Array(end - start).fill(DecodedKind.Continuation);
		this.lengths = new Uint8Array(end - start);
	}

	/** Sets the cells of a character encoded by `length` bytes at `index`. */
	public character(index: number, length: number, codePoint: number) {
		const [text, kind] = getGlyph(codePoint, this.renderControlCharacters);
		this.set(index, length, text, kind);
	}

	/** Sets the cells of bytes at `index` that aren't valid in the encoding. */
	public invalid(index: number, length = 1) {
		this.set(index, length, replacementCharacter, DecodedKind.Symbol);
	}

	/** Sets the cell of a byte that isn't text, such as non-ASCII bytes in ASCII. */
	public placeholder(index: number) {
		this.set(index, 1, placeholder, DecodedKind.Symbol);
	}

	private set(index: number, length: number, text: string, kind: DecodedKind) {
		const from = Math.max(index, this.start);
		const to = Math.min(index + length, this.end);
		for (let i = from; i < to; i++) {
			const cell = i - this.start;
			this.text[cell] = i === index ? text : "";
			this.kinds[cell] = i === index ? kind : DecodedKind.Continuation;
			this.lengths[cell] = i === index ? length : 0;
		}
	}
}

interface IDecoder {
	/** Bytes before a range that decoding needs, to find characters that start before it. */
	readonly lookbehind: number;
	/** Bytes after a range that decoding needs, to finish characters that end after it. */
	readonly lookahead: number;
	/**
	 * Decodes the bytes between `start` and `end`, with the bytes around them as
	 * context. `offset` is the file offset of the first byte.
	 */
	decode(cells: CellWriter, bytes: Uint8Array, start: number, end: number, offset: number): void;
	/** Encodes a character, if the encoding has it. */
	encode(char: string): Uint8Array | undefined;
}

/** Encodes ASCII characters, for encodings that are supersets of ASCII. */
const encodeAscii = (char: string) =>
	char.length === 1 && char.charCodeAt(0) < 0x80 ? Uint8Array.of(char.charCodeAt(0)) : undefined;

/** ASCII, showing printable characters and placeholders for other bytes, as the editor always has. */
const ascii: IDecoder = {
	lookbehind: 0,
	lookahead: 0,
	decode(cells, bytes, start, end) {
		for (let i = start; i < end; i++) {
			if (bytes[i] < 0x80) {
				cells.character(i, 1, bytes[i]);
			} else {
				cells.placeholder(i);
			}
		}
	},
	// Like the editor always has, typing a character enters its code as a byte.
	encode: char => (char.length === 1 ? Uint8Array.of(char.charCodeAt(0)) : undefined),
};

/** Decodes an encoding with one byte per character, from the characters of each byte value. */
const singleByte = (chars: string): IDecoder => {
	let bytesByChar: Map<string, number> | undefined;
	return {
		lookbehind: 0,
		lookahead: 0,
		decode(cells, bytes, start, end) {
			for (let i = start; i < end; i++) {
				cells.character(i, 1, chars.charCodeAt(bytes[i]));
			}
		},
		encode(char) {
			if (!bytesByChar) {
				bytesByChar = new Map();
				for (let byte = 255; byte >= 0; byte--) {
					if (chars[byte] !== replacementCharacter) {
						bytesByChar.set(chars[byte], byte);
					}
				}
			}
			const byte = bytesByChar.get(char);
			return byte === undefined ? undefined : Uint8Array.of(byte);
		},
	};
};

/** Gets the characters of each byte value from a single-byte encoding of TextDecoder. */
const fromTextDecoder = (label: string) =>
	new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i));

/** ISO-8859-1, which TextDecoder treats as windows-1252, maps each byte to the same code point. */
const latin1 = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join("");

/** Decodes UTF-8 like TextDecoder does, with an invalid cell for each maximal invalid subpart. */
const utf8: IDecoder = {
	// UTF-8 synchronizes itself: characters are at most four bytes long, and
	// none that starts more than three bytes before a range reaches into it.
	lookbehind: 3,
	lookahead: 3,
	decode(cells, bytes, start, end) {
		let i = 0;
		while (i < end) {
			const b = bytes[i];
			let needed: number;
			let codePoint: number;
			let lower = 0x80;
			let upper = 0xbf;
			if (b < 0x80) {
				cells.character(i++, 1, b);
				continue;
			} else if (b >= 0xc2 && b <= 0xdf) {
				needed = 1;
				codePoint = b & 0x1f;
			} else if (b >= 0xe0 && b <= 0xef) {
				needed = 2;
				codePoint = b & 0xf;
				lower = b === 0xe0 ? 0xa0 : 0x80;
				upper = b === 0xed ? 0x9f : 0xbf;
			} else if (b >= 0xf0 && b <= 0xf4) {
				needed = 3;
				codePoint = b & 0x7;
				lower = b === 0xf0 ? 0x90 : 0x80;
				upper = b === 0xf4 ? 0x8f : 0xbf;
			} else {
				cells.invalid(i++);
				continue;
			}

			let length = 1;
			for (; length <= needed; length++) {
				const c = bytes[i + length];
				if (c === undefined || c < lower || c > upper) {
					break;
				}
				codePoint = (codePoint << 6) | (c & 0x3f);
				lower = 0x80;
				upper = 0xbf;
			}

			if (length > needed) {
				cells.character(i, length, codePoint);
			} else {
				cells.invalid(i, length);
			}
			i += length;
		}
	},
	encode: char => new TextEncoder().encode(char),
};

/** Decodes UTF-16, whose code units start at even file offsets. */
const utf16 = (littleEndian: boolean): IDecoder => ({
	lookbehind: 3,
	lookahead: 3,
	decode(cells, bytes, start, end, offset) {
		const unit = (i: number) =>
			littleEndian ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
		for (let i = offset % 2; i < end;) {
			if (i + 1 >= bytes.length) {
				cells.invalid(i++);
				continue;
			}

			const u = unit(i);
			if (u >= 0xd800 && u <= 0xdbff && i + 3 < bytes.length) {
				const low = unit(i + 2);
				if (low >= 0xdc00 && low <= 0xdfff) {
					cells.character(i, 4, 0x10000 + ((u - 0xd800) << 10) + (low - 0xdc00));
					i += 4;
					continue;
				}
			}

			if (u >= 0xd800 && u <= 0xdfff) {
				cells.invalid(i, 2);
			} else {
				cells.character(i, 2, u);
			}
			i += 2;
		}
	},
	encode(char) {
		const bytes = new Uint8Array(char.length * 2);
		const view = new DataView(bytes.buffer);
		for (let i = 0; i < char.length; i++) {
			view.setUint16(i * 2, char.charCodeAt(i), littleEndian);
		}
		return bytes;
	},
});

/**
 * Decodes an ASCII-compatible encoding with characters of several bytes, such
 * as Shift_JIS, by finding the bytes of each character and decoding them with
 * TextDecoder.
 *
 * Their bytes after the first can also be first bytes, so characters that
 * start before a range can only be found by decoding from a byte that can't be
 * part of a longer character. Decoding starts at the last such byte, up to
 * `lookbehind` bytes before the range.
 */
const multiByte = (
	label: string,
	getLength: (bytes: Uint8Array, i: number) => number,
	isBoundary: (byte: number) => boolean,
): IDecoder => {
	const decoder = new TextDecoder(label);
	const codePoints = new Map<number, number>();
	const decodeCharacter = (bytes: Uint8Array, i: number, length: number) => {
		let key = length;
		for (let k = 0; k < length; k++) {
			key = key * 256 + bytes[i + k];
		}
		let codePoint = codePoints.get(key);
		if (codePoint === undefined) {
			const text = decoder.decode(bytes.subarray(i, i + length));
			const first = text.codePointAt(0);
			codePoint =
				first === undefined || first === 0xfffd || String.fromCodePoint(first) !== text
					? -1
					: first;
			codePoints.set(key, codePoint);
		}
		return codePoint;
	};

	return {
		lookbehind: 256,
		lookahead: 3,
		decode(cells, bytes, start, end) {
			let i = start - 1;
			while (i > 0 && !isBoundary(bytes[i])) {
				i--;
			}
			i = Math.max(i, 0);

			while (i < end) {
				const length = getLength(bytes, i);
				const codePoint = i + length <= bytes.length ? decodeCharacter(bytes, i, length) : -1;
				if (codePoint === -1) {
					cells.invalid(i++);
				} else {
					cells.character(i, length, codePoint);
					i += length;
				}
			}
		},
		// Browsers can only encode UTF-8, and characters of these encodings are
		// typed with input methods, which don't type into the hex editor.
		encode: encodeAscii,
	};
};

const inRange = (b: number, from: number, to: number) => b >= from && b <= to;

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
	{ id: "utf-8", label: "UTF-8", createDecoder: () => utf8 },
	{ id: "utf-16le", label: "UTF-16 LE", createDecoder: () => utf16(true) },
	{ id: "utf-16be", label: "UTF-16 BE", createDecoder: () => utf16(false) },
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
	{
		id: "shift_jis",
		label: "Shift_JIS",
		createDecoder: () =>
			multiByte(
				"shift_jis",
				(bytes, i) => (inRange(bytes[i], 0x81, 0x9f) || inRange(bytes[i], 0xe0, 0xfc) ? 2 : 1),
				b => b < 0x40,
			),
	},
	{
		id: "euc-jp",
		label: "EUC-JP",
		createDecoder: () =>
			multiByte(
				"euc-jp",
				(bytes, i) =>
					bytes[i] === 0x8f ? 3 : bytes[i] === 0x8e || inRange(bytes[i], 0xa1, 0xfe) ? 2 : 1,
				b => b < 0x80,
			),
	},
	{
		id: "gb18030",
		label: "GB18030",
		createDecoder: () =>
			multiByte(
				"gb18030",
				(bytes, i) =>
					inRange(bytes[i], 0x81, 0xfe) ? (inRange(bytes[i + 1], 0x30, 0x39) ? 4 : 2) : 1,
				b => b < 0x30,
			),
	},
	{
		id: "big5",
		label: "Big5",
		createDecoder: () =>
			multiByte(
				"big5",
				(bytes, i) => (inRange(bytes[i], 0x81, 0xfe) ? 2 : 1),
				b => b < 0x40,
			),
	},
	{
		id: "euc-kr",
		label: "EUC-KR",
		createDecoder: () =>
			multiByte(
				"euc-kr",
				(bytes, i) => (inRange(bytes[i], 0x81, 0xfe) ? 2 : 1),
				b => b < 0x41,
			),
	},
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

/** Gets how many bytes before and after a range decoding it in the encoding needs. */
export const getDecodingContext = (encoding: string): { lookbehind: number; lookahead: number } =>
	getDecoder(encoding);

/**
 * Encodes a character typed into the decoded text, or returns undefined if the
 * encoding doesn't have it.
 */
export const encodeCharacter = (encoding: string, char: string): Uint8Array | undefined =>
	[...char].length === 1 ? getDecoder(encoding).encode(char) : undefined;

/**
 * Decodes the bytes between `start` and `end` into cells of the decoded text.
 * The bytes around them are context, for characters that cross the range's
 * edges. `offset` is the file offset of the first byte.
 */
export const decodeCells = (
	encoding: string,
	renderControlCharacters: boolean,
	bytes: Uint8Array,
	start = 0,
	end = bytes.length,
	offset = 0,
): IDecodedCells => {
	const cells = new CellWriter(start, end, renderControlCharacters);
	getDecoder(encoding).decode(cells, bytes, start, end, offset);
	return cells;
};
