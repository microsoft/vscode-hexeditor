/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDecoratorType } from "../../shared/decorators";
import { DisplayOffsetMap, toFileOffsets } from "../../shared/diffOffsets";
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
		it("keeps the clipboard when only diff padding is selected", async () => {
			await vscode.env.clipboard.writeText("unchanged");
			const document = await makeDocument([0, 1, 2, 3]);
			// Padding the diff view shows at display offsets 2-4, which has no bytes.
			const map = new DisplayOffsetMap([
				{ type: HexDecoratorType.Empty, range: { start: 2, end: 4 } },
			]);

			for (const format of [CopyFormat.HexOctets, CopyFormat.C]) {
				const message = toFileOffsets(
					{ type: MessageType.DoCopy, selections: [[2, 4]], format },
					map,
				);
				expect(message).to.deep.include({ selections: [] });
				await sendMessage(document, message);
				expect(await vscode.env.clipboard.readText()).to.equal("unchanged", format);
			}
		});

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
		const copy = async (content: number[], from: number, to: number) => {
			const source = await makeDocument(content);
			await sendMessage(source, {
				type: MessageType.DoCopy,
				selections: [[from, to]],
				format: CopyFormat.HexOctets,
			});
			return vscode.env.clipboard.readText();
		};

		/** Where the text is pasted, which the paste popup decodes it for. */
		const into = (intoDecodedText = false) => ({ intoDecodedText, copyType: CopyFormat.HexOctets });

		it("pastes bytes copied from a hex editor in the requested mode (#335)", async () => {
			const text = await copy([0xde, 0xad, 0xbe, 0xef], 1, 3);
			const document = await makeDocument([0, 1, 2, 3]);

			const inserted = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 1,
				text,
				...into(),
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
				...into(),
				mode: PasteMode.Replace,
			});
			expect([...(await document.readBufferWithEdits(0, 8))]).to.deep.equal([
				0, 0xad, 0xbe, 1, 0xad, 0xbe,
			]);
		});

		it("doesn't paste text that a hex editor didn't copy", async () => {
			const text = await copy([0xde, 0xad], 0, 2);
			const document = await makeDocument([0, 1]);

			const reply = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text: `${text} 00`,
				...into(),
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
				...into(),
				mode: PasteMode.Insert,
			});

			expect([...(await document.readBufferWithEdits(0, 3))]).to.deep.equal([0xde, 0xad, 2]);
		});

		it("asks how to paste text that other bytes could have been copied as", async () => {
			const copyAsUtf8 = async (content: number[]) => {
				await sendMessage(await makeDocument(content), {
					type: MessageType.DoCopy,
					selections: [[0, content.length]],
					format: CopyFormat.Utf8,
				});
				return vscode.env.clipboard.readText();
			};

			// FF isn't valid UTF-8, so it copies as U+FFFD, which a text editor could
			// also have copied. Pasted, that text is EF BF BD, not FF.
			const text = await copyAsUtf8([0xff]);
			expect(text).to.equal("\ufffd");
			const document = await makeDocument([0, 1]);

			const reply = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text,
				...into(true),
				mode: PasteMode.Replace,
			});

			expect(reply).to.deep.equal({ type: MessageType.PasteResult, pasted: false });
			expect(document.edits).to.have.lengthOf(0);

			// Valid UTF-8 copies as text that stands for exactly its bytes.
			const valid = await copyAsUtf8([0x68, 0xc3, 0xa9]);
			const pasted = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text: valid,
				...into(true),
				mode: PasteMode.Insert,
			});
			expect(pasted).to.deep.equal({ type: MessageType.PasteResult, pasted: true });
		});

		it("asks how to paste copied text that decodes to other bytes where it's pasted", async () => {
			// 41 copied as hex could also be the text "41" copied from a text editor.
			// Pasted into the decoded text, it decodes as UTF-8 to 34 31, not 41.
			const text = await copy([0x41], 0, 1);
			expect(text).to.equal("41");
			const document = await makeDocument([0, 1]);

			const intoText = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text,
				...into(true),
				mode: PasteMode.Replace,
			});
			expect(intoText).to.deep.equal({ type: MessageType.PasteResult, pasted: false });
			expect(document.edits).to.have.lengthOf(0);

			// Pasted into the bytes, it decodes as hex to 41, the copied byte.
			const intoBytes = await sendMessage(document, {
				type: MessageType.RequestPaste,
				offset: 0,
				text,
				...into(),
				mode: PasteMode.Replace,
			});
			expect(intoBytes).to.deep.equal({ type: MessageType.PasteResult, pasted: true });
			expect([...(await document.readBufferWithEdits(0, 2))]).to.deep.equal([0x41, 1]);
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
