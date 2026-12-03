// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { DiffExtensionHostMessageHandler } from "../shared/diffWorkerProtocol";
import { HexDiffModel, HexDiffModelBuilder } from "../shared/hexDiffModel";
import { ExtensionHostMessageHandler } from "../shared/protocol";
import { parseQuery } from "../shared/util/uri";
import { Disposable } from "./dispose";
import { HexDocument } from "./hexDocument";

const EMPTY: never[] = [];

export class HexEditorRegistry extends Disposable {
	private readonly docs = new Map<HexDocument, Set<ExtensionHostMessageHandler>>();
	private readonly panels = new Map<ExtensionHostMessageHandler, vscode.WebviewPanel>();
	/** Messaging for the hex editor whose webview got focus last. */
	private lastFocused?: ExtensionHostMessageHandler;
	private readonly diffsBuilder = new Map<
		string,
		{ refCount: number; value: HexDiffModelBuilder }
	>();
	private onChangeEmitter = new vscode.EventEmitter<HexDocument | undefined>();
	private _activeDocument?: HexDocument;

	/**
	 * Event emitter that fires when the focused hex editor changes.
	 */
	public readonly onDidChangeActiveDocument = this.onChangeEmitter.event;

	/**
	 * The currently active hex editor.
	 */
	public get activeDocument() {
		return this._activeDocument;
	}

	/**
	 * Messaging for the active hex editor.
	 */
	public get activeMessaging(): Iterable<ExtensionHostMessageHandler> {
		return (this._activeDocument && this.docs.get(this._activeDocument)) || EMPTY;
	}

	constructor(private readonly initDiffWorker: () => DiffExtensionHostMessageHandler) {
		super();
		this._register(vscode.window.tabGroups.onDidChangeTabs(this.onChangedTabs, this));
		this._register(vscode.window.tabGroups.onDidChangeTabGroups(this.onChangedTabs, this));
		this.onChangedTabs();
	}

	/** Gets messaging info for a document */
	public getMessaging(document: HexDocument): Iterable<ExtensionHostMessageHandler> {
		return this.docs.get(document) || EMPTY;
	}

	/** Registers an opened hex document. */
	public add(
		document: HexDocument,
		messaging: ExtensionHostMessageHandler,
		panel?: vscode.WebviewPanel,
	) {
		let collection = this.docs.get(document);
		if (collection) {
			collection.add(messaging);
		} else {
			collection = new Set([messaging]);
			this.docs.set(document, collection);
		}

		// Sides of a diff become visible after their tab becomes active.
		const viewStateListener = panel?.onDidChangeViewState(() => this.onChangedTabs());
		if (panel) {
			this.panels.set(messaging, panel);
		}

		// re-evaluate, since if a hex editor was just opened it won't have created
		// a HexDocument by the time the tab change event is delivered.
		this.onChangedTabs();

		return {
			dispose: () => {
				viewStateListener?.dispose();
				this.panels.delete(messaging);
				if (this.lastFocused === messaging) {
					this.lastFocused = undefined;
				}
				collection!.delete(messaging);
				if (collection!.size === 0) {
					this.docs.delete(document);
				}
			},
		};
	}

	/**
	 * Notes that the webview of a hex editor got focus. VS Code doesn't tell
	 * extensions which side of a diff is focused, so it's used to pick the
	 * active side of the diff view.
	 */
	public didFocus(messaging: ExtensionHostMessageHandler) {
		this.lastFocused = messaging;
		this.onChangedTabs();
	}

	/**
	 * Gets the messaging for a side of the diff view: the active side, unless
	 * the resource is a side of a different diff, such as when a command runs
	 * from the title of an editor in an inactive group.
	 */
	public getDiffMessaging(resource?: vscode.Uri): ExtensionHostMessageHandler | undefined {
		let target = this._activeDocument?.diffSide ? this._activeDocument : undefined;
		if (resource) {
			const document = [...this.docs.keys()].find(d => d.uri.toString() === resource.toString());
			if (document?.diffSide && document.diffSide.token !== target?.diffSide?.token) {
				target = document;
			}
		}
		return target && this.docs.get(target)?.values().next().value;
	}

	/** Gets the documents showing the other side of the diff view the document is a side of. */
	public getDiffSiblings(document: HexDocument): HexDocument[] {
		const own = document.diffSide;
		return own
			? [...this.docs.keys()].filter(
					d => d.diffSide?.token === own.token && d.diffSide.side !== own.side,
				)
			: [];
	}

	/** returns a diff model using the file uri */
	public getDiff(uri: vscode.Uri): {
		builder: HexDiffModelBuilder | undefined;
		dispose: () => void;
	} {
		const { token } = parseQuery(uri.query);
		if (token === undefined) {
			return { builder: undefined, dispose: () => {} };
		}
		// Lazily initializes the diff worker, if it isn't
		// iniitalized already
		const messageHandler = this.initDiffWorker();

		// Creates a new diff model
		if (!this.diffsBuilder.has(token)) {
			this.diffsBuilder.set(token, {
				refCount: 0,
				value: new HexDiffModel.Builder(messageHandler),
			});
		}
		const builder = this.diffsBuilder.get(token)!;
		builder.refCount++;

		return {
			builder: builder.value,
			dispose: () => {
				builder.refCount--;
				if (builder.refCount === 0) {
					this.diffsBuilder.delete(token);
				}
			},
		};
	}

	private onChangedTabs() {
		const group = vscode.window.tabGroups.activeTabGroup;
		const input = group.activeTab?.input;
		const uri = input instanceof vscode.TabInputCustom ? input.uri : undefined;
		let next: HexDocument | undefined = undefined;
		if (uri) {
			for (const doc of this.docs.keys()) {
				if (doc.uri.toString() === uri.toString()) {
					next = doc;
					break;
				}
			}
		} else if (group.activeTab && input === undefined) {
			// The tabs of diffs between custom editors have no input.
			next = this.getActiveDiffSide(group.viewColumn);
		}

		if (next === this._activeDocument) {
			return;
		}

		this._activeDocument = next;
		vscode.commands.executeCommand("setContext", "hexEditor:isActive", !!next);
		this.onChangeEmitter.fire(next);
	}

	/**
	 * Gets the side of the diff view shown in the editor group whose webview
	 * had focus last, or else its modified side, which VS Code focuses when
	 * it opens a diff.
	 */
	private getActiveDiffSide(viewColumn: vscode.ViewColumn): HexDocument | undefined {
		let modified: HexDocument | undefined;
		for (const [document, messagings] of this.docs) {
			const diffSide = document.diffSide;
			if (!diffSide) {
				continue;
			}
			for (const messaging of messagings) {
				const panel = this.panels.get(messaging);
				if (!panel?.visible || panel.viewColumn !== viewColumn) {
					continue;
				}
				if (messaging === this.lastFocused) {
					return document;
				}
				if (diffSide.side === "modified") {
					modified = document;
				}
			}
		}
		return modified;
	}
}
