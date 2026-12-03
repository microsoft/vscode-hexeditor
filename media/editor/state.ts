/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { EventEmitter } from "cockatiel";
import { atom, createStore, type Atom, type Getter, type SetStateAction } from "jotai";
import { atomFamily } from "jotai-family";
import { HexDecorator, HexDecoratorType } from "../../shared/decorators";
import {
	DisplayOffsetMap,
	getDifferences,
	toDisplayOffsets,
	toFileOffsets,
} from "../../shared/diffOffsets";
import {
	buildEditTimeline,
	HexDocumentEdit,
	HexDocumentEditOp,
	HexDocumentEmptyInsertEdit,
	IEditTimeline,
	readUsingRanges,
} from "../../shared/hexDocumentModel";
import {
	FromWebviewMessage,
	IEditorSettings,
	InspectorLocation,
	MessageHandler,
	MessageType,
	ReadRangeResponseMessage,
	ReadyResponseMessage,
	SavedMessage,
	SearchResult,
	SearchResultsWithProgress,
	SetEditsMessage,
	SetEditsReason,
	ToWebviewMessage,
	WebviewMessage,
} from "../../shared/protocol";
import { deserializeEdits, serializeEdits } from "../../shared/serialization";
import { binarySearch } from "../../shared/util/binarySearch";
import { Range } from "../../shared/util/range";
import { defaultDecodedTextEncoding } from "./decodedText";
import { getApproxBytesWidth, toBytesPerGroup } from "./byteGroups";
import { getRevealScrollPosition } from "./scrolling";
import { clamp, getScrollDimensions } from "./util";

const acquireVsCodeApi: () => {
	postMessage(msg: unknown): void;
	getState(): any;
	setState(value: any): void;
} = (globalThis as any).acquireVsCodeApi;

export const vscode = acquireVsCodeApi?.();

export const setWebviewState = (key: string, value: unknown) => {
	vscode.setState?.({ ...(vscode.getState?.() ?? {}), [key]: value });
};

export const getWebviewState = <T>(key: string, defaultValue: T): T => {
	return (vscode.getState?.() ?? {})[key] ?? defaultValue;
};

type HandlerFn = (message: ToWebviewMessage) => Promise<FromWebviewMessage> | undefined;

const handles: { [T in ToWebviewMessage["type"]]?: HandlerFn | HandlerFn[] } = {};

export const registerHandler = <T extends ToWebviewMessage["type"]>(
	typ: T,
	handler: (msg: ToWebviewMessage & { type: T }) => Promise<FromWebviewMessage> | void,
): void => {
	const cast = handler as HandlerFn;
	const prev = handles[typ];
	if (!prev) {
		handles[typ] = cast;
	} else if (typeof prev === "function") {
		handles[typ] = [prev, cast];
	} else {
		prev.push(cast);
	}
};

/**
 * Gets the map between displayed and file offsets, once the editor is ready.
 * The webview works with displayed offsets, which include the padding of the
 * diff view, but exchanges file offsets with the extension host.
 */
const getDisplayOffsets = (): DisplayOffsetMap | undefined =>
	store.get(readyAtom) && store.get(displayOffsets);

export const messageHandler = new MessageHandler<FromWebviewMessage, ToWebviewMessage>(
	async msg => {
		const h = handles[msg.type];
		if (!h) {
			console.warn("unhandled message", msg);
		} else if (typeof h === "function") {
			return h(msg);
		} else {
			for (const fn of h) {
				fn(msg);
			}
		}
	},
	msg => {
		const map = getDisplayOffsets();
		vscode.postMessage(map ? { ...msg, body: toFileOffsets(msg.body, map) } : msg);
	},
);

window.addEventListener("message", (ev: MessageEvent<WebviewMessage<ToWebviewMessage>>) => {
	const map = getDisplayOffsets();
	messageHandler.handleMessage(
		map ? { ...ev.data, body: toDisplayOffsets(ev.data.body, map) } : ev.data,
	);
});

/** Store holding all webview state. Host messages write to it directly. */
export const store = createStore();

const applyUpdate = <T>(update: SetStateAction<T>, prev: T): T =>
	typeof update === "function" ? (update as (prev: T) => T)(prev) : update;

/**
 * An atom whose value is derived from `getDefault` until it is first written
 * with a different value. Unlike jotai/utils' atomWithDefault, writing the
 * current value is a no-op, so e.g. `setBounds(old => old)` doesn't stop
 * scrollBounds from tracking its default.
 */
const atomWithDefault = <T>(getDefault: (get: Getter) => T) => {
	const unset = Symbol("unset");
	const overwritten = atom<T | typeof unset>(unset);
	const anAtom = atom(
		get => {
			const value = get(overwritten);
			return value === unset ? getDefault(get) : value;
		},
		(get, set, update: SetStateAction<T>) => {
			const prev = get(anAtom);
			const next = applyUpdate(update, prev);
			if (!Object.is(next, prev)) {
				set(overwritten, next);
			}
		},
	);
	return anAtom;
};

const readyAtom = atom<ReadyResponseMessage | undefined>(undefined);

const getReady = (get: Getter): ReadyResponseMessage => {
	const ready = get(readyAtom);
	if (!ready) {
		throw new Error("Editor state was read before initializeState() resolved");
	}
	return ready;
};

/**
 * Requests the initial document state from the extension host and seeds the
 * store. It must resolve before the first render, so that only page data is
 * ever loaded asynchronously.
 */
export const initializeState = async (): Promise<void> => {
	const ready = await messageHandler.sendRequest<ReadyResponseMessage>({
		type: MessageType.ReadyRequest,
	});
	store.set(readyAtom, {
		...ready,
		initialOffset:
			vscode.getState()?.offset ??
			new DisplayOffsetMap(ready.decorators).toDisplay(ready.initialOffset),
	});

	if (ready.isDiff) {
		// VS Code doesn't tell extensions which side of a diff has focus.
		const onFocus = () => messageHandler.sendEvent({ type: MessageType.EditorFocused });
		window.addEventListener("focus", onFocus);
		if (document.hasFocus()) {
			onFocus();
		}

		syncedOffset = store.get(offsetBase);
		store.sub(offsetBase, () => {
			if (store.get(offsetBase) !== syncedOffset) {
				sendDisplayedOffset();
			}
		});
	}
};

/**
 * Registers a handler for a host message that updates editor state. Messages
 * that arrive before the ReadyResponse are dropped, since the ReadyResponse
 * already reflects the host's current state.
 */
const onHostMessage = <T extends ToWebviewMessage["type"]>(
	type: T,
	handler: (msg: ToWebviewMessage & { type: T }) => void,
) =>
	registerHandler(type, msg => {
		if (store.get(readyAtom)) {
			handler(msg);
		}
	});

/**
 * Selector for where the Data Inspector should be shown, if anywhere.
 * This is partially user configured, but may also change based off the
 * available editor width.
 */
export const dataInspectorLocation = atom(get => {
	const settings = get(editorSettings);
	const d = get(dimensions);
	if (settings.inspectorType === InspectorLocation.Sidebar) {
		return InspectorLocation.Sidebar;
	}

	// rough approximation, if there's no enough horizontal width then use a hover instead
	// Decoded text is roughly as wide as ungrouped bytes, rowPxHeight * columnWidth,
	// so count that for it, if shown, plus some sensible padding.
	const bytesWidth = getApproxBytesWidth(settings.columnWidth, get(bytesPerGroup), d.rowPxHeight);
	const textWidth = settings.showDecodedText ? d.rowPxHeight * settings.columnWidth : 0;
	if (bytesWidth + textWidth + 100 > d.width) {
		return InspectorLocation.Hover;
	}

	return settings.inspectorType;
});

export const isReadonly = atom(get => getReady(get).isReadonly);

export const codeSettings = atom(get => getReady(get).codeSettings);

export const decorators = atom(get => getReady(get).decorators);

/** Maps between displayed offsets, which include the padding of the diff view, and file offsets. */
export const displayOffsets = atom(get => new DisplayOffsetMap(get(decorators)));

/** Differences between the sides of the diff view, in displayed offsets. */
export const differences = atom(get => getDifferences(get(decorators)));

export const showReadonlyWarningForEl = atom<HTMLElement | null>(null);

const diskFileSize = atomWithDefault<number | undefined>(get => getReady(get).fileSize);

export const fileSize = atom(get => {
	const initial = get(diskFileSize);
	const sizeDelta = get(unsavedAndDecoratorEditTimeline).sizeDelta;
	return initial === undefined ? initial : initial + sizeDelta;
});

const initialOffset = atom(get => getReady(get).initialOffset);

const editorSettingsBase = atomWithDefault(get => getReady(get).editorSettings);

/** Editor settings which have changes persisted to user settings */
export const editorSettings = atom(
	get => get(editorSettingsBase),
	(get, set, update: SetStateAction<IEditorSettings>) => {
		const prev = get(editorSettingsBase);
		const next = applyUpdate(update, prev);
		if (next === prev) {
			return;
		}

		set(editorSettingsBase, next);
		messageHandler.sendEvent({ type: MessageType.UpdateEditorSettings, editorSettings: next });
	},
);

export const columnWidth = atom(get => get(editorSettings).columnWidth);

/** Number of bytes shown together in each group. */
export const bytesPerGroup = atom(get => toBytesPerGroup(get(editorSettings).bytesPerGroup));

export const copyType = atom(get => get(editorSettings).copyType);

export const showDecodedText = atom(get => get(editorSettings).showDecodedText);

export const byteColors = atom(get => get(editorSettings).byteColors);

export const renderControlCharacters = atom(get => !!get(editorSettings).renderControlCharacters);

export const decodedTextEncoding = atom(
	get => get(editorSettings).decodedTextEncoding ?? defaultDecodedTextEncoding,
);

// Atom used to invalidate data when a reload is requested.
const reloadGeneration = atom(0);

export const isLargeFile = atom(get => getReady(get).isLargeFile);

export const bypassLargeFilePrompt = atom(false);

export interface IDimensions {
	width: number;
	height: number;
	rowPxHeight: number;
}

/** Size of the window, and the height of a row. */
export const windowDimensions = atom<IDimensions>({ width: 0, height: 0, rowPxHeight: 24 });

/**
 * Width of the address gutter, bytes, and decoded text, in px. It's measured
 * from the header, whose columns line up with the rows.
 */
export const columnsWidth = atom(0);

/** Width of the rows that's visible, left of the vertical scrollbar, in px. */
export const visibleColumnsWidth = atom(
	get => get(windowDimensions).width - getScrollDimensions().width,
);

/**
 * Width of the address gutter, which stays in place while the rest of the
 * header and rows scroll under it, in px.
 */
export const addressGutterWidth = atom(0);

/** How far the header and rows can be scrolled horizontally, in px. */
export const maxScrollLeft = atom(get => Math.max(0, get(columnsWidth) - get(visibleColumnsWidth)));

const hasHorizontalScrollbar = atom(get => get(maxScrollLeft) > 0);

/**
 * Information about the layout size. The height leaves out the horizontal
 * scrollbar, when it's shown, so rows behind it don't count as displayed.
 */
export const dimensions = atom(get => {
	const d = get(windowDimensions);
	return get(hasHorizontalScrollbar)
		? { ...d, height: d.height - getScrollDimensions().height }
		: d;
});

const scrollLeftBase = atom(0);

const clampScrollLeft = (get: Getter, value: number) => clamp(0, value, get(maxScrollLeft));

/**
 * How far the header and rows are scrolled horizontally, in px. It's always
 * kept in range, so shrinking the content or growing the window never leaves
 * blank space on the right.
 */
export const scrollLeft = atom(
	get => clampScrollLeft(get, get(scrollLeftBase)),
	(get, set, update: SetStateAction<number>) => {
		const prev = clampScrollLeft(get, get(scrollLeftBase));
		set(scrollLeftBase, clampScrollLeft(get, applyUpdate(update, prev)));
	},
);

/** Scrolls horizontally as little as possible to show the rows from `start` to `end` px. */
export const revealHorizontally = atom(null, (get, set, span: { start: number; end: number }) =>
	set(scrollLeft, left =>
		getRevealScrollPosition(
			{ position: left, size: get(visibleColumnsWidth), covered: get(addressGutterWidth) },
			span.start,
			span.end,
		),
	),
);

/** Gets the number of bytes visible in the window. */
export const getDisplayedBytes = (d: IDimensions, columnWidth: number): number =>
	columnWidth * (Math.floor(d.height / d.rowPxHeight) - 1);

/** Gets whether the byte is visible in the current window. */
export const isByteVisible = (
	d: IDimensions,
	columnWidth: number,
	offset: number,
	byte: number,
): boolean => byte >= offset && byte - offset < getDisplayedBytes(d, columnWidth);

/** Returns the byte at the start of the row containing the given byte. */
export const startOfRowContainingByte = (byte: number, columnWidth: number): number =>
	Math.floor(byte / columnWidth) * columnWidth;

const offsetBase = atomWithDefault(get => get(initialOffset));

/** Currently displayed byte offset. Writes from the UI are persisted. */
export const offset = atom(
	get => get(offsetBase),
	(get, set, update: SetStateAction<number>) => {
		const prev = get(offsetBase);
		const next = applyUpdate(update, prev);
		if (next === prev) {
			return;
		}

		set(offsetBase, next);
		setWebviewState("offset", next);
	},
);

let stashed: { offset: number; scrollLeft: number } | undefined;

onHostMessage(MessageType.StashDisplayedOffset, () => {
	stashed = { offset: store.get(offsetBase), scrollLeft: store.get(scrollLeft) };
});

onHostMessage(MessageType.PopDisplayedOffset, () => {
	if (stashed !== undefined) {
		store.set(offsetBase, stashed.offset);
		store.set(scrollLeft, stashed.scrollLeft);
		stashed = undefined;
	}
});

onHostMessage(MessageType.GoToOffset, msg => {
	setWebviewState("offset", msg.offset);
	store.set(offsetBase, startOfRowContainingByte(msg.offset, store.get(columnWidth)));
});

/**
 * Scrolls the row containing the displayed offset to the top. Unlike the
 * offset, this makes sure the scroll bounds include it, even if it's far
 * before the bytes that were scrolled through so far.
 */
export const scrollToOffset = atom(null, (get, set, byte: number) => {
	const rowStart = startOfRowContainingByte(byte, get(columnWidth));
	set(offset, rowStart);
	set(scrollBounds, bounds => bounds.expandToContain(rowStart));
});

/**
 * Displayed offset that both sides of the diff view were last scrolled to.
 * The host relays the offset each side scrolls to to the other side, which
 * doesn't send it back, so that the sides don't fight over where to scroll.
 */
let syncedOffset: number | undefined;

/** Has the host scroll the other side of the diff view to the displayed offset. */
export const sendDisplayedOffset = (): void => {
	if (getReady(store.get).isDiff) {
		syncedOffset = store.get(offsetBase);
		messageHandler.sendEvent({ type: MessageType.DisplayedOffsetChanged, offset: syncedOffset });
	}
};

onHostMessage(MessageType.SetDisplayedOffset, msg => {
	syncedOffset = startOfRowContainingByte(msg.offset, store.get(columnWidth));
	store.set(scrollToOffset, syncedOffset);
});

/** Current edit mode */
export const editMode = atomWithDefault(get => getReady(get).editMode);

onHostMessage(MessageType.SetEditMode, msg => store.set(editMode, msg.mode));

/** Size of data pages, in bytes */
export const dataPageSize = atom(get => {
	const colWidth = get(columnWidth);
	const pageSize = getReady(get).pageSize;
	// Make sure the page size is a multiple of column width, since rendering
	// happens in page chunks.
	return Math.round(pageSize / colWidth) * colWidth;
});

/**
 * First and last byte that can be currently scrolled to. May expand with
 * infinite scrolling. Until it's first written, it tracks the initial bounds
 * for the current dimensions.
 */
export const scrollBounds = atomWithDefault<Range>(get => {
	const windowSize = getDisplayedBytes(get(dimensions), get(columnWidth));
	const offset = get(initialOffset);
	const scrollEnd = get(fileSize) ?? offset + windowSize * 2;

	return new Range(clamp(0, offset - windowSize, scrollEnd - windowSize), scrollEnd);
});

const editsBase = atomWithDefault<readonly HexDocumentEdit[]>(get =>
	deserializeEdits(getReady(get).edits),
);

/**
 * List of edits made locally and not synced with the extension host. Edits
 * appended through this atom are sent to the host; edits the host sends are
 * written to the base atom so they are not echoed back.
 */
export const edits = atom(
	get => get(editsBase),
	(get, set, update: SetStateAction<readonly HexDocumentEdit[]>) => {
		const prev = get(editsBase);
		const next = applyUpdate(update, prev);
		if (next === prev) {
			return;
		}

		set(editsBase, next);
		if (next.length > prev.length) {
			messageHandler.sendEvent({
				type: MessageType.MakeEdits,
				edits: serializeEdits(next.slice(prev.length)),
			});
		}
	},
);

const unsavedEditIndexBase = atomWithDefault(get => getReady(get).unsavedEditIndex);

export const unsavedEditIndex: Atom<number> = unsavedEditIndexBase;

/**
 * Timeline of all edits of the document. Includes both saved
 * and unsaved edits.
 */
export const allEditTimeline = atom(get => buildEditTimeline(get(edits)));

export const unsavedEditTimeline = atom(get =>
	buildEditTimeline(get(edits).slice(get(unsavedEditIndex))),
);

const emptyDecoratorEdits = atom(get =>
	get(decorators)
		.filter(record => record.type === HexDecoratorType.Empty)
		.map((value): HexDocumentEmptyInsertEdit => ({
			op: HexDocumentEditOp.EmptyInsert,
			offset: value.range.start,
			length: value.range.end - value.range.start,
		})),
);

/**
 * Creates the edit timeline for the unsaved edits and empty decorators.
 */
export const unsavedAndDecoratorEditTimeline = atom(get =>
	buildEditTimeline([...get(edits).slice(get(unsavedEditIndex)), ...get(emptyDecoratorEdits)]),
);

const hostEditsEmitter = new EventEmitter<{
	previous: readonly HexDocumentEdit[];
	edits: readonly HexDocumentEdit[];
	reason: SetEditsReason;
}>();

/** Fires when the extension host changes the edits for a reason, such as undo. */
export const onDidApplyHostEdits = hostEditsEmitter.addListener;

// Host-originated updates write the base atoms directly so they are not
// echoed back to the host. Multi-atom updates go through write-only atoms so
// subscribers see a single consistent change.
const applyHostEdits = atom(null, (get, set, msg: SetEditsMessage) => {
	if (msg.replaceFileSize !== undefined) {
		set(diskFileSize, msg.replaceFileSize ?? undefined);
	}
	const previous = get(editsBase);
	const edits = deserializeEdits(msg.edits);
	const next = msg.appendOnly ? [...previous, ...edits] : edits;
	set(editsBase, next);
	if (msg.reason !== undefined) {
		hostEditsEmitter.emit({ previous, edits: next, reason: msg.reason });
	}
});

const applySaved = atom(null, (get, set, msg: SavedMessage) => {
	// The saved edits leave the unsaved timeline once the index moves, so their
	// size delta has to be folded into the disk size first.
	const size = get(diskFileSize);
	if (size !== undefined) {
		set(diskFileSize, size + get(unsavedEditTimeline).sizeDelta);
	}
	set(unsavedEditIndexBase, msg.unsavedEditIndex);
});

const applyReload = atom(null, (_get, set) => {
	set(reloadGeneration, n => n + 1);
	// Reverting discards every edit on the host, so nothing is "saved" anymore.
	// Keeping the old index would hide the next edits from the unsaved timeline.
	set(unsavedEditIndexBase, 0);
	set(searchResults, prev => ({ ...prev, outdated: true }));
});

onHostMessage(MessageType.SetEdits, msg => store.set(applyHostEdits, msg));
onHostMessage(MessageType.Saved, msg => store.set(applySaved, msg));
onHostMessage(MessageType.ReloadFromDisk, () => store.set(applyReload));

/**
 * Minimum number of pages each page family retains. Pages are evicted so that
 * scrolling through a large file doesn't keep every visited (128 KiB) page in
 * memory.
 */
const minCachedPages = 32;

/**
 * Pages retained per family: at least a few screens' worth, so that pages
 * which are on screen (e.g. with many bytes per row and small debug-memory
 * pages) are never evicted while still mounted.
 */
const getMaxCachedPages = () => {
	const screenBytes = getDisplayedBytes(store.get(dimensions), store.get(columnWidth));
	return Math.max(minCachedPages, 4 * (Math.ceil(screenBytes / store.get(dataPageSize)) + 1));
};

/**
 * An atomFamily keyed by page number that only retains the most recently
 * requested pages. Evicted atoms are dropped from the family so the store can
 * garbage-collect their state once nothing reads them.
 */
const pageFamily = <T extends Atom<unknown>>(create: (pageNumber: number) => T) => {
	const family = atomFamily(create);
	const recent = new Set<number>();
	const getPage = (pageNumber: number): T => {
		recent.delete(pageNumber);
		recent.add(pageNumber);
		const max = getMaxCachedPages();
		while (recent.size > max) {
			const oldest = recent.values().next().value as number;
			recent.delete(oldest);
			family.remove(oldest);
		}
		return family(pageNumber);
	};
	return getPage;
};

const rawDataPages = pageFamily(pageNumber =>
	atom(async get => {
		get(reloadGeneration); // used to trigger invalidation
		get(unsavedEditIndex); // used to trigger invalidation when the user saves
		const pageSize = get(dataPageSize);
		const response = await messageHandler.sendRequest<ReadRangeResponseMessage>({
			type: MessageType.ReadRangeRequest,
			offset: pageSize * pageNumber,
			bytes: pageSize,
		});

		return new Uint8Array(response.data);
	}),
);

/** Creates pages of the file with the edits of the timeline applied. */
const editedPages = (timeline: Atom<IEditTimeline>) =>
	pageFamily(pageNumber =>
		atom(async get => {
			const pageSize = get(dataPageSize);
			const { ranges } = get(timeline);
			const target = new Uint8Array(pageSize);
			const it = readUsingRanges(
				{
					read: async (offset, target) => {
						const pageNo = Math.floor(offset / pageSize);
						const page = await get(rawDataPages(pageNo));
						const start = offset - pageNo * pageSize;
						const len = Math.min(page.byteLength - start, target.byteLength);
						target.set(page.subarray(start, start + len), 0);
						return len;
					},
				},
				ranges,
				pageSize * pageNumber,
				pageSize,
			);

			let soFar = 0;
			for await (const chunk of it) {
				const read = Math.min(chunk.length, target.length - soFar);
				target.set(chunk.subarray(0, read), soFar);
				soFar += read;
				if (soFar === pageSize) {
					return target;
				}
			}

			return target.subarray(0, soFar);
		}),
	);

/** Pages of the displayed data, including unsaved edits and the padding of the diff view. */
export const editedDataPages = editedPages(unsavedAndDecoratorEditTimeline);

/** Reads displayed bytes, including unsaved edits, which may span pages. */
export const readDisplayedBytes = async (offset: number, length: number): Promise<Uint8Array> => {
	const pageSize = store.get(dataPageSize);
	const bytes = new Uint8Array(length);
	let read = 0;
	while (read < length) {
		const pageNo = Math.floor((offset + read) / pageSize);
		const page = await store.get(editedDataPages(pageNo));
		const start = offset + read - pageNo * pageSize;
		const chunk = page.subarray(start, start + length - read);
		if (chunk.length === 0) {
			break;
		}
		bytes.set(chunk, read);
		read += chunk.length;
	}
	return bytes.subarray(0, read);
};

/** Pages of the file, including unsaved edits, by file offset. Unlike displayed data, they have no padding. */
export const filePages = editedPages(unsavedEditTimeline);

/** Returns the decorators in a page */
export const decoratorsPage = pageFamily(pageNumber =>
	atom(get => {
		const allDecorators = get(decorators);
		if (allDecorators.length === 0) {
			return [];
		}
		const pageSize = get(dataPageSize);
		const searcherByEnd = binarySearch<HexDecorator>(decorator => decorator.range.end);
		const startIndex = searcherByEnd(pageSize * pageNumber, allDecorators);
		const searcherByStart = binarySearch<HexDecorator>(d => d.range.start);
		const endIndex = searcherByStart(pageSize * pageNumber + pageSize + 1, allDecorators);
		return allDecorators.slice(startIndex, endIndex);
	}),
);

export const searchResults = atom<SearchResultsWithProgress>({
	results: [],
	progress: 1,
});

onHostMessage(MessageType.SearchProgress, msg => {
	store.set(searchResults, prev => ({
		progress: msg.data.progress,
		capped: msg.data.capped,
		results: prev.results.concat(msg.data.results),
	}));
});

export interface ISearchHighlights {
	/** Matches to highlight, sorted by offset. */
	results: readonly SearchResult[];
	/** The match the find widget is on, if any. */
	current?: SearchResult;
}

export const noSearchHighlights: ISearchHighlights = { results: [] };

/**
 * Search matches the data display highlights. The find widget sets them while
 * it's open and its results are up to date.
 */
export const searchHighlights = atom<ISearchHighlights>(noSearchHighlights);
