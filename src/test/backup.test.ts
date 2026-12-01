/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { Backup } from "../backup";
import { getTempFile } from "./util";

describe("Backup", () => {
	const edits: HexDocumentEdit[] = [
		{ op: HexDocumentEditOp.Delete, offset: 3, previous: new Uint8Array([3, 4, 5]) },
		{
			op: HexDocumentEditOp.Replace,
			offset: 1,
			value: new Uint8Array([10, 11, 12]),
			previous: new Uint8Array([1, 2, 6]),
		},
	];

	it("round trips", async () => {
		const backup = new Backup(await getTempFile());
		await backup.write(edits);
		expect(await backup.read()).to.deep.equal(edits);
	});

	it("reads no edits when the backup doesn't exist", async () => {
		expect(await new Backup(await getTempFile()).read()).to.deep.equal([]);
	});

	it("round trips every edit type with arbitrary bytes", async () => {
		const all: HexDocumentEdit[] = [
			{ op: HexDocumentEditOp.Insert, offset: 0, value: new Uint8Array([0x00, 0xff, 0x80, 0x7f]) },
			{ op: HexDocumentEditOp.Delete, offset: 1, previous: new Uint8Array() },
			{
				op: HexDocumentEditOp.Replace,
				offset: 2,
				value: new Uint8Array(1024).map((_, i) => i & 0xff),
				previous: new Uint8Array(1024).fill(0xee),
			},
		];
		const backup = new Backup(await getTempFile());
		await backup.write(all);
		expect(await backup.read()).to.deep.equal(all);
	});

	it("replaces the previous backup", async () => {
		const backup = new Backup(await getTempFile());
		await backup.write(edits);
		await backup.write([]);
		expect(await backup.read()).to.deep.equal([]);
	});
});
