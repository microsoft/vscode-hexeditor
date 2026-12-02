/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDocumentModel } from "../../shared/hexDocumentModel";
import { HexDocument } from "../hexDocument";
import StatusFocus from "../statusFocus";
import StatusHoverAndSelection from "../statusHoverAndSelection";
import { getTestFileAccessor } from "./util";

describe("Status bar items", () => {
	const createDocument = async () =>
		new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(16)),
				isFiniteSize: true,
				supportsLengthChanges: true,
			}),
			false,
			0,
		);

	const setup = async () => {
		const activeDocument = new vscode.EventEmitter<HexDocument | undefined>();
		const registry = { onDidChangeActiveDocument: activeDocument.event, activeDocument: undefined };
		return {
			activeDocument,
			registry: registry as any,
			a: await createDocument(),
			b: await createDocument(),
		};
	};

	it("hover and selection only tracks the active document", async () => {
		const { activeDocument, registry, a, b } = await setup();
		const status = new StatusHoverAndSelection(registry);
		try {
			activeDocument.fire(a);
			activeDocument.fire(b);
			b.hoverState = 1;
			const text = (status as any).item.text;
			a.hoverState = 5;
			expect((status as any).item.text).to.equal(text);
		} finally {
			status.dispose();
			a.dispose();
			b.dispose();
		}
	});

	it("focus stops tracking when no hex editor is active", async () => {
		const { activeDocument, registry, a, b } = await setup();
		const status = new StatusFocus(registry);
		try {
			activeDocument.fire(a);
			activeDocument.fire(undefined);
			const text = (status as any).item.text;
			a.selectionState = { selected: 1, focused: 3 };
			expect((status as any).item.text).to.equal(text);
		} finally {
			status.dispose();
			a.dispose();
			b.dispose();
		}
	});
});
