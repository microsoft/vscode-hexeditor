/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDecorator, HexDecoratorType } from "../../shared/decorators";
import { DiffExtensionHostMessageHandler } from "../../shared/diffWorkerProtocol";
import { HexDiffModel } from "../../shared/hexDiffModel";
import { HexDocumentModel } from "../../shared/hexDocumentModel";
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
