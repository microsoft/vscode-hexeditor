/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { HexDecorator } from "./decorators";
import { HexDocumentEditOp } from "./hexDocumentModel";
import { ISerializedEdits } from "./serialization";

export const enum MessageType {
	//#region to webview
	ReadyResponse,
	ReadRangeResponse,
	SearchProgress,
	SetEdits,
	SetEditMode,
	Saved,
	ReloadFromDisk,
	StashDisplayedOffset,
	GoToOffset,
	SetHoveredByte,
	SetFocusedByte,
	SetFocusedByteRange,
	SetSelectedCount,
	PopDisplayedOffset,
	DeleteAccepted,
	TriggerCopyAs,
	PasteResult,
	GoToDifferenceRequest,
	SetDisplayedOffset,
	//#endregion
	//#region from webview
	ReadyRequest,
	ReadRangeRequest,
	MakeEdits,
	RequestDeletes,
	SearchRequest,
	CancelSearch,
	SetInspectByte,
	UpdateEditorSettings,
	DoPaste,
	DoCopy,
	RequestPaste,
	EditorFocused,
	GoToDifferenceResponse,
	DisplayedOffsetChanged,
	//#endregion
}

export interface WebviewMessage<T> {
	messageId: number;
	inReplyTo?: number;
	body: T;
}

export const enum Endianness {
	Big = "big",
	Little = "little",
}

export const enum InspectorLocation {
	Hover = "hover",
	Aside = "aside",
	Sidebar = "sidebar",
}

/** Most bytes per row, matching the maximum of the `hexeditor.columnWidth` setting. */
export const maxColumnWidth = 512;

/** How bytes are colored by their value, from the `hexeditor.byteColors` setting. */
export const enum ByteColors {
	None = "none",
	DimZeros = "dimZeros",
	Categories = "categories",
	Rainbow = "rainbow",
}

/** Sizes bytes can be grouped in, matching the values of the `hexeditor.bytesPerGroup` setting. */
export const bytesPerGroupChoices: readonly number[] = [1, 2, 4, 8, 16];

export interface IEditorSettings {
	copyType: CopyFormat;
	showDecodedText: boolean;
	columnWidth: number;
	/** Number of bytes shown together, with a gap between each group. */
	bytesPerGroup: number;
	inspectorType: InspectorLocation;
	defaultEndianness: Endianness;
	byteColors: ByteColors;
	renderControlCharacters: boolean;
	/** Encoding of the decoded text, one of `decodedTextEncodings` in media/editor/decodedText.ts. */
	decodedTextEncoding: string;
}

export interface ICodeSettings {
	scrollBeyondLastLine: boolean;
	/** VS Code's `editor.accessibilitySupport` setting. */
	accessibilitySupport?: "auto" | "on" | "off";
}

export interface ReadyResponseMessage {
	type: MessageType.ReadyResponse;
	initialOffset: number;
	pageSize: number;
	edits: ISerializedEdits;
	editorSettings: IEditorSettings;
	codeSettings: ICodeSettings;
	unsavedEditIndex: number;
	fileSize: number | undefined;
	isReadonly: boolean;
	isLargeFile: boolean;
	editMode: HexDocumentEditOp.Insert | HexDocumentEditOp.Replace;
	decorators: HexDecorator[];
	/** Whether the editor shows a side of the diff view. */
	isDiff: boolean;
}

export interface SetEditModeMessage {
	type: MessageType.SetEditMode;
	mode: HexDocumentEditOp.Insert | HexDocumentEditOp.Replace;
}

export interface ReadRangeResponseMessage {
	type: MessageType.ReadRangeResponse;
	data: ArrayBuffer;
}

export interface SearchResult {
	from: number;
	to: number;
	previous: Uint8Array;
}

export interface SearchResultsWithProgress {
	results: SearchResult[];
	progress: number;
	capped?: boolean;
	outdated?: boolean;
}

export interface SearchProgressMessage {
	type: MessageType.SearchProgress;
	data: SearchResultsWithProgress;
}

/** Notifies the document is saved, any pending edits should be flushed */
export interface SavedMessage {
	type: MessageType.Saved;
	unsavedEditIndex: number;
}

/** Notifies that the underlying file is changed. Webview should throw away and re-request state. */
export interface ReloadMessage {
	type: MessageType.ReloadFromDisk;
}

/** Why the extension host changed the edits, so the webview can tell screen reader users. */
export const enum SetEditsReason {
	Undo = "undo",
	Redo = "redo",
	Paste = "paste",
}

/** Sets the edits that should be applied to the document */
export interface SetEditsMessage {
	type: MessageType.SetEdits;
	edits: ISerializedEdits;
	replaceFileSize?: number | null;
	appendOnly?: boolean;
	reason?: SetEditsReason;
}

/** Sets the displayed offset. */
export interface GoToOffsetMessage {
	type: MessageType.GoToOffset;
	offset: number;
}

/** Focuses a byte in the editor. */
export interface SetFocusedByteMessage {
	type: MessageType.SetFocusedByte;
	offset: number;
}

/** Focuses a byte range in the editor. */
export interface SetFocusedByteRangeMessage {
	type: MessageType.SetFocusedByteRange;
	startingOffset: number;
	endingOffset: number;
}

/** sets the count of selected bytes. */
export interface SetSelectedCountMessage {
	type: MessageType.SetSelectedCount;
	selected: number;
	focused?: number;
}

/** Sets the hovered byte in the editor */
export interface SetHoveredByteMessage {
	type: MessageType.SetHoveredByte;
	hovered?: number;
}

/** Saves the current offset shown in the editor. */
export interface StashDisplayedOffsetMessage {
	type: MessageType.StashDisplayedOffset;
}

/** Restored a stashed offset. */
export interface PopDisplayedOffsetMessage {
	type: MessageType.PopDisplayedOffset;
}

/** Acks a deletion request. */
export interface DeleteAcceptedMessage {
	type: MessageType.DeleteAccepted;
}

export const enum CopyFormat {
	HexOctets = "Hex Octets",
	Hex = "Hex",
	Literal = "Literal",
	Utf8 = "UTF-8",
	C = "C",
	Go = "Go",
	Java = "Java",
	JSON = "JSON",
	Base64 = "Base64",
	HexDump = "Hex Dump",
}

export interface TriggerCopyAsMessage {
	type: MessageType.TriggerCopyAs;
	format: CopyFormat;
}

/** Selects and reveals the next or previous difference in the diff view. */
export interface GoToDifferenceRequestMessage {
	type: MessageType.GoToDifferenceRequest;
	direction: 1 | -1;
}

/**
 * Scrolls a side of the diff view to the displayed offset of the other side.
 * Displayed offsets include the padding that lines up the sides, so they're
 * the same on both sides, unlike file offsets.
 */
export interface SetDisplayedOffsetMessage {
	type: MessageType.SetDisplayedOffset;
	offset: number;
}

export type ToWebviewMessage =
	| ReadyResponseMessage
	| ReadRangeResponseMessage
	| SearchProgressMessage
	| SavedMessage
	| ReloadMessage
	| GoToOffsetMessage
	| SetEditsMessage
	| SetFocusedByteMessage
	| SetFocusedByteRangeMessage
	| SetEditModeMessage
	| PopDisplayedOffsetMessage
	| StashDisplayedOffsetMessage
	| DeleteAcceptedMessage
	| TriggerCopyAsMessage
	| PasteResultMessage
	| GoToDifferenceRequestMessage
	| SetDisplayedOffsetMessage;

export interface ReadRangeMessage {
	type: MessageType.ReadRangeRequest;
	offset: number;
	bytes: number;
}

export interface MakeEditsMessage {
	type: MessageType.MakeEdits;
	edits: ISerializedEdits;
}

export type LiteralSearchQuery = { literal: (Uint8Array | "*")[] };

export type RegExpSearchQuery = { re: string };

export interface SearchRequestMessage {
	type: MessageType.SearchRequest;
	query: LiteralSearchQuery | RegExpSearchQuery;
	cap: number | undefined;
	caseSensitive: boolean;
}

export interface CancelSearchMessage {
	type: MessageType.CancelSearch;
}

export interface SetInspectByteMessage {
	type: MessageType.SetInspectByte;
	/** Undefined if the focused cell isn't a byte of the file, such as padding in the diff view. */
	offset: number | undefined;
	/**
	 * If set, the selected bytes from `offset` to `end` are inspected, rather
	 * than the bytes from the focused byte at `offset`.
	 */
	end?: number;
}

/** Number of bytes the data inspectors read, enough for the widest inspected type (GUID). */
export const dataInspectorLookahead = 16;

export interface ReadyRequestMessage {
	type: MessageType.ReadyRequest;
}

export interface UpdateEditorSettings {
	type: MessageType.UpdateEditorSettings;
	editorSettings: IEditorSettings;
}

export const enum PasteMode {
	Insert = "insert",
	Replace = "replace",
}

export interface PasteMessage {
	type: MessageType.DoPaste;
	offset: number;
	data: Uint8Array;
	mode: PasteMode;
}

/**
 * Pastes clipboard text without asking how to decode it, if a hex editor just
 * copied it from the bytes it decodes to by default. Answered with a
 * {@link PasteResultMessage}.
 */
export interface RequestPasteMessage {
	type: MessageType.RequestPaste;
	offset: number;
	text: string;
	/** Whether the text is pasted into the decoded text, which the paste popup decodes it for. */
	intoDecodedText: boolean;
	/** The copy format, which the paste popup also decodes the text for. */
	copyType: CopyFormat;
	mode: PasteMode;
}

/** Whether a {@link RequestPasteMessage} pasted the text. */
export interface PasteResultMessage {
	type: MessageType.PasteResult;
	pasted: boolean;
}

export interface CopyMessage {
	type: MessageType.DoCopy;
	selections: [from: number, to: number][];
	format: CopyFormat;
}

export interface RequestDeletesMessage {
	type: MessageType.RequestDeletes;
	deletes: { start: number; end: number }[];
	/** If set, the deleted bytes are first copied to the clipboard in this format (cut). */
	copyFormat?: CopyFormat;
}

/** Notifies the host that the webview got focus. */
export interface EditorFocusedMessage {
	type: MessageType.EditorFocused;
}

export interface GoToDifferenceResponseMessage {
	type: MessageType.GoToDifferenceResponse;
	/** Index of the difference that was revealed, unless there are none. */
	index: number | undefined;
	/** Number of differences. */
	count: number;
}

/** Notifies the host that a side of the diff view scrolled to the displayed offset. */
export interface DisplayedOffsetChangedMessage {
	type: MessageType.DisplayedOffsetChanged;
	offset: number;
}

export type FromWebviewMessage =
	| ReadRangeMessage
	| MakeEditsMessage
	| SearchRequestMessage
	| CancelSearchMessage
	| SetInspectByteMessage
	| SetSelectedCountMessage
	| SetHoveredByteMessage
	| ReadyRequestMessage
	| UpdateEditorSettings
	| PasteMessage
	| CopyMessage
	| RequestDeletesMessage
	| RequestPasteMessage
	| EditorFocusedMessage
	| GoToDifferenceResponseMessage
	| DisplayedOffsetChangedMessage;

export type ExtensionHostMessageHandler = MessageHandler<ToWebviewMessage, FromWebviewMessage>;
export type WebviewMessageHandler = MessageHandler<FromWebviewMessage, ToWebviewMessage>;

/**
 * Helper for postMessage-based RPC.
 */
export class MessageHandler<TTo, TFrom> {
	private messageIdCounter = 0;
	private readonly pendingMessages = new Map<
		number,
		{ resolve: (msg: TFrom) => void; reject: (err: Error) => void }
	>();

	constructor(
		public messageHandler: (msg: TFrom) => Promise<TTo | undefined>,
		private readonly postMessage: (msg: WebviewMessage<TTo>, transfer?: Transferable[]) => void,
	) {}

	/** Sends a request without waiting for a response */
	public sendEvent(body: TTo, transfer?: Transferable[]): void {
		this.postMessage({ body, messageId: this.messageIdCounter++ }, transfer);
	}

	/** Sends a request that expects a response */
	public sendRequest<TResponse extends TFrom>(
		msg: TTo,
		transfer?: Transferable[],
	): Promise<TResponse> {
		const id = this.messageIdCounter++;
		this.postMessage({ body: msg, messageId: id }, transfer);
		return new Promise<TResponse>((resolve, reject) => {
			this.pendingMessages.set(id, { resolve: resolve as (msg: TFrom) => void, reject });
		});
	}

	/** Sends a reply in response to a previous request */
	private sendReply(inReplyTo: WebviewMessage<TFrom>, reply: TTo): void {
		this.postMessage({
			body: reply,
			messageId: this.messageIdCounter++,
			inReplyTo: inReplyTo.messageId,
		});
	}

	/** Should be called when a postMessage is received */
	public handleMessage(message: WebviewMessage<TFrom>): void {
		if (message.inReplyTo !== undefined) {
			this.pendingMessages.get(message.inReplyTo)?.resolve(message.body);
			this.pendingMessages.delete(message.inReplyTo);
		} else {
			Promise.resolve(this.messageHandler(message.body)).then(
				reply => reply && this.sendReply(message, reply),
			);
		}
	}
}
