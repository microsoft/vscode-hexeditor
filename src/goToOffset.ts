import * as vscode from "vscode";
import { ExtensionHostMessageHandler, MessageType } from "../shared/protocol";

const addressRe = /^0x[a-f0-9]+$/i;
const decimalRe = /^[0-9]+$/i;

export const showGoToOffset = (
	messaging: ExtensionHostMessageHandler,
	currentOffset?: number,
): void => {
	const input = vscode.window.createInputBox();
	input.placeholder = vscode.l10n.t("Enter offset to go to");
	if (currentOffset !== undefined) {
		// Prefilled and selected so the current offset can be copied or typed over.
		input.value = `0x${currentOffset.toString(16)}`;
		input.valueSelection = [0, input.value.length];
	}

	messaging.sendEvent({ type: MessageType.StashDisplayedOffset });

	let lastValue: number | undefined = currentOffset;
	let accepted = false;

	input.onDidChangeValue(value => {
		if (!value) {
			lastValue = undefined;
		} else if (addressRe.test(value)) {
			lastValue = parseInt(value.slice(2), 16);
		} else if (decimalRe.test(value)) {
			lastValue = parseInt(value, 10);
		} else {
			input.validationMessage = vscode.l10n.t(
				"Offset must be provided as a decimal (12345) or hex (0x12345) address",
			);
			return;
		}

		input.validationMessage = "";
		if (lastValue !== undefined) {
			input.validationMessage = "";
			messaging.sendEvent({ type: MessageType.GoToOffset, offset: lastValue });
		}
	});

	input.onDidAccept(() => {
		accepted = true;
		if (lastValue !== undefined) {
			messaging.sendEvent({ type: MessageType.SetFocusedByte, offset: lastValue });
		}
		input.hide();
	});

	input.onDidHide(() => {
		if (!accepted) {
			messaging.sendEvent({ type: MessageType.PopDisplayedOffset });
		}
		input.dispose();
	});

	input.show();
};
