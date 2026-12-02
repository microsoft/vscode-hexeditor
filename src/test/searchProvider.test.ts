/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import * as vscode from "vscode";
import { HexDocumentModel } from "../../shared/hexDocumentModel";
import {
	ExtensionHostMessageHandler,
	MessageType,
	SearchResultsWithProgress,
	ToWebviewMessage,
} from "../../shared/protocol";
import { HexDocument } from "../hexDocument";
import { SearchProvider } from "../searchProvider";
import { ISearchRequest } from "../searchRequest";
import { getTestFileAccessor } from "./util";

describe("SearchProvider", () => {
	const showErrorMessage = vscode.window.showErrorMessage;
	let errors: string[];
	let sent: ToWebviewMessage[];
	let messaging: ExtensionHostMessageHandler;

	beforeEach(() => {
		errors = [];
		sent = [];
		messaging = { sendEvent: (m: ToWebviewMessage) => sent.push(m) } as any;
		(vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string) => {
			errors.push(message);
			return Promise.resolve(undefined);
		};
	});

	afterEach(() => {
		vscode.window.showErrorMessage = showErrorMessage;
	});

	/** A request that yields some progress and then fails once `fail` is called. */
	const failingRequest = () => {
		let fail!: () => void;
		const failed = new Promise<void>(r => (fail = r));
		const request: ISearchRequest = {
			dispose: () => undefined,
			async *search(): AsyncIterable<SearchResultsWithProgress> {
				yield { results: [], progress: 0.5 };
				await failed;
				throw new Error("EACCES: permission denied");
			},
		};
		return { request, fail };
	};

	const tick = () => new Promise(r => setTimeout(r, 10));

	it("finishes and reports searches that fail", async () => {
		const { request, fail } = failingRequest();
		new SearchProvider().start(messaging, request);
		fail();
		await tick();

		expect(sent).to.deep.equal([
			{ type: MessageType.SearchProgress, data: { results: [], progress: 0.5 } },
			{ type: MessageType.SearchProgress, data: { results: [], progress: 1 } },
		]);
		expect(errors).to.have.lengthOf(1);
		expect(errors[0]).to.contain("EACCES");
	});

	it("ignores failures of searches that were stopped", async () => {
		const provider = new SearchProvider();
		const cancelled = failingRequest();
		provider.start(messaging, cancelled.request);
		await tick();
		provider.cancel();
		cancelled.fail();

		const replaced = failingRequest();
		provider.start(messaging, replaced.request);
		const replacement = failingRequest();
		provider.start(messaging, replacement.request);
		replaced.fail();
		await tick();

		expect(sent.every(m => m.type === MessageType.SearchProgress && m.data.progress < 1)).to.equal(
			true,
		);
		expect(errors).to.have.lengthOf(0);
	});

	it("stops searching when its document is disposed", async () => {
		const model = new HexDocumentModel({
			accessor: await getTestFileAccessor(new Uint8Array(16)),
			isFiniteSize: true,
			supportsLengthChanges: true,
		});
		const document = new HexDocument(model, false, 0);
		const { request, fail } = failingRequest();
		document.searchProvider.start(messaging, request);
		document.dispose();
		fail();
		await tick();

		expect(errors).to.have.lengthOf(0);
	});
});
