/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import * as vscode from "vscode";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { accessFile } from "../fileSystemAdaptor";
import { getTempFile, getTestFileAccessor } from "./util";

describe("Saving", () => {
	const original: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

	const createModel = async () => {
		const accessor = await getTestFileAccessor(new Uint8Array(original));
		const model = new HexDocumentModel({
			accessor,
			supportsLengthChanges: true,
			isFiniteSize: true,
		});
		return { model, path: vscode.Uri.parse(accessor.uri).fsPath };
	};

	const replaceAt = (offset: number, previous: number, value: number) => ({
		op: HexDocumentEditOp.Replace as const,
		offset,
		previous: new Uint8Array([previous]),
		value: new Uint8Array([value]),
	});

	it("keeps the saved edit index consistent across overlapping saves", async () => {
		const { model, path } = await createModel();

		model.makeEdits([replaceAt(0, 0, 10)]);
		const save1 = model.save();
		model.makeEdits([replaceAt(1, 1, 11)]);
		const save2 = model.save();
		await Promise.all([save1, save2]);

		expect(model.unsavedEditIndex).to.equal(model.edits.length);
		expect(model.isSynced).to.equal(true);
		expect([...(await fs.readFile(path))]).to.deep.equal([10, 11, 2, 3, 4, 5, 6, 7, 8, 9]);
	});

	describe("with length changes", () => {
		const insertAndSave = async (uri: vscode.Uri) => {
			const model = new HexDocumentModel({
				accessor: await accessFile(uri),
				supportsLengthChanges: true,
				isFiniteSize: true,
			});
			model.makeEdits([{ op: HexDocumentEditOp.Insert, offset: 1, value: new Uint8Array([42]) }]);
			await model.save();
			model.dispose();
		};
		const expected = [0, 42, 1, 2, 3, 4, 5, 6, 7, 8, 9];

		it("does not clobber an existing <file>.tmp", async () => {
			const uri = await getTempFile(new Uint8Array(original));
			const sibling = `${uri.fsPath}.tmp`;
			await fs.writeFile(sibling, "keep me");
			try {
				await insertAndSave(uri);
				expect([...(await fs.readFile(uri.fsPath))]).to.deep.equal(expected);
				expect(await fs.readFile(sibling, "utf-8")).to.equal("keep me");
			} finally {
				await fs.rm(sibling, { force: true });
			}
		});

		it("preserves the file mode", async function () {
			if (process.platform === "win32") {
				this.skip();
			}
			const uri = await getTempFile(new Uint8Array(original));
			await fs.chmod(uri.fsPath, 0o755);
			await insertAndSave(uri);
			expect((await fs.stat(uri.fsPath)).mode & 0o777).to.equal(0o755);
			expect([...(await fs.readFile(uri.fsPath))]).to.deep.equal(expected);
		});

		it("writes through symlinks instead of replacing them", async function () {
			if (process.platform === "win32") {
				this.skip();
			}
			const target = await getTempFile(new Uint8Array(original));
			const link = `${target.fsPath}.link`;
			await fs.symlink(target.fsPath, link);
			try {
				await insertAndSave(vscode.Uri.file(link));
				expect((await fs.lstat(link)).isSymbolicLink()).to.equal(true);
				expect([...(await fs.readFile(target.fsPath))]).to.deep.equal(expected);
			} finally {
				await fs.rm(link, { force: true });
			}
		});
	});
});
