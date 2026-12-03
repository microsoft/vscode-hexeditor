// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { GoToDifferenceResponseMessage, MessageType } from "../shared/protocol";
import { HexEditorRegistry } from "./hexEditorRegistry";

let statusMessage: vscode.Disposable | undefined;

/**
 * Selects and reveals the next or previous difference in the diff view, and
 * shows which one it is in the status bar.
 * @param resource Resource of the editor whose title the command ran from, if any
 */
export const goToDifference = async (
	registry: HexEditorRegistry,
	direction: 1 | -1,
	resource?: unknown,
): Promise<GoToDifferenceResponseMessage | undefined> => {
	const messaging = registry.getDiffMessaging(
		resource instanceof vscode.Uri ? resource : undefined,
	);
	if (!messaging) {
		return undefined;
	}

	const response = await messaging.sendRequest<GoToDifferenceResponseMessage>({
		type: MessageType.GoToDifferenceRequest,
		direction,
	});

	statusMessage?.dispose();
	statusMessage = vscode.window.setStatusBarMessage(
		response.index === undefined
			? vscode.l10n.t("No differences")
			: vscode.l10n.t("Difference {0} of {1}", response.index + 1, response.count),
		5000,
	);
	return response;
};
