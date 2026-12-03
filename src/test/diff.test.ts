/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDecorator, HexDecoratorType } from "../../shared/decorators";
import {
	DisplayOffsetMap,
	findDifference,
	getDifferences,
	toDisplayOffsets,
	toFileOffsets,
} from "../../shared/diffOffsets";
import { DiffExtensionHostMessageHandler } from "../../shared/diffWorkerProtocol";
import { HexDiffModel } from "../../shared/hexDiffModel";
import { HexDocumentModel } from "../../shared/hexDocumentModel";
import { CopyFormat, MessageType } from "../../shared/protocol";
import { MyersDiff } from "../../shared/util/myers";
import { prepareLazyInitDiffWorker } from "../initWorker";
import { getTestFileAccessor } from "./util";

const { Insert, Delete, Empty } = HexDecoratorType;
const plain = (decorators: readonly HexDecorator[]) =>
	decorators.map(d => [d.type, d.range.start, d.range.end]);

describe("diff", () => {
	describe("MyersDiff", () => {
		const decorate = (original: number[], modified: number[]) => {
			const { original: o, modified: m } = MyersDiff.toDecorator(
				MyersDiff.lcs(new Uint8Array(original), new Uint8Array(modified)),
			);
			return { original: plain(o), modified: plain(m) };
		};

		it("has no decorators for identical or empty input", () => {
			expect(decorate([1, 2, 3], [1, 2, 3])).to.deep.equal({ original: [], modified: [] });
			expect(decorate([], [])).to.deep.equal({ original: [], modified: [] });
		});

		it("pads the original where bytes were inserted", () => {
			expect(decorate([1, 2, 3], [1, 9, 9, 2, 3])).to.deep.equal({
				original: [[Empty, 1, 3]],
				modified: [[Insert, 1, 3]],
			});
			expect(decorate([], [4, 5])).to.deep.equal({
				original: [[Empty, 0, 2]],
				modified: [[Insert, 0, 2]],
			});
		});

		it("pads the modified side where bytes were deleted", () => {
			expect(decorate([1, 2, 3, 4], [1, 4])).to.deep.equal({
				original: [[Delete, 1, 3]],
				modified: [[Empty, 1, 3]],
			});
		});

		it("aligns a replacement as a deletion followed by an insertion", () => {
			expect(decorate([1, 2, 3], [1, 7, 3])).to.deep.equal({
				original: [
					[Delete, 1, 2],
					[Empty, 2, 3],
				],
				modified: [
					[Empty, 1, 2],
					[Insert, 2, 3],
				],
			});
		});

		it("offsets later changes by the padding of earlier ones", () => {
			// common [0], +[1], common [2], -[3], common [4]
			expect(decorate([0, 2, 3, 4], [0, 1, 2, 4])).to.deep.equal({
				original: [
					[Empty, 1, 2],
					[Delete, 3, 4],
				],
				modified: [
					[Insert, 1, 2],
					[Empty, 3, 4],
				],
			});
		});
	});

	describe("DisplayOffsetMap", () => {
		const range = (start: number, end: number) => ({ start, end });
		// File bytes 0-1, padding 2-3, file bytes 2-4 at 4-6, padding 7, file bytes 5+ at 8+
		const map = new DisplayOffsetMap([
			{ type: Delete, range: range(0, 1) },
			{ type: Empty, range: range(2, 4) },
			{ type: Insert, range: range(5, 6) },
			{ type: Empty, range: range(7, 8) },
		]);
		const displayed = Array.from({ length: 10 }, (_, i) => i);

		it("is the identity without padding", () => {
			const none = new DisplayOffsetMap([{ type: Insert, range: range(1, 3) }]);
			expect(none.hasPadding).to.equal(false);
			expect(displayed.map(i => none.toFile(i))).to.deep.equal(displayed);
			expect(displayed.map(i => none.toDisplay(i))).to.deep.equal(displayed);
		});

		it("maps displayed bytes to the file, and padding to the byte after it", () => {
			expect(map.hasPadding).to.equal(true);
			expect(displayed.map(i => map.isPadding(i))).to.deep.equal(
				displayed.map(i => i === 2 || i === 3 || i === 7),
			);
			expect(displayed.map(i => map.toFile(i))).to.deep.equal([0, 1, 2, 2, 2, 3, 4, 5, 5, 6]);
			expect(displayed.map(i => map.toFileByte(i))).to.deep.equal([
				0,
				1,
				undefined,
				undefined,
				2,
				3,
				4,
				undefined,
				5,
				6,
			]);
		});

		it("maps file offsets to where they're displayed", () => {
			expect([0, 1, 2, 3, 4, 5, 6].map(i => map.toDisplay(i))).to.deep.equal([0, 1, 4, 5, 6, 8, 9]);
			for (const i of displayed.filter(i => !map.isPadding(i))) {
				expect(map.toDisplay(map.toFile(i))).to.equal(i);
			}
		});

		it("merges adjacent and overlapping padding", () => {
			const merged = new DisplayOffsetMap([
				{ type: Empty, range: range(4, 6) },
				{ type: Empty, range: range(1, 3) },
				{ type: Empty, range: range(3, 5) },
			]);
			expect(displayed.map(i => merged.toFile(i))).to.deep.equal([0, 1, 1, 1, 1, 1, 1, 2, 3, 4]);
			expect(merged.toDisplay(1)).to.equal(6);
		});

		it("addresses rows by their first byte in the file", () => {
			// File bytes 0-3 at 0-3, padding 4-11, file bytes 4+ at 12+
			const rows = new DisplayOffsetMap([{ type: Empty, range: range(4, 12) }]);
			expect([0, 4, 8, 12].map(row => rows.getRowAddress(row, 4))).to.deep.equal([
				0,
				undefined,
				undefined,
				4,
			]);
			expect(rows.getRowAddress(2, 4)).to.equal(2);
			expect(rows.getRowAddress(10, 4)).to.equal(4);
		});

		it("converts offsets the webview sends to file offsets", () => {
			expect(toFileOffsets({ type: MessageType.SetInspectByte, offset: 5 }, map)).to.deep.equal({
				type: MessageType.SetInspectByte,
				offset: 3,
			});
			expect(toFileOffsets({ type: MessageType.SetInspectByte, offset: 3 }, map)).to.deep.equal({
				type: MessageType.SetInspectByte,
				offset: undefined,
			});
			// A selection maps as a range, from its first byte of the file.
			expect(
				toFileOffsets({ type: MessageType.SetInspectByte, offset: 3, end: 7 }, map),
			).to.deep.equal({ type: MessageType.SetInspectByte, offset: 2, end: 5 });
			expect(toFileOffsets({ type: MessageType.SetHoveredByte, hovered: 8 }, map)).to.deep.equal({
				type: MessageType.SetHoveredByte,
				hovered: 5,
			});
			expect(
				toFileOffsets({ type: MessageType.SetSelectedCount, selected: 3, focused: 7 }, map),
			).to.deep.equal({ type: MessageType.SetSelectedCount, selected: 3, focused: undefined });
			expect(
				toFileOffsets(
					{
						type: MessageType.DoCopy,
						format: CopyFormat.Hex,
						selections: [
							[1, 5],
							[2, 4],
							[7, 10],
						],
					},
					map,
				),
			).to.deep.equal({
				type: MessageType.DoCopy,
				format: CopyFormat.Hex,
				selections: [
					[1, 3],
					[5, 7],
				],
			});
		});

		it("converts file offsets the host sends to displayed offsets", () => {
			expect(toDisplayOffsets({ type: MessageType.GoToOffset, offset: 5 }, map)).to.deep.equal({
				type: MessageType.GoToOffset,
				offset: 8,
			});
			expect(toDisplayOffsets({ type: MessageType.SetFocusedByte, offset: 2 }, map)).to.deep.equal({
				type: MessageType.SetFocusedByte,
				offset: 4,
			});
			expect(
				toDisplayOffsets(
					{ type: MessageType.SetFocusedByteRange, startingOffset: 1, endingOffset: 5 },
					map,
				),
			).to.deep.equal({
				type: MessageType.SetFocusedByteRange,
				startingOffset: 1,
				endingOffset: 8,
			});

			const previous = new Uint8Array([1, 2, 3, 4]);
			expect(
				toDisplayOffsets(
					{
						type: MessageType.SearchProgress,
						data: { progress: 1, results: [{ from: 1, to: 5, previous }] },
					},
					map,
				),
			).to.deep.equal({
				type: MessageType.SearchProgress,
				data: { progress: 1, results: [{ from: 1, to: 7, previous }] },
			});
		});
	});

	describe("differences", () => {
		const range = (start: number, end: number) => ({ start, end });
		const differences = getDifferences([
			{ type: Delete, range: range(10, 12) },
			{ type: Empty, range: range(12, 15) },
			{ type: Empty, range: range(2, 4) },
			{ type: Insert, range: range(20, 21) },
			{ type: Delete, range: range(21, 21) },
		]);

		it("are runs of adjacent changed or padding bytes, in order", () => {
			expect(differences.map(d => [d.start, d.end])).to.deep.equal([
				[2, 4],
				[10, 15],
				[20, 21],
			]);
			expect(getDifferences([])).to.deep.equal([]);
		});

		it("go to the next difference starting after the offset, wrapping around", () => {
			expect(
				[0, 1, 2, 9, 10, 14, 19, 20, 30].map(i => findDifference(differences, i, 1)),
			).to.deep.equal([0, 0, 1, 1, 2, 2, 2, 0, 0]);
		});

		it("go to the previous difference starting before the offset, wrapping around", () => {
			expect(
				[0, 2, 3, 10, 11, 20, 21, 30].map(i => findDifference(differences, i, -1)),
			).to.deep.equal([2, 2, 0, 0, 1, 1, 2, 2]);
		});

		it("can't be gone to if there are none", () => {
			expect(findDifference([], 0, 1)).to.equal(undefined);
			expect(findDifference([], 0, -1)).to.equal(undefined);
		});
	});

	describe("HexDiffModel", () => {
		const disposables: vscode.Disposable[] = [];
		let worker: DiffExtensionHostMessageHandler;
		let requests: number;
		let handler: DiffExtensionHostMessageHandler;

		before(() => {
			const extension = vscode.extensions.getExtension("ms-vscode.hexeditor")!;
			worker = prepareLazyInitDiffWorker(extension.extensionUri, d => disposables.push(d))();
		});

		beforeEach(() => {
			requests = 0;
			handler = {
				sendRequest: (msg: any, transfer?: any) => {
					requests++;
					return worker.sendRequest(msg, transfer);
				},
			} as unknown as DiffExtensionHostMessageHandler;
		});

		after(() => disposables.forEach(d => d.dispose()));

		const makeModel = async (data: number[], isFiniteSize = true) =>
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(data)),
				supportsLengthChanges: false,
				isFiniteSize,
			});

		it("computes decorators for each side in the diff worker, once", async () => {
			const original = await makeModel([1, 2, 3, 4]);
			const modified = await makeModel([1, 4, 5]);
			const diff = new HexDiffModel(original, modified, handler);

			const originalDecorators = await diff.computeDecorators(vscode.Uri.parse(original.uri));
			const modifiedDecorators = await diff.computeDecorators(vscode.Uri.parse(modified.uri));
			expect(plain(originalDecorators)).to.deep.equal([
				[Delete, 1, 3],
				[Empty, 4, 5],
			]);
			expect(plain(modifiedDecorators)).to.deep.equal([
				[Empty, 1, 3],
				[Insert, 4, 5],
			]);
			expect(requests).to.equal(1);
			original.dispose();
			modified.dispose();
		});

		it("rejects documents without a known size", async () => {
			const original = await makeModel([1], false);
			const modified = await makeModel([1]);
			const diff = new HexDiffModel(original, modified, handler);
			let error: Error | undefined;
			try {
				await diff.computeDecorators(vscode.Uri.parse(original.uri));
			} catch (e) {
				error = e as Error;
			}
			expect(error?.message).to.contain("Failed to get file sizes");
			expect(requests).to.equal(0);
			original.dispose();
			modified.dispose();
		});

		it("builds a single diff model once both sides are set, in any order", async () => {
			const original = await makeModel([1]);
			const modified = await makeModel([2]);
			const builder = new HexDiffModel.Builder(handler);

			let built = false;
			const first = builder.build().then(m => {
				built = true;
				return m;
			});
			builder.setModel("modified", modified);
			await new Promise(r => setTimeout(r, 0));
			expect(built).to.equal(false);

			builder.setModel("original", original);
			const model = await first;
			expect(await builder.build()).to.equal(model);
			expect(plain(await model.computeDecorators(vscode.Uri.parse(modified.uri)))).to.deep.equal([
				[Empty, 0, 1],
				[Insert, 1, 2],
			]);
			original.dispose();
			modified.dispose();
		});
	});
});
