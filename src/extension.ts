// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { TelemetryReporter } from "@vscode/extension-telemetry";
import * as vscode from "vscode";
import { HexDocumentEditOp } from "../shared/hexDocumentModel";
import { openCompareSelected } from "./compareSelected";
import { copyAs } from "./copyAs";
import { DataInspectorView } from "./dataInspectorView";
import { goToDifference } from "./diffNavigation";
import { showGoToOffset } from "./goToOffset";
import { HexDiffFSProvider } from "./hexDiffFS";
import { findTabs, HexEditorProvider } from "./hexEditorProvider";
import { HexEditorRegistry } from "./hexEditorRegistry";
import { prepareLazyInitDiffWorker } from "./initWorker";
import { goToNonZeroByte } from "./nonZeroByte";
import { showSelectBetweenOffsets } from "./selectBetweenOffsets";
import StatusEditMode from "./statusEditMode";
import StatusFocus from "./statusFocus";
import StatusHoverAndSelection from "./statusHoverAndSelection";

function readConfigFromPackageJson(extension: vscode.Extension<any>): {
	aiKey: string;
} {
	const packageJSON = extension.packageJSON;
	return {
		aiKey: packageJSON.aiKey,
	};
}

/**
 * Opens the given resource, or else the active editor's file, in the hex
 * editor. Editor title menus pass the resource of their editor.
 */
function reopenWithHexEditor(resource?: unknown) {
	if (!(resource instanceof vscode.Uri)) {
		const activeTabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input as
			{ uri?: unknown } | undefined;
		resource = activeTabInput?.uri;
	}
	return openWithHexEditor(resource);
}

function openWithHexEditor(resource: unknown) {
	if (resource instanceof vscode.Uri) {
		return vscode.commands.executeCommand("vscode.openWith", resource, "hexEditor.hexedit");
	}
}

/**
 * Replaces the hex editor of the given resource, or else the active hex
 * editor, with a text editor. Editor title menus pass the resource of their
 * editor.
 */
async function reopenWithTextEditor(resource?: unknown) {
	const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
	const [tab] =
		resource instanceof vscode.Uri
			? findTabs(resource)
			: activeTab?.input instanceof vscode.TabInputCustom
				? findTabs(activeTab.input.uri).filter(tab => tab === activeTab)
				: [];
	if (!tab) {
		return;
	}
	const { uri } = tab.input as vscode.TabInputCustom;
	await vscode.commands.executeCommand("vscode.openWith", uri, "default", tab.group.viewColumn);
	// That opens the text editor next to the hex editor instead of replacing it.
	await vscode.window.tabGroups.close(tab);
}

export async function activate(context: vscode.ExtensionContext) {
	// Prepares the worker to be lazily initialized
	const initWorker = prepareLazyInitDiffWorker(context.extensionUri, workerDispose =>
		context.subscriptions.push(workerDispose),
	);
	const registry = new HexEditorRegistry(initWorker);
	// Register the data inspector as a separate view on the side
	const dataInspectorProvider = new DataInspectorView(context.extensionUri, registry);
	const configValues = readConfigFromPackageJson(context.extension);
	context.subscriptions.push(
		registry,
		dataInspectorProvider,
		vscode.window.registerWebviewViewProvider(DataInspectorView.viewType, dataInspectorProvider),
	);

	const telemetryReporter = new TelemetryReporter(configValues.aiKey);
	context.subscriptions.push(telemetryReporter);
	const reopenWithCommand = vscode.commands.registerCommand(
		"hexEditor.openFile",
		reopenWithHexEditor,
	);
	const openWithCommand = vscode.commands.registerCommand(
		"hexEditor.openInHexEditor",
		openWithHexEditor,
	);
	const reopenWithTextEditorCommand = vscode.commands.registerCommand(
		"hexEditor.reopenWithTextEditor",
		reopenWithTextEditor,
	);
	const goToOffsetCommand = vscode.commands.registerCommand("hexEditor.goToOffset", () => {
		const first = registry.activeMessaging[Symbol.iterator]().next();
		if (first.value) {
			showGoToOffset(first.value, registry.activeDocument?.selectionState.focused);
		}
	});
	const selectBetweenOffsetsCommand = vscode.commands.registerCommand(
		"hexEditor.selectBetweenOffsets",
		() => {
			const first = registry.activeMessaging[Symbol.iterator]().next();
			if (first.value) {
				showSelectBetweenOffsets(first.value, registry);
			}
		},
	);

	const copyAsCommand = vscode.commands.registerCommand("hexEditor.copyAs", () => {
		const first = registry.activeMessaging[Symbol.iterator]().next();
		if (first.value) {
			copyAs(first.value);
		}
	});

	const switchEditModeCommand = vscode.commands.registerCommand("hexEditor.switchEditMode", () => {
		if (registry.activeDocument) {
			registry.activeDocument.editMode =
				registry.activeDocument.editMode === HexDocumentEditOp.Insert
					? HexDocumentEditOp.Replace
					: HexDocumentEditOp.Insert;
		}
	});

	const copyOffsetAsHex = vscode.commands.registerCommand("hexEditor.copyOffsetAsHex", () => {
		if (registry.activeDocument) {
			const focused = registry.activeDocument.selectionState.focused;
			if (focused !== undefined) {
				vscode.env.clipboard.writeText(focused.toString(16).toUpperCase());
			}
		}
	});

	const copyOffsetAsDec = vscode.commands.registerCommand("hexEditor.copyOffsetAsDec", () => {
		if (registry.activeDocument) {
			const focused = registry.activeDocument.selectionState.focused;
			if (focused !== undefined) {
				vscode.env.clipboard.writeText(focused.toString());
			}
		}
	});

	const goToNextNonZeroByteCommand = vscode.commands.registerCommand(
		"hexEditor.goToNextNonZeroByte",
		() => goToNonZeroByte(registry, "next"),
	);
	const goToPreviousNonZeroByteCommand = vscode.commands.registerCommand(
		"hexEditor.goToPreviousNonZeroByte",
		() => goToNonZeroByte(registry, "previous"),
	);

	const goToNextDifferenceCommand = vscode.commands.registerCommand(
		"hexEditor.goToNextDifference",
		(resource?: unknown) => goToDifference(registry, 1, resource),
	);
	const goToPreviousDifferenceCommand = vscode.commands.registerCommand(
		"hexEditor.goToPreviousDifference",
		(resource?: unknown) => goToDifference(registry, -1, resource),
	);

	const compareSelectedCommand = vscode.commands.registerCommand(
		"hexEditor.compareSelected",
		async (_clicked: unknown, selected: unknown) => {
			// The explorer passes the clicked file and then every selected file.
			if (!Array.isArray(selected) || selected.length !== 2) {
				return;
			}
			const [leftFile, rightFile] = selected;
			if (!(leftFile instanceof vscode.Uri && rightFile instanceof vscode.Uri)) {
				return;
			}
			await openCompareSelected(leftFile, rightFile);
		},
	);

	context.subscriptions.push(new StatusEditMode(registry));
	context.subscriptions.push(new StatusFocus(registry));
	context.subscriptions.push(new StatusHoverAndSelection(registry));
	context.subscriptions.push(goToOffsetCommand);
	context.subscriptions.push(selectBetweenOffsetsCommand);
	context.subscriptions.push(copyAsCommand);
	context.subscriptions.push(switchEditModeCommand);
	context.subscriptions.push(reopenWithCommand);
	context.subscriptions.push(openWithCommand);
	context.subscriptions.push(reopenWithTextEditorCommand);
	context.subscriptions.push(copyOffsetAsDec, copyOffsetAsHex);
	context.subscriptions.push(goToNextNonZeroByteCommand, goToPreviousNonZeroByteCommand);
	context.subscriptions.push(goToNextDifferenceCommand, goToPreviousDifferenceCommand);
	context.subscriptions.push(compareSelectedCommand);
	context.subscriptions.push(
		vscode.workspace.registerFileSystemProvider("hexdiff", new HexDiffFSProvider(), {
			isCaseSensitive: typeof process !== 'undefined' && process.platform !== 'win32' && process.platform !== 'darwin',
		}),
	);
	context.subscriptions.push(
		HexEditorProvider.register(context, telemetryReporter, dataInspectorProvider, registry),
	);

	// Lets the integration tests reach the editors opened by the extension.
	if (context.extensionMode === vscode.ExtensionMode.Test) {
		return { registry };
	}
}

export function deactivate(): void {
	/* no-op */
}
