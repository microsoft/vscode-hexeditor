// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import type crypto from "crypto";
import { l10n, window } from "vscode";

declare function require(_name: "crypto"): typeof crypto;

const fillRandom = (bytes: Uint8Array<ArrayBuffer>) => {
	if (typeof globalThis.crypto?.getRandomValues === "function") {
		globalThis.crypto.getRandomValues(bytes);
		return;
	}

	// Node 18 (VS Code < 1.90) doesn't expose Web Crypto as a global.
	let nodeCrypto: typeof crypto;
	try {
		nodeCrypto = require("crypto");
	} catch {
		throw new Error("No secure random number generator is available");
	}
	nodeCrypto.randomFillSync(bytes);
};

/** Creates a random alphanumeric string, such as a CSP nonce. */
export function randomString(len = 32): string {
	const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	const bytes = new Uint8Array(len);
	fillRandom(bytes);
	let text = "";
	for (const byte of bytes) {
		text += possible.charAt(byte % possible.length);
	}
	return text;
}

/**
 * Serializes the value as JSON that can be inlined in a `<script>` element.
 * Escaping `<` prevents strings such as `</script>` from ending the element.
 */
export const toInlineScriptJson = (value: unknown): string =>
	JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * @description Opens the input box so the user can input which offset they want to go to
 */
export async function openOffsetInput(): Promise<string | undefined> {
	return window.showInputBox({
		placeHolder: "Enter offset to go to",
		validateInput: text => {
			return text.length > 8 || new RegExp("^[a-fA-F0-9]+$").test(text)
				? null
				: l10n.t("Invalid offset string");
		},
	});
}

/**
 * Gets the ArrayBuffer for a uint8array sized correctly for the array. TypedArrays
 * are allowed to point at subsets of the underlying ArrayBuffers.
 */
export const getCorrectArrayBuffer = (u8: Uint8Array<ArrayBuffer>): ArrayBuffer =>
	u8.byteLength === u8.buffer.byteLength
		? u8.buffer
		: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

/** Returns the number of bytes in the str when interpreted as utf-8 */
export const utf8Length = (str: string): number => {
	if (typeof Buffer !== "undefined") {
		return Buffer.byteLength(str);
	} else {
		// todo: maybe doing some loops by hand here would be faster? does it matter?
		return new Blob([str]).size;
	}
};

export const flattenBuffers = (buffers: readonly Uint8Array[]): Uint8Array => {
	let size = 0;
	for (const buffer of buffers) {
		size += buffer.byteLength;
	}

	const target = new Uint8Array(size);
	let offset = 0;
	for (const buffer of buffers) {
		target.set(buffer, offset);
		offset += buffer.byteLength;
	}

	return target;
};

export const getBaseName = (path: string): string => {
	let filename = path.split("/").pop()!;
	filename = filename.substring(0, filename.lastIndexOf(".")) || filename;
	return filename.replace(/[^a-z0-9]/gi, "");
};
