/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { promises as fs } from "fs";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import { Backup } from "../backup";
import { expectRejection, getTempFile } from "./util";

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
		expect(await backup.read()).to.deep.equal({ edits });
	});

	it("remembers the file the edits apply to", async () => {
		const backup = new Backup(await getTempFile());
		await backup.write(edits, { size: 10, mtime: 1234 });
		expect(await backup.read()).to.deep.equal({ edits, file: { size: 10, mtime: 1234 } });
	});

	it("reads backups from before files were remembered", async () => {
		const uri = await getTempFile();
		await fs.writeFile(
			uri.fsPath,
			JSON.stringify([{ op: HexDocumentEditOp.Insert, offset: 2, value: { $u8: "AQI=" } }]),
		);
		expect(await new Backup(uri).read()).to.deep.equal({
			edits: [{ op: HexDocumentEditOp.Insert, offset: 2, value: new Uint8Array([1, 2]) }],
		});
	});

	it("reads no edits when the backup doesn't exist", async () => {
		expect(await new Backup(await getTempFile()).read()).to.deep.equal({ edits: [] });
	});

	it("fails to read backups it doesn't understand", async () => {
		const uri = await getTempFile(new TextEncoder().encode("{ not json"));
		await expectRejection(new Backup(uri).read());
		await fs.writeFile(uri.fsPath, JSON.stringify({ version: 99, edits: [] }));
		await expectRejection(new Backup(uri).read());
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
		expect(await backup.read()).to.deep.equal({ edits: all });
	});

	it("replaces the previous backup", async () => {
		const backup = new Backup(await getTempFile());
		await backup.write(edits);
		await backup.write([]);
		expect(await backup.read()).to.deep.equal({ edits: [] });
	});
});
