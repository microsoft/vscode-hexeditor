// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { MessageType } from "../shared/protocol";
import { HexDocument } from "./hexDocument";
import { HexEditorRegistry } from "./hexEditorRegistry";

const indexOfNonZero = (chunk: Uint8Array, fromEnd: boolean): number => {
	if (fromEnd) {
		for (let i = chunk.length - 1; i >= 0; i--) {
			if (chunk[i] !== 0) {
				return i;
			}
		}
	} else {
		for (let i = 0; i < chunk.length; i++) {
			if (chunk[i] !== 0) {
				return i;
			}
		}
	}
	return -1;
};

/** Finds the first non-zero byte at or after `from`, including unsaved edits. */
export const findNextNonZeroByte = async (
	document: HexDocument,
	from: number,
): Promise<number | undefined> => {
	let offset = from;
	// Page-sized reads, since large reads are expensive for sources like debug memory (#559).
	for await (const chunk of document.readWithUnsavedEdits(from, document.pageSize)) {
		const index = indexOfNonZero(chunk, false);
		if (index !== -1) {
			return offset + index;
		}
		offset += chunk.length;
	}
	return undefined;
};

/** Finds the last non-zero byte at or before `from`, including unsaved edits. */
export const findPreviousNonZeroByte = async (
	document: HexDocument,
	from: number,
): Promise<number | undefined> => {
	for (let end = from + 1; end > 0; ) {
		const start = Math.max(0, end - document.pageSize);
		const index = indexOfNonZero(await document.readBufferWithEdits(start, end - start), true);
		if (index !== -1) {
			return start + index;
		}
		end = start;
	}
	return undefined;
};

/** Focuses the next or previous non-zero byte relative to the focused byte. */
export const goToNonZeroByte = async (
	registry: HexEditorRegistry,
	direction: "next" | "previous",
): Promise<void> => {
	const document = registry.activeDocument;
	const messaging = registry.activeMessaging[Symbol.iterator]().next().value;
	if (!document || !messaging) {
		return;
	}

	const focused = document.selectionState.focused;
	const found = await vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Window, title: vscode.l10n.t("Searching...") },
		() =>
			direction === "next"
				? findNextNonZeroByte(document, focused === undefined ? 0 : focused + 1)
				: findPreviousNonZeroByte(document, (focused ?? 0) - 1),
	);

	if (found !== undefined) {
		messaging.sendEvent({ type: MessageType.SetFocusedByte, offset: found });
	} else if (direction === "next") {
		vscode.window.showInformationMessage(
			vscode.l10n.t("No non-zero bytes after the focused byte."),
		);
	} else {
		vscode.window.showInformationMessage(
			vscode.l10n.t("No non-zero bytes before the focused byte."),
		);
	}
};
