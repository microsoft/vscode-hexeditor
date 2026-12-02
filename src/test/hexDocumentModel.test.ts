/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import {
	buildEditTimeline,
	EditRangeOp,
	HexDocumentEdit,
	HexDocumentEditOp,
	HexDocumentModel,
	IEditTimeline,
	readUsingRanges,
} from "../../shared/hexDocumentModel";
import { deserializeEdits, serializeEdits } from "../../shared/serialization";
import { accessFile } from "../fileSystemAdaptor";
import { getTempFile, getTestFileAccessor, pseudoRandom, readAll } from "./util";

/** Reference implementation that applies edits to a plain array. */
const applyEdits = (data: Uint8Array, edits: readonly HexDocumentEdit[]): Uint8Array => {
	const arr = Array.from(data);
	for (const edit of edits) {
		if (edit.op === HexDocumentEditOp.Insert) {
			arr.splice(edit.offset, 0, ...edit.value);
		} else if (edit.op === HexDocumentEditOp.Delete) {
			arr.splice(edit.offset, edit.previous.length);
		} else {
			arr.splice(edit.offset, edit.previous.length, ...edit.value);
		}
	}
	return new Uint8Array(arr);
};

describe("HexDocumentModel", () => {
	const original: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

	let model: HexDocumentModel;
	beforeEach(async () => {
		model = new HexDocumentModel({
			accessor: await getTestFileAccessor(new Uint8Array(original)),
			supportsLengthChanges: false,
			isFiniteSize: true,
		});
	});

	describe("edit timeline", () => {
		it("keeps offsets in replacements", () => {
			model.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 6,
					value: new Uint8Array([16]),
					previous: new Uint8Array([6, 7, 8]),
				},
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([11]),
					previous: new Uint8Array([1, 2, 3]),
				},
			]);

			const timeline: IEditTimeline = (model as any).getAllEditTimeline();

			expect(timeline).to.deep.equal({
				sizeDelta: -4,
				ranges: [
					{ op: EditRangeOp.Read, editIndex: 1, roffset: 0, offset: 0 },
					{ op: EditRangeOp.Insert, editIndex: 1, offset: 1, value: new Uint8Array([11]) },
					{ op: EditRangeOp.Read, editIndex: 1, roffset: 4, offset: 2 },
					{ op: EditRangeOp.Insert, editIndex: 0, offset: 4, value: new Uint8Array([16]) },
					{ op: EditRangeOp.Read, editIndex: 0, roffset: 9, offset: 5 },
				],
			});
		});
	});

	describe("serialization", () => {
		it("round trips", () => {
			const edits: HexDocumentEdit[] = [
				{ op: HexDocumentEditOp.Insert, offset: 2, value: new Uint8Array([10, 11, 12]) },
				{
					op: HexDocumentEditOp.Replace,
					offset: 2,
					value: new Uint8Array([10, 11, 12]),
					previous: new Uint8Array([1, 2, 3]),
				},
				{ op: HexDocumentEditOp.Delete, offset: 3, previous: new Uint8Array([3, 4, 5]) },
			];

			const s = serializeEdits(edits);
			expect(deserializeEdits(s)).to.deep.equal(edits);
			expect(s.data.length).to.equal(9); // sum of unique values
		});
	});

	describe("edit reading", () => {
		const assertContents = async (value: Uint8Array) => {
			const state = model.isSynced ? "after saving" : "before saving";
			for (let offset = 0; offset < value.length; offset++) {
				let built = new Uint8Array();
				for await (const buf of model.readWithUnsavedEdits(offset)) {
					built = Buffer.concat([built, buf]);
				}

				expect(built).to.deep.equal(
					Buffer.from(value.subarray(offset)),
					`expected to be equal at offset ${offset} ${state}`,
				);
			}

			expect(await model.sizeWithEdits()).to.equal(
				value.length,
				`model size does not match expected size ${state}`,
			);
		};

		it("reads file verbatim", async () => {
			await assertContents(new Uint8Array(original));
			await model.save();
			await assertContents(new Uint8Array(original));
		});

		it("reads with a simple insert", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 2, value: new Uint8Array([10, 11, 12]) },
			]);
			await assertContents(new Uint8Array([0, 1, 10, 11, 12, 2, 3, 4, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 1, 10, 11, 12, 2, 3, 4, 5, 6, 7, 8, 9]));
		});

		it("reads with a simple delete", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 2, previous: new Uint8Array([2, 3, 4]) },
			]);
			await assertContents(new Uint8Array([0, 1, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 1, 5, 6, 7, 8, 9]));
		});

		it("reads with a simple replace", async () => {
			model.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 2,
					value: new Uint8Array([10, 11, 12]),
					previous: new Uint8Array([1, 2, 3]),
				},
			]);
			await assertContents(new Uint8Array([0, 1, 10, 11, 12, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 1, 10, 11, 12, 5, 6, 7, 8, 9]));
		});

		it("replaces at beginning", async () => {
			model.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 0,
					value: new Uint8Array([10, 11, 12]),
					previous: new Uint8Array([0, 1, 2]),
				},
			]);
			await assertContents(new Uint8Array([10, 11, 12, 3, 4, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([10, 11, 12, 3, 4, 5, 6, 7, 8, 9]));
		});

		it("makes random replacements", async function () {
			this.timeout(10_000);

			const expected = new Uint8Array(original);
			const rng = pseudoRandom("vs code!");
			let str = `- [${expected.join(", ")}]\n`;

			let vc = 0;
			for (let i = 0; i < 1000; i++) {
				const start = Math.floor(rng() * expected.length);
				const len = Math.floor((expected.length - start) * rng());
				const value = new Uint8Array(len);
				const previous = new Uint8Array(len);
				for (let k = 0; k < len; k++) {
					previous[k] = expected[start + k];
					value[k] = expected[start + k] = vc++ & 0xff;
				}

				str += `- arr.set(${start}, [${value.join(", ")}]) -> [${expected.join(", ")}]\n`;
				model.makeEdits([{ op: HexDocumentEditOp.Replace, offset: start, value, previous }]);

				try {
					await assertContents(expected);
					await model.save();
					await assertContents(expected);
				} catch (e) {
					console.log(str);
					// console.log(JSON.stringify((model as any).getEditTimeline(), (k, v) => v instanceof Uint8Array ? Array.from(v) : v, 2));
					throw e;
				}
			}
		});

		it("makes random inserts, deletes and replacements", async function () {
			this.timeout(20_000);

			const m = new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(original)),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			const rng = pseudoRandom("hex editor");
			let expected: Uint8Array = new Uint8Array(original);
			let value = 100;
			const log: HexDocumentEdit[] = [];
			for (let i = 0; i < 300; i++) {
				const offset = Math.floor(rng() * (expected.length + 1));
				const len = Math.floor(rng() * 4);
				const kind = rng();
				let edit: HexDocumentEdit;
				if (kind < 0.4 || expected.length === 0) {
					edit = {
						op: HexDocumentEditOp.Insert,
						offset,
						value: new Uint8Array(len + 1).map(() => value++ & 0xff),
					};
				} else if (kind < 0.7) {
					edit = {
						op: HexDocumentEditOp.Delete,
						offset,
						previous: expected.slice(offset, offset + len),
					};
				} else {
					const previous = expected.slice(offset, offset + len);
					edit = {
						op: HexDocumentEditOp.Replace,
						offset,
						previous,
						value: previous.map(() => value++ & 0xff),
					};
				}

				log.push(edit);
				m.makeEdits([edit]);
				expected = applyEdits(expected, [edit]);

				try {
					expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(expected);
					expect(await m.sizeWithEdits()).to.equal(expected.length);
					if (rng() < 0.2) {
						await m.save();
						expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(expected);
					}
				} catch (e) {
					console.log(JSON.stringify(log, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v)));
					throw e;
				}
			}
			m.dispose();
		});

		it("works with multiple replacements", async () => {
			model.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 6,
					value: new Uint8Array([16]),
					previous: new Uint8Array([6, 7, 8]),
				},
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([11]),
					previous: new Uint8Array([1, 2, 3]),
				},
			]);
			await assertContents(new Uint8Array([0, 11, 4, 5, 16, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 11, 4, 5, 16, 9]));
		});

		it("overlaps replace on delete", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 3, previous: new Uint8Array([3, 4, 5]) },
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([10, 11, 12]),
					previous: new Uint8Array([1, 2, 6]),
				},
			]);
			await assertContents(new Uint8Array([0, 10, 11, 12, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 10, 11, 12, 7, 8, 9]));
		});

		it("overlaps replace on insert", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 2, value: new Uint8Array([10, 11, 12]) },
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([20, 21, 22]),
					previous: new Uint8Array([1, 10, 11]),
				},
			]);
			await assertContents(new Uint8Array([0, 20, 21, 22, 12, 2, 3, 4, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 20, 21, 22, 12, 2, 3, 4, 5, 6, 7, 8, 9]));
		});

		it("delete overlaps multiple", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 2, value: new Uint8Array([10, 11, 12]) },
				{
					op: HexDocumentEditOp.Delete,
					offset: 1,
					previous: new Uint8Array([1, 10, 11, 12, 2, 3]),
				},
			]);
			await assertContents(new Uint8Array([0, 4, 5, 6, 7, 8, 9]));
			await model.save();
			await assertContents(new Uint8Array([0, 4, 5, 6, 7, 8, 9]));
		});

		it("undoes dependent edits after saving", async () => {
			const ref = model.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 5, previous: new Uint8Array([5, 6]) },
				{ op: HexDocumentEditOp.Delete, offset: 1, previous: new Uint8Array([1, 2]) },
			]);
			await assertContents(new Uint8Array([0, 3, 4, 7, 8, 9]));
			await model.save();
			ref.undo();
			await assertContents(new Uint8Array(original));
		});
	});

	describe("sizes and sync state", () => {
		it("reports disk size and size with edits separately", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 10, value: new Uint8Array([1, 2, 3]) },
				{ op: HexDocumentEditOp.Delete, offset: 0, previous: new Uint8Array([0]) },
			]);
			expect(await model.size()).to.equal(10);
			expect(await model.sizeWithEdits()).to.equal(12);
		});

		it("reports an unbounded size for infinite documents", async () => {
			const infinite = new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(original)),
				supportsLengthChanges: false,
				isFiniteSize: false,
			});
			expect(await infinite.size()).to.equal(undefined);
			expect(await infinite.sizeWithEdits()).to.equal(undefined);
		});

		it("tracks unsaved edits across saves", async () => {
			const insert: HexDocumentEdit = {
				op: HexDocumentEditOp.Insert,
				offset: 0,
				value: new Uint8Array([42]),
			};
			expect(model.isSynced).to.equal(true);
			model.makeEdits([insert]);
			expect(model.isSynced).to.equal(false);
			expect(model.unsavedEdits).to.deep.equal([insert]);

			await model.save();
			expect(model.isSynced).to.equal(true);
			expect(model.unsavedEditIndex).to.equal(1);
			expect(model.unsavedEdits).to.deep.equal([]);
			expect(model.edits).to.deep.equal([insert]);
			expect(await model.size()).to.equal(11);
		});

		it("does nothing when saving without edits", async () => {
			await model.save();
			expect(model.isSynced).to.equal(true);
			expect(model.unsavedEditIndex).to.equal(0);
		});

		it("starts from saved and unsaved edits restored from a backup", async () => {
			const saved: HexDocumentEdit = {
				op: HexDocumentEditOp.Insert,
				offset: 0,
				value: new Uint8Array([99]),
			};
			const unsaved: HexDocumentEdit = {
				op: HexDocumentEditOp.Delete,
				offset: 2,
				previous: new Uint8Array([2]),
			};
			const restored = new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(original)),
				supportsLengthChanges: true,
				isFiniteSize: true,
				edits: { saved: [saved], unsaved: [unsaved] },
			});

			expect(restored.unsavedEditIndex).to.equal(1);
			expect(restored.isSynced).to.equal(false);
			expect(restored.unsavedEdits).to.deep.equal([unsaved]);
			// only unsaved edits are applied on top of the file on disk
			expect(await readAll(restored.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array([0, 1, 3, 4, 5, 6, 7, 8, 9]),
			);
			expect(await readAll(restored.readWithAllEdits())).to.deep.equal(
				new Uint8Array([99, 0, 2, 3, 4, 5, 6, 7, 8, 9]),
			);
		});
	});

	describe("undo and redo", () => {
		const insert: HexDocumentEdit = {
			op: HexDocumentEditOp.Insert,
			offset: 5,
			value: new Uint8Array([50, 51]),
		};
		const withInsert = new Uint8Array([0, 1, 2, 3, 4, 50, 51, 5, 6, 7, 8, 9]);

		it("drops unsaved edits on undo and restores them on redo", async () => {
			const ref = model.makeEdits([insert]);
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(withInsert);

			ref.undo();
			expect(model.edits).to.deep.equal([]);
			expect(model.isSynced).to.equal(true);
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array(original),
			);

			ref.redo();
			expect(model.edits).to.deep.equal([insert]);
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(withInsert);
		});

		it("undoes saved edits by appending their inverse", async () => {
			const ref = model.makeEdits([insert]);
			await model.save();

			ref.undo();
			expect(model.isSynced).to.equal(false);
			expect(model.unsavedEdits).to.have.length(1);
			expect(model.unsavedEdits[0]).to.deep.include({
				op: HexDocumentEditOp.Delete,
				offset: 5,
				previous: insert.value,
			});
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array(original),
			);
			expect(await model.sizeWithEdits()).to.equal(10);

			await model.save();
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array(original),
			);

			ref.redo();
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(withInsert);
		});

		it("undoes saved changes made of several edits in reverse order", async () => {
			const m = new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(original)),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			// Each edit applies to the result of the previous one, like a
			// multi-range delete or "replace all" with a different length.
			const deletes = m.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 5, previous: new Uint8Array([5]) },
				{ op: HexDocumentEditOp.Delete, offset: 2, previous: new Uint8Array([2]) },
			]);
			const replaces = m.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 5,
					value: new Uint8Array([60, 61, 62]),
					previous: new Uint8Array([7]),
				},
				{
					op: HexDocumentEditOp.Replace,
					offset: 0,
					value: new Uint8Array([]),
					previous: new Uint8Array([0, 1]),
				},
			]);
			const edited = new Uint8Array([3, 4, 6, 60, 61, 62, 8, 9]);
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(edited);
			await m.save();

			replaces.undo();
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array([0, 1, 3, 4, 6, 7, 8, 9]),
			);
			deletes.undo();
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(new Uint8Array(original));

			deletes.redo();
			replaces.redo();
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(edited);
			m.dispose();
		});

		it("undoes saved replacements", async () => {
			const ref = model.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 1,
					value: new Uint8Array([11, 12]),
					previous: new Uint8Array([1, 2]),
				},
			]);
			await model.save();
			ref.undo();
			expect(await readAll(model.readWithUnsavedEdits())).to.deep.equal(
				new Uint8Array(original),
			);
		});
	});

	describe("saving", () => {
		it("writes replacements in place", async () => {
			const file = await getTempFile(new Uint8Array(original));
			const m = new HexDocumentModel({
				accessor: await accessFile(file),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			m.makeEdits([
				{
					op: HexDocumentEditOp.Replace,
					offset: 8,
					value: new Uint8Array([88, 99]),
					previous: new Uint8Array([8, 9]),
				},
				{
					op: HexDocumentEditOp.Replace,
					offset: 0,
					value: new Uint8Array([100]),
					previous: new Uint8Array([0]),
				},
			]);
			await m.save();
			expect(new Uint8Array(await fs.readFile(file.fsPath))).to.deep.equal(
				new Uint8Array([100, 1, 2, 3, 4, 5, 6, 7, 88, 99]),
			);
			m.dispose();
		});

		it("rewrites the file for length changes", async () => {
			const file = await getTempFile(new Uint8Array(original));
			const m = new HexDocumentModel({
				accessor: await accessFile(file),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			m.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 0, previous: new Uint8Array([0, 1, 2, 3]) },
				{ op: HexDocumentEditOp.Insert, offset: 6, value: new Uint8Array([7, 7, 7]) },
			]);
			await m.save();
			expect(new Uint8Array(await fs.readFile(file.fsPath))).to.deep.equal(
				new Uint8Array([4, 5, 6, 7, 8, 9, 7, 7, 7]),
			);
			expect(await m.size()).to.equal(9);
			m.dispose();
		});

		it("can delete everything", async () => {
			const file = await getTempFile(new Uint8Array(original));
			const m = new HexDocumentModel({
				accessor: await accessFile(file),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			m.makeEdits([
				{ op: HexDocumentEditOp.Delete, offset: 0, previous: new Uint8Array(original) },
			]);
			expect(await m.sizeWithEdits()).to.equal(0);
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(new Uint8Array());
			await m.save();
			expect((await fs.readFile(file.fsPath)).length).to.equal(0);
			m.dispose();
		});
	});

	describe("revert", () => {
		it("discards all edits and rereads the file", async () => {
			const file = await getTempFile(new Uint8Array(original));
			const m = new HexDocumentModel({
				accessor: await accessFile(file),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			m.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([1, 2, 3]) },
			]);
			await m.save();
			m.makeEdits([{ op: HexDocumentEditOp.Delete, offset: 0, previous: new Uint8Array([1]) }]);

			// the file changes on disk behind the model's back
			await fs.writeFile(file.fsPath, new Uint8Array([7, 7]));
			m.revert();

			expect(m.edits).to.deep.equal([]);
			expect(m.isSynced).to.equal(true);
			expect(m.unsavedEditIndex).to.equal(0);
			expect(await m.size()).to.equal(2);
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(new Uint8Array([7, 7]));
			m.dispose();
		});
	});

	describe("paged reads", () => {
		it("reads files larger than one chunk with edits spanning chunk boundaries", async () => {
			const size = 300 * 1024;
			const content = new Uint8Array(size).map((_, i) => (i * 7) & 0xff);
			const m = new HexDocumentModel({
				accessor: await getTestFileAccessor(content),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			const replaceAt = size - 2497;
			const edits: HexDocumentEdit[] = [
				{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([1, 2, 3]) },
				{
					op: HexDocumentEditOp.Delete,
					offset: 128 * 1024 - 500,
					previous: content.slice(128 * 1024 - 503, 128 * 1024 + 497),
				},
				{
					op: HexDocumentEditOp.Replace,
					offset: replaceAt,
					value: new Uint8Array(500).fill(0xbb),
					previous: content.slice(replaceAt + 997, replaceAt + 1497),
				},
				{ op: HexDocumentEditOp.Insert, offset: replaceAt + 500, value: new Uint8Array([9]) },
			];
			m.makeEdits(edits);
			const expected = applyEdits(content, edits);

			for (const chunkSize of [1000, 4096, 128 * 1024]) {
				let largest = 0;
				const read = await readAll(
					(async function* () {
						for await (const chunk of m.readWithUnsavedEdits(0, chunkSize)) {
							largest = Math.max(largest, chunk.length);
							yield chunk;
						}
					})(),
				);
				expect(largest).to.be.at.most(chunkSize);
				expect(Buffer.compare(read, expected)).to.equal(0, `chunk size ${chunkSize}`);
			}

			expect(await m.sizeWithEdits()).to.equal(expected.length);
			for (const offset of [1, 3, 4096, 128 * 1024, replaceAt + 500, expected.length - 1]) {
				const read = await readAll(m.readWithUnsavedEdits(offset, 4096));
				expect(Buffer.compare(read, expected.subarray(offset))).to.equal(0, `offset ${offset}`);
			}

			await m.save();
			expect(await readAll(m.readWithUnsavedEdits())).to.deep.equal(expected);
			m.dispose();
		});

		it("yields nothing when reading from the end", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 10, value: new Uint8Array([10, 11]) },
			]);
			expect(await readAll(model.readWithUnsavedEdits(12))).to.deep.equal(new Uint8Array());
			expect(await readAll(model.readWithUnsavedEdits(11))).to.deep.equal(new Uint8Array([11]));
		});

		it("reads raw file bytes without edits", async () => {
			model.makeEdits([
				{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([10, 11]) },
			]);
			const target = new Uint8Array(4);
			expect(await model.readInto(8, target)).to.equal(2);
			expect(target).to.deep.equal(new Uint8Array([8, 9, 0, 0]));
		});
	});

	describe("diff alignment", () => {
		it("reads empty inserts as zeros", async () => {
			const { ranges, sizeDelta } = buildEditTimeline([
				{ op: HexDocumentEditOp.EmptyInsert, offset: 2, length: 3 },
				{ op: HexDocumentEditOp.EmptyInsert, offset: 13, length: 2 },
			]);
			expect(sizeDelta).to.equal(5);
			const source = new Uint8Array(original);
			const readable = {
				read: async (offset: number, target: Uint8Array) => {
					const bytes = source.subarray(offset, offset + target.length);
					target.set(bytes);
					return bytes.length;
				},
			};
			const expected = new Uint8Array([0, 1, 0, 0, 0, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0]);
			expect(await readAll(readUsingRanges(readable, ranges))).to.deep.equal(expected);
			expect(await readAll(readUsingRanges(readable, ranges, 3))).to.deep.equal(
				expected.subarray(3),
			);
		});
	});
});
