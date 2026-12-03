/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import {
	CopyFormat,
	ExtensionHostMessageHandler,
	FromWebviewMessage,
	MessageType,
	PasteMode,
	ToWebviewMessage,
} from "../../shared/protocol";
import { HexDocument } from "../hexDocument";
import { copyAsFormats } from "../copyAs";
import { HexEditorProvider } from "../hexEditorProvider";
import { getTestFileAccessor } from "./util";

describe("HexEditorProvider clipboard and delete", () => {
	const makeDocument = async (content: number[], supportsLengthChanges = true) =>
		new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(content)),
				isFiniteSize: true,
				supportsLengthChanges,
			}),
			false,
			0,
		);

	const sendMessage = (document: HexDocument, message: FromWebviewMessage) => {
		const provider = new HexEditorProvider({} as any, {} as any, {} as any, {} as any);
		const messaging = { sendEvent: () => {} } as unknown as ExtensionHostMessageHandler;
		return (provider as any).onMessage(messaging, document, message) as Promise<
			ToWebviewMessage | undefined
		>;
	};

	let previousClipboard: string;
	before(async () => {
		previousClipboard = await vscode.env.clipboard.readText();
	});
	after(() => vscode.env.clipboard.writeText(previousClipboard));

	describe("copy", () => {
		it("copies the bytes the editor shows, including unsaved edits", async () => {
			const document = await makeDocument([0, 1, 2, 3]);
			document.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([0xaa]) },
				{
					op: HexDocumentEditOp.Replace,
					offset: 2,
					previous: new Uint8Array([1]),
					value: new Uint8Array([0xff]),
				},
			]);

			await sendMessage(document, {
				type: MessageType.DoCopy,
				selections: [[0, 5]],
				format: CopyFormat.Hex,
			});

			expect(await vscode.env.clipboard.readText()).to.equal("aa00ff0203");
		});

		it("copies a hex dump with the offsets of each selected range", async () => {
			const document = await makeDocument(Array.from({ length: 0x20 }, (_, i) => i + 0x30));

			await sendMessage(document, {
				type: MessageType.DoCopy,
				selections: [
					[0x12, 0x14],
					[1, 3],
				],
				format: CopyFormat.HexDump,
			});

			const eol = process.platform === "win32" ? "\r\n" : "\n";
			expect(await vscode.env.clipboard.readText()).to.equal(
				[
					"00000001  31 32                                             |12|",
					"00000003",
					"",
					"00000012  42 43                                             |BC|",
					"00000014",
					"",
				].join(eol),
			);
		});
	});

	describe("paste", () => {
		const copy = async (
			content: number[],
			from: number,
			to: number,
			format = CopyFormat.HexOctets,
		) => {
			const source = await makeDocument(content);
			await sendMessage(source, {
				type: MessageType.DoCopy,
				selections: [[from, to]],
				format,
			});
			return vscode.env.clipboard.readText();
		};

		it("pastes bytes copied from a hex editor in the requested mode (#335)", async () => {
			const text = await copy([0xde, 0xad, 0xbe, 0xef], 1, 3);
			const document = await makeDocument([0, 1, 2, 3]);

			const inserted = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 1,
				text,
				mode: PasteMode.Insert,
			});
			expect(inserted).to.deep.equal({ type: MessageType.PasteResult, pasted: true });
			expect([...(await document.readBufferWithEdits(0, 8))]).to.deep.equal([
				0, 0xad, 0xbe, 1, 2, 3,
			]);

			await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 4,
				text,
				mode: PasteMode.Replace,
			});
			expect([...(await document.readBufferWithEdits(0, 8))]).to.deep.equal([
				0, 0xad, 0xbe, 1, 0xad, 0xbe,
			]);
		});

		it("pastes a hex dump copied from a hex editor as its bytes", async () => {
			const text = await copy([0xde, 0xad, 0xbe, 0xef], 1, 3, CopyFormat.HexDump);
			const document = await makeDocument([0, 1, 2, 3]);

			const reply = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 1,
				text,
				mode: PasteMode.Insert,
			});

			expect(reply).to.deep.equal({ type: MessageType.PasteResult, pasted: true });
			expect([...(await document.readBufferWithEdits(0, 8))]).to.deep.equal([
				0, 0xad, 0xbe, 1, 2, 3,
			]);
		});

		it("doesn't paste text that a hex editor didn't copy", async () => {
			const text = await copy([0xde, 0xad], 0, 2);
			const document = await makeDocument([0, 1]);

			const reply = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text: `${text} 00`,
				mode: PasteMode.Insert,
			});

			expect(reply).to.deep.equal({ type: MessageType.PasteResult, pasted: false });
			expect(document.edits).to.have.lengthOf(0);
		});

		it("overwrites bytes in documents that can't change length", async () => {
			const text = await copy([0xde, 0xad], 0, 2);
			const document = await makeDocument([0, 1, 2], false);

			await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text,
				mode: PasteMode.Insert,
			});

			expect([...(await document.readBufferWithEdits(0, 3))]).to.deep.equal([0xde, 0xad, 2]);
		});
	});

	describe("cut", () => {
		it("copies the deleted bytes, including unsaved edits, before deleting them", async () => {
			const document = await makeDocument([0, 1, 2, 3, 4, 5, 6, 7]);
			document.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 2,
					previous: new Uint8Array([2]),
					value: new Uint8Array([0xaa]),
				},
			]);

			const reply = await sendMessage(document, {
				type: MessageType.RequestDeletes,
				deletes: [{ start: 1, end: 4 }],
				copyFormat: CopyFormat.Hex,
			});

			expect(reply).to.deep.equal({ type: MessageType.DeleteAccepted });
			expect(await vscode.env.clipboard.readText()).to.equal("01aa03");
			expect([...(await document.readBufferWithEdits(0, 8))]).to.deep.equal([0, 4, 5, 6, 7]);
		});

		it("keeps the bytes when they can't be copied to the clipboard", async () => {
			const document = await makeDocument([0, 1, 2, 3]);
			// vscode.env.clipboard is frozen, so fail the copy through the format table instead
			const copyAsHex = copyAsFormats[CopyFormat.Hex];
			const showErrorMessage = vscode.window.showErrorMessage;
			const errors: string[] = [];
			copyAsFormats[CopyFormat.Hex] = () => Promise.reject(new Error("clipboard unavailable"));
			vscode.window.showErrorMessage = ((message: string) => {
				errors.push(message);
				return Promise.resolve(undefined);
			}) as typeof vscode.window.showErrorMessage;
			try {
				const reply = await sendMessage(document, {
					type: MessageType.RequestDeletes,
					deletes: [{ start: 1, end: 3 }],
					copyFormat: CopyFormat.Hex,
				});
				expect(reply).to.equal(undefined);
			} finally {
				copyAsFormats[CopyFormat.Hex] = copyAsHex;
				vscode.window.showErrorMessage = showErrorMessage;
			}

			expect(errors).to.have.lengthOf(1);
			expect(document.edits).to.have.lengthOf(0);
			expect([...(await document.readBufferWithEdits(0, 4))]).to.deep.equal([0, 1, 2, 3]);
		});

		it("cuts a multi-range selection in file order", async () => {
			const document = await makeDocument([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

			await sendMessage(document, {
				type: MessageType.RequestDeletes,
				deletes: [
					{ start: 1, end: 3 },
					{ start: 5, end: 7 },
				],
				copyFormat: CopyFormat.Hex,
			});

			expect(await vscode.env.clipboard.readText()).to.equal("01020506");
			expect([...(await document.readBufferWithEdits(0, 10))]).to.deep.equal([0, 3, 4, 7, 8, 9]);
		});

		it("does not touch the clipboard for plain deletes", async () => {
			await vscode.env.clipboard.writeText("unchanged");
			const document = await makeDocument([0, 1, 2, 3]);

			await sendMessage(document, {
				type: MessageType.RequestDeletes,
				deletes: [{ start: 0, end: 2 }],
			});

			expect(await vscode.env.clipboard.readText()).to.equal("unchanged");
			expect([...(await document.readBufferWithEdits(0, 4))]).to.deep.equal([2, 3]);
		});
	});
});
