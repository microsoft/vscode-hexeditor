/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import * as vscode from "vscode";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { getTestFileAccessor } from "./util";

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
});
