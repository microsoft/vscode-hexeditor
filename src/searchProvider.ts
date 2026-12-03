// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { ExtensionHostMessageHandler, MessageType } from "../shared/protocol";
import { ISearchRequest } from "./searchRequest";

/***
 * Simple helper class which holds the search request for a document
 */
export class SearchProvider {
	private _request: ISearchRequest | undefined;

	/***
	 * @description Creates a new search request and returns the request object
	 * @
	 */
	public start(messaging: ExtensionHostMessageHandler, request: ISearchRequest): void {
		this._request?.dispose();
		this._request = request;

		(async () => {
			try {
				for await (const results of request.search()) {
					messaging.sendEvent({ type: MessageType.SearchProgress, data: results });
				}
			} catch (e) {
				// Searches that were stopped, for example because the document closed, can fail.
				if (this._request !== request) {
					return;
				}
				this._request = undefined;
				// Finish the search, or the webview keeps waiting for it.
				messaging.sendEvent({
					type: MessageType.SearchProgress,
					data: { results: [], progress: 1 },
				});
				vscode.window.showErrorMessage(
					vscode.l10n.t("Search failed: {0}", e instanceof Error ? e.message : String(e)),
				);
			}
		})();
	}

	/**
	 * @description Cancels the search request and stops tracking in the provider
	 */
	public cancel(): void {
		this._request?.dispose();
		this._request = undefined;
	}
}
