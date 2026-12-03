// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license

import * as base64 from "js-base64";
import { CopyFormat } from "../../shared/protocol";

/** Ways the paste popup can decode pasted text into bytes. */
export const enum PasteEncoding {
	Base64 = "base64",
	Utf8 = "utf-8",
	Hex = "hex",
}

export const pasteEncodings = [PasteEncoding.Utf8, PasteEncoding.Base64, PasteEncoding.Hex];

export const pasteEncodingLabel: { [key in PasteEncoding]: string } = {
	[PasteEncoding.Base64]: "Base64",
	[PasteEncoding.Utf8]: "UTF-8",
	[PasteEncoding.Hex]: "Hex",
};

/** Pairs of hex digits, optionally separated by whitespace, as copied in the "Hex Octets" and "Hex" formats. */
const hexBytesRe = /^(?:\s*[0-9a-f]{2})+\s*$/i;

/** Gets whether the text can be decoded in the encoding. */
export const canDecodePaste: { [key in PasteEncoding]: (text: string) => boolean } = {
	[PasteEncoding.Base64]: text => base64.isValid(text),
	[PasteEncoding.Utf8]: () => true,
	[PasteEncoding.Hex]: text => hexBytesRe.test(text),
};

/** Decodes the text in the encoding. Throws if {@link canDecodePaste} is false. */
export const decodePaste: { [key in PasteEncoding]: (text: string) => Uint8Array } = {
	[PasteEncoding.Base64]: text => base64.toUint8Array(text),
	[PasteEncoding.Utf8]: text => new TextEncoder().encode(text),
	[PasteEncoding.Hex]: text => {
		if (!hexBytesRe.test(text)) {
			throw new Error("Not hex bytes");
		}
		const digits = text.replace(/\s/g, "");
		const bytes = new Uint8Array(digits.length / 2);
		for (let i = 0; i < bytes.length; i++) {
			bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
		}
		return bytes;
	},
};

/**
 * Picks the encoding the paste popup starts with: text pasted into the decoded
 * text is text, while text pasted into the bytes is usually bytes copied as
 * hex (the default copy format) or in the configured copy format.
 */
export const getDefaultPasteEncoding = (
	text: string,
	intoDecodedText: boolean,
	copyType: CopyFormat,
): PasteEncoding => {
	if (intoDecodedText) {
		return PasteEncoding.Utf8;
	}
	if (copyType === CopyFormat.Base64 && canDecodePaste[PasteEncoding.Base64](text)) {
		return PasteEncoding.Base64;
	}
	if (canDecodePaste[PasteEncoding.Hex](text)) {
		return PasteEncoding.Hex;
	}
	return PasteEncoding.Utf8;
};

/** Decodes the text in the encoding the paste popup starts with. */
export const decodePasteByDefault = (
	text: string,
	intoDecodedText: boolean,
	copyType: CopyFormat,
): Uint8Array => decodePaste[getDefaultPasteEncoding(text, intoDecodedText, copyType)](text);
