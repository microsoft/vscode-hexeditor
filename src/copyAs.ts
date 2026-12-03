import * as base64 from "js-base64";
import * as vscode from "vscode";
import { CopyFormat, ExtensionHostMessageHandler, MessageType } from "../shared/protocol";

interface QuickPickCopyFormat extends vscode.QuickPickItem {
	label: CopyFormat;
}

/** A run of copied bytes: where it starts in the document, and how many bytes it has. */
export interface CopiedRange {
	offset: number;
	length: number;
}

/**
 * Formats copied bytes as text. The ranges split the buffer into the runs of a
 * multi-range selection; without them, it's one run starting at offset 0.
 */
type CopyFormatter = (
	buffer: Uint8Array,
	filename: string,
	ranges?: readonly CopiedRange[],
) => string;

/** Formats the bytes as text for each "Copy As" format. */
export const copyAsFormatters: { [K in CopyFormat]: CopyFormatter } = {
	[CopyFormat.HexOctets]: formatAsHexOctets,
	[CopyFormat.Hex]: formatAsHex,
	[CopyFormat.Literal]: formatAsLiteral,
	[CopyFormat.Utf8]: formatAsText,
	[CopyFormat.C]: formatAsC,
	[CopyFormat.Go]: formatAsGo,
	[CopyFormat.Java]: formatAsJava,
	[CopyFormat.JSON]: formatAsJSON,
	[CopyFormat.Base64]: formatAsBase64,
	[CopyFormat.HexDump]: formatAsHexDump,
};

/** The text a hex editor last put on the clipboard, and the bytes it copied. */
let lastCopy: { text: string; bytes: Uint8Array } | undefined;

/** Gets the bytes a hex editor copied, if the text is what it put on the clipboard. */
export const getCopiedBytes = (text: string): Uint8Array | undefined =>
	lastCopy?.text === text ? lastCopy.bytes : undefined;

/** Copies the bytes to the clipboard in each "Copy As" format. */
export const copyAsFormats = {} as {
	[K in CopyFormat]: (...args: Parameters<CopyFormatter>) => Promise<void>;
};
for (const format of Object.keys(copyAsFormatters) as CopyFormat[]) {
	copyAsFormats[format] = async (buffer, filename, ranges) => {
		const text = copyAsFormatters[format](buffer, filename, ranges);
		await vscode.env.clipboard.writeText(text);
		lastCopy = { text, bytes: buffer.slice() };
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
		{ label: CopyFormat.HexDump },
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

const hexDumpBytesPerLine = 16;

const formatHexDumpOffset = (offset: number) => offset.toString(16).padStart(8, "0");

/**
 * Formats the bytes like `hexdump -C -v`: lines with the offset, 16 bytes in
 * two groups of 8, and the printable ASCII characters, then the offset after
 * the last byte. Lines start at the offset of the copied bytes, as they do for
 * `hexdump -C -v -s <offset> -n <length>`, and each range of a multi-range
 * selection gets its own block.
 */
function formatAsHexDump(
	buffer: Uint8Array,
	_filename: string,
	ranges: readonly CopiedRange[] = [{ offset: 0, length: buffer.length }],
) {
	const eol = typeof process !== "undefined" && process.platform === "win32" ? "\r\n" : "\n";
	const blocks: string[] = [];
	let start = 0;
	for (const { offset, length } of ranges) {
		const bytes = buffer.subarray(start, start + length);
		start += length;
		if (!bytes.length) {
			continue;
		}

		let block = "";
		for (let i = 0; i < bytes.length; i += hexDumpBytesPerLine) {
			const line = bytes.subarray(i, i + hexDumpBytesPerLine);
			let hex = "";
			let ascii = "";
			for (let j = 0; j < hexDumpBytesPerLine; j++) {
				hex += j < line.length ? line[j].toString(16).padStart(2, "0") + " " : "   ";
				if (j === hexDumpBytesPerLine / 2 - 1) {
					hex += " ";
				}
			}
			for (const byte of line) {
				ascii += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : ".";
			}
			block += `${formatHexDumpOffset(offset + i)}  ${hex} |${ascii}|${eol}`;
		}
		block += formatHexDumpOffset(offset + bytes.length) + eol;
		blocks.push(block);
	}

	return blocks.join(eol);
}
