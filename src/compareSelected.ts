import * as vscode from "vscode";
import { formQuery, parseQuery } from "../shared/util/uri";
import { randomString } from "./util";

/**
 * Gets the `hexdiff:` URIs that open the two files in the hex diff editor.
 * The token pairs the sides. It's random, so that diffs VS Code restores
 * from a previous session don't pair with new ones.
 */
export const getCompareUris = (
	originalFile: vscode.Uri,
	modifiedFile: vscode.Uri,
	token = randomString(16),
): [original: vscode.Uri, modified: vscode.Uri] => {
	const toDiffUri = (file: vscode.Uri, side: "original" | "modified") =>
		file.with({
			scheme: "hexdiff",
			query: formQuery({ ...parseQuery(file.query), side, token }),
		});

	return [toDiffUri(originalFile, "original"), toDiffUri(modifiedFile, "modified")];
};

// Initializes our custom editor with diff capabilities. The `hexdiff` scheme is
// associated with the hex editor for diffs in package.json.
// @see https://github.com/microsoft/vscode/issues/97683
// @see https://github.com/microsoft/vscode/issues/138525
export const openCompareSelected = (originalFile: vscode.Uri, modifiedFile: vscode.Uri) =>
	vscode.commands.executeCommand("vscode.diff", ...getCompareUris(originalFile, modifiedFile));
