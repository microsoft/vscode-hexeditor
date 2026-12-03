import * as base64 from "js-base64";
import * as vscode from "vscode";
import { CopyFormat, ExtensionHostMessageHandler, MessageType } from "../shared/protocol";

interface QuickPickCopyFormat extends vscode.QuickPickItem {
	label: CopyFormat;
}

/** Formats the bytes as text for each "Copy As" format. */
export const copyAsFormatters: {
	[K in CopyFormat]: (buffer: Uint8Array, filename: string) => string;
} = {
	[CopyFormat.HexOctets]: formatAsHexOctets,
	[CopyFormat.Hex]: formatAsHex,
	[CopyFormat.Literal]: formatAsLiteral,
	[CopyFormat.Utf8]: formatAsText,
	[CopyFormat.C]: formatAsC,
	[CopyFormat.Go]: formatAsGo,
	[CopyFormat.Java]: formatAsJava,
	[CopyFormat.JSON]: formatAsJSON,
	[CopyFormat.Base64]: formatAsBase64,
};

/** The text a hex editor last put on the clipboard, and the bytes it copied. */
let lastCopy: { text: string; bytes: Uint8Array } | undefined;

/** Gets the bytes a hex editor copied, if the text is what it put on the clipboard. */
export const getCopiedBytes = (text: string): Uint8Array | undefined =>
	lastCopy?.text === text ? lastCopy.bytes : undefined;

/**
 * Gets whether the text is the only text the format makes from the bytes and
 * stands for no other bytes, so matching clipboard text must be those bytes.
 * Bytes that aren't valid UTF-8 copy as replacement characters, which could
 * equally have been copied from other bytes or from another app.
 */
const standsForBytes = (format: CopyFormat, text: string, bytes: Uint8Array) => {
	if (format !== CopyFormat.Utf8) {
		return true;
	}
	const encoded = new TextEncoder().encode(text);
	return encoded.length === bytes.length && encoded.every((b, i) => b === bytes[i]);
};

/** Copies the bytes to the clipboard in each "Copy As" format. */
export const copyAsFormats = {} as {
	[K in CopyFormat]: (buffer: Uint8Array, filename: string) => Promise<void>;
};
for (const format of Object.keys(copyAsFormatters) as CopyFormat[]) {
	copyAsFormats[format] = async (buffer, filename) => {
		const text = copyAsFormatters[format](buffer, filename);
		await vscode.env.clipboard.writeText(text);
		lastCopy = standsForBytes(format, text, buffer) ? { text, bytes: buffer.slice() } : undefined;
	};
}

export const copyAs = async (messaging: ExtensionHostMessageHandler): Promise<void> => {
	const formats: QuickPickCopyFormat[] = [
		{ label: CopyFormat.HexOctets },
		{ label: CopyFormat.Hex },
		{ label: CopyFormat.Literal },
		{ label: CopyFormat.Utf8 },
		{ label: CopyFormat.C },
		{ label: CopyFormat.Go },
		{ label: CopyFormat.Java },
		{ label: CopyFormat.JSON },
		{ label: CopyFormat.Base64 },
		{ label: "Configure HexEditor: Copy Type" as CopyFormat }
	];

	vscode.window.showQuickPick(formats).then(format => {
		if (format?.label == formats.at(-1)?.label) {
			vscode.commands.executeCommand('workbench.action.openSettings2', { query: '@id:hexeditor.copyType' });
		}
		else if (format) {
			messaging.sendEvent({ type: MessageType.TriggerCopyAs, format: format["label"] });
		}
	});
};

function formatAsText(buffer: Uint8Array) {
	return new TextDecoder().decode(buffer);
}

function formatAsHexOctets(buffer: Uint8Array) {
	return Array.from(buffer, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ")
}

function formatAsHex(buffer: Uint8Array) {
	return Array.from(buffer, b => b.toString(16).padStart(2, "0")).join("");
}

function formatAsLiteral(buffer: Uint8Array) {
	let encoded: string = "";
	const hexString = Array.from(buffer, b => b.toString(16).padStart(2, "0")).join("");
	const digits = hexString.match(/.{1,2}/g);
	if (digits) {
		encoded = "\\x" + digits.join("\\x");
	}

	return encoded;
}

function formatAsC(buffer: Uint8Array, filename: string) {
	const len = buffer.length;
	let content: string = `unsigned char ${filename}[${len}] =\n{`;

	for (let i = 0; i < len; ++i) {
		if (i % 8 == 0) {
			content += "\n\t";
		}
		const byte = buffer[i].toString(16).padStart(2, "0");
		content += `0x${byte}, `;
	}

	content += "\n};\n";

	if (typeof process !== "undefined" && process.platform === "win32") {
		content = content.replace(/\n/g, "\r\n");
	}

	return content;
}

function formatAsGo(buffer: Uint8Array, filename: string) {
	const len = buffer.length;
	let content: string = `// ${filename} (${len} bytes)\n`;
	content += `var ${filename} = []byte{`;

	for (let i = 0; i < len; ++i) {
		if (i % 8 == 0) {
			content += "\n\t";
		}
		const byte = buffer[i].toString(16).padStart(2, "0");
		content += `0x${byte}, `;
	}

	content += "\n}\n";

	if (typeof process !== "undefined" && process.platform === "win32") {
		content = content.replace(/\n/g, "\r\n");
	}

	return content;
}

function formatAsJava(buffer: Uint8Array, filename: string) {
	const len = buffer.length;
	let content: string = `byte ${filename}[] =\n{`;

	for (let i = 0; i < len; ++i) {
		if (i % 8 == 0) {
			content += "\n\t";
		}
		const byte = buffer[i].toString(16).padStart(2, "0");
		content += `0x${byte}, `;
	}

	content += "\n};\n";

	if (typeof process !== "undefined" && process.platform === "win32") {
		content = content.replace(/\n/g, "\r\n");
	}

	return content;
}

function formatAsJSON(buffer: Uint8Array) {
	return JSON.stringify(Array.from(buffer));
}

function formatAsBase64(buffer: Uint8Array) {
	return base64.fromUint8Array(buffer);
}
