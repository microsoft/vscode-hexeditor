// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license

import { useAtomValue, useSetAtom, useStore } from "jotai";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HexDecorator, HexDecoratorType } from "../../shared/decorators";
import { EditRangeOp, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import {
	ByteColors,
	CopyFormat,
	DeleteAcceptedMessage,
	InspectorLocation,
	MessageType,
	PasteMode,
	PasteResultMessage,
} from "../../shared/protocol";
import { binarySearch } from "../../shared/util/binarySearch";
import { Range } from "../../shared/util/range";
import {
	formatByteCount,
	formatString,
	getCellLabel,
	getGridColumnIndex,
	getGridEntryByte,
	getGridRowCount,
	getGridRowIndex,
	getHostEditsAnnouncement,
	getTypedEditAnnouncement,
} from "./accessibility";
import { announce } from "./announcer";
import { getByteColorGroup } from "./byteColors";
import { startsGroup } from "./byteGroups";
import { PasteContext, PastePopup } from "./copyPaste";
import _style from "./dataDisplay.css";
import {
	CellFocus,
	dataCellCls,
	FocusedElement,
	getDataCellElement,
	useCellFocus,
	useDisplayContext,
	useIsHovered,
	useIsSelected,
	useIsUnsaved,
} from "./dataDisplayContext";
import { DataInspectorAside } from "./dataInspector";
import {
	DecodedKind,
	decodeCells,
	encodeCharacter,
	getDecodingContext,
	IDecodedCells,
} from "./decodedText";
import { FindMatchFlags, getRowFindMatches } from "./findMatches";
import {
	useGlobalHandler,
	useLastAsyncAtomValue,
	useOnChange,
	useSize,
	useUniqueId,
} from "./hooks";
import { getNavigationDelta } from "./keyboardNavigation";
import { getRowSelectionRange } from "./rowSelection";
import * as select from "./state";
import { strings } from "./strings";
import {
	clamp,
	clsx,
	getScrollDimensions,
	HexDecoratorStyles,
	isMac,
	parseHexDigit,
	throwOnUndefinedAccessInDev,
} from "./util";

const style = throwOnUndefinedAccessInDev(_style);

/** Classes of the cells for each byte value. */
interface IByteCellStyles {
	byteClasses: readonly (string | undefined)[];
	/** Classes of decoded text cells that show a character. */
	characterClasses: readonly (string | undefined)[];
	/** Classes of decoded text cells that show a symbol, which are dimmer. */
	symbolClasses: readonly (string | undefined)[];
}

const byteCellStyles = new Map<string, IByteCellStyles>();

/**
 * Gets the classes of cells by byte value, so that rendering a cell is a
 * lookup. The tables are built once for each setting.
 */
const getByteCellStyles = (byteColors: ByteColors): IByteCellStyles => {
	let styles = byteCellStyles.get(byteColors);
	if (styles) {
		return styles;
	}

	const byteClasses: (string | undefined)[] = [];
	const characterClasses: (string | undefined)[] = [];
	const symbolClasses: (string | undefined)[] = [];
	for (let value = 0; value < 256; value++) {
		const group = getByteColorGroup(byteColors, value);
		// Zeros are dimmed like the symbols in the decoded text, and other bytes
		// get the color of their group.
		const colorClass =
			group === undefined
				? undefined
				: group === "zero"
					? style.byteZero
					: clsx(style.byteColor, style[toClassName(`byte-${group}`)]);
		byteClasses[value] = colorClass;
		characterClasses[value] = colorClass;
		symbolClasses[value] =
			group === undefined || group === "zero"
				? style.nonGraphicChar
				: clsx(colorClass, style.nonGraphicChar);
	}
	styles = { byteClasses, characterClasses, symbolClasses };
	byteCellStyles.set(byteColors, styles);
	return styles;
};

/** Converts a CSS class name to the camel case name that CSS modules export. */
const toClassName = (cssClass: string) =>
	cssClass.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

const EmptyDataCell: React.FC<{ className?: string }> = ({ className }) => (
	<span className={clsx(dataCellCls, className)} aria-hidden style={{ visibility: "hidden" }}>
		00
	</span>
);

const Byte: React.FC<{ value: number; className?: string }> = ({ value, className }) => (
	<span className={clsx(dataCellCls, className)}>
		{value.toString(16).padStart(2, "0").toUpperCase()}
	</span>
);

/**
 * Gets the class that places the byte in the column of a row in its group.
 * Single bytes keep their square cells.
 */
const getByteGroupCls = (column: number, bytesPerGroup: number) =>
	bytesPerGroup > 1
		? clsx(style.groupedByte, startsGroup(column, bytesPerGroup) && style.groupStart)
		: undefined;

// Byte cells are square, and show two (hex) characters, but text cells show a
// single character so can be narrower--by this constant multiplier.
// (must match value at dataDisplay.css#.data-cell-char)
const textCellWidth = 0.5;

const DataCellGroup: React.FC<React.ComponentProps<"div">> = ({
	children,
	className,
	...props
}) => (
	<div className={clsx(style.dataCellGroup, className)} {...props}>
		{children}
	</div>
);

const Address: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
	children,
	className,
	...props
}) => (
	<div className={clsx(style.address, className)} {...props}>
		{children}
	</div>
);

/** Returns whether the focused byte is in the row starting at the offset. */
const useIsActiveRow = (offset: number, columnWidth: number): boolean => {
	const ctx = useDisplayContext();
	const isInRow = (element: FocusedElement | undefined) =>
		!!element && element.byte >= offset && element.byte < offset + columnWidth;
	const [isActive, setIsActive] = useState(() => isInRow(ctx.focusedElement));

	useEffect(() => {
		setIsActive(isInRow(ctx.focusedElement));
		const disposable = ctx.onDidFocus(element => setIsActive(isInRow(element)));
		return () => disposable.dispose();
	}, [offset, columnWidth]);

	return isActive;
};

/** Offset shown in the gutter of a row. Clicking or dragging on it selects whole rows. */
const RowAddress: React.FC<{
	id: string;
	offset: number;
	columnWidth: number;
	fileSize: number;
}> = ({ id, offset, columnWidth, fileSize }) => {
	const ctx = useDisplayContext();
	const isActive = useIsActiveRow(offset, columnWidth);
	// In the diff view, rows show the file offset of their first byte, and
	// rows that are all padding show none, like padding lines in VS Code's diff editor.
	const address = useAtomValue(select.displayOffsets).getRowAddress(offset, columnWidth);

	const onMouseDown = (e: React.MouseEvent) => {
		if (e.button !== 0) {
			return;
		}

		e.preventDefault();
		const anchor = e.shiftKey && ctx.focusedElement ? ctx.focusedElement.byte : offset;
		const rowSelection = { anchor, columnWidth, fileSize };
		const range = getRowSelectionRange(rowSelection, offset);
		if (!range) {
			return;
		}

		ctx.isSelecting = undefined;
		ctx.rowSelection = rowSelection;
		if (!e.shiftKey) {
			ctx.focusedElement = new FocusedElement(false, range.start);
		}
		if (e.ctrlKey || e.metaKey) {
			ctx.addSelectionRange(range);
		} else {
			ctx.setSelectionRanges([range]);
		}
	};

	const onMouseEnter = () => {
		const range = ctx.rowSelection && getRowSelectionRange(ctx.rowSelection, offset);
		if (range) {
			ctx.replaceLastSelectionRange(range);
		}
	};

	return (
		<Address
			id={id}
			className={isActive ? style.addressActive : undefined}
			onMouseDown={onMouseDown}
			onMouseEnter={onMouseEnter}
		>
			{address === undefined ? (
				<span style={{ visibility: "hidden" }}>00000000</span>
			) : (
				address.toString(16).padStart(8, "0")
			)}
		</Address>
	);
};

/** Space to show beside a byte that's scrolled into view, enough for the cursor outline. */
const revealMargin = 4;

/**
 * Gets where the element is horizontally, relative to the header or rows
 * containing it, with a margin for scrolling it into view.
 */
const getHorizontalSpan = (element: Element, container: Element) => {
	const rect = element.getBoundingClientRect();
	const containerLeft = container.getBoundingClientRect().left;
	return {
		start: rect.left - containerLeft - revealMargin,
		end: rect.right - containerLeft + revealMargin,
	};
};

export const DataHeader: React.FC = () => {
	const ctx = useDisplayContext();
	const editorSettings = useAtomValue(select.editorSettings);
	const bytesPerGroup = useAtomValue(select.bytesPerGroup);
	const inspectorLocation = useAtomValue(select.dataInspectorLocation);
	const setColumnsWidth = useSetAtom(select.columnsWidth);
	const setGutterWidth = useSetAtom(select.addressGutterWidth);
	const revealHorizontally = useSetAtom(select.revealHorizontally);
	const headerRef = useRef<HTMLDivElement | null>(null);
	const columnsRef = useRef<HTMLDivElement | null>(null);
	const gutterRef = useRef<HTMLDivElement | null>(null);
	const bytesRef = useRef<HTMLDivElement | null>(null);

	// The header's columns line up with the rows, so they give the widths of the rows.
	const { width } = useSize(columnsRef);
	useLayoutEffect(() => setColumnsWidth(width), [width]);
	const { width: gutterWidth } = useSize(gutterRef);
	useLayoutEffect(() => setGutterWidth(gutterWidth), [gutterWidth]);

	useEffect(() => {
		const disposable = ctx.onDidRequestRevealColumn(byte => {
			const cell = bytesRef.current?.children[byte % editorSettings.columnWidth];
			if (cell && headerRef.current) {
				revealHorizontally(getHorizontalSpan(cell, headerRef.current));
			}
		});
		return () => disposable.dispose();
	}, [editorSettings.columnWidth]);

	return (
		<div className={style.header} ref={headerRef}>
			{/* Cells are labeled with their offsets, so the column offsets are only shown. */}
			<div className={style.headerColumns} ref={columnsRef} aria-hidden="true">
				<DataCellGroup className={style.addressGutter} ref={gutterRef} aria-hidden="true">
					<Address style={{ visibility: "hidden" }}>00000000</Address>
				</DataCellGroup>
				<DataCellGroup ref={bytesRef}>
					{new Array(editorSettings.columnWidth).fill(0).map((_v, i) => {
						const className = getByteGroupCls(i, bytesPerGroup);
						// Grouped bytes are labeled once, above the first byte of each group.
						return i % bytesPerGroup === 0 ? (
							<Byte key={i} value={i & 0xff} className={className} />
						) : (
							<span key={i} className={clsx(dataCellCls, className)} />
						);
					})}
				</DataCellGroup>
				{editorSettings.showDecodedText && (
					// Calculated decoded width so that the Data Inspector is displayed at the right position
					// Flex-shrink prevents the data inspector overlapping on narrow screens
					<DataCellGroup
						style={{
							width: `calc(var(--cell-size) * ${editorSettings.columnWidth * textCellWidth})`,
							flexShrink: 0,
						}}
					>
						{strings.decodedText}
					</DataCellGroup>
				)}
			</div>
			{inspectorLocation === InspectorLocation.Aside && <DataInspector />}
		</div>
	);
};

/** Component that shows a Data Inspector header, and the inspector itself directly below when appropriate. */
const DataInspector: React.FC = () => {
	const [isInspecting, setIsInspecting] = useState(false);
	return (
		<DataCellGroup
			style={{ position: "relative", flexGrow: 1 }}
			role="region"
			aria-label={strings.dataInspector}
		>
			{isInspecting ? <span aria-hidden="true">{strings.dataInspector}</span> : null}
			<div
				className={style.dataInspectorWrap}
				style={{ "--scrollbar-width": `${getScrollDimensions().width}px` } as React.CSSProperties}
			>
				<DataInspectorAside onInspecting={setIsInspecting} />
			</div>
		</DataCellGroup>
	);
};

export const DataDisplay: React.FC = () => {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const setOffset = useSetAtom(select.offset);
	const setScrollBounds = useSetAtom(select.scrollBounds);
	const revealHorizontally = useSetAtom(select.revealHorizontally);
	const columnWidth = useAtomValue(select.columnWidth);
	const dimensions = useAtomValue(select.dimensions);
	const fileSize = useAtomValue(select.fileSize);
	const copyType = useAtomValue(select.copyType);
	const allEditTimeline = useAtomValue(select.allEditTimeline);
	const unsavedEditIndex = useAtomValue(select.unsavedEditIndex);
	const setReadonlyWarning = useSetAtom(select.showReadonlyWarningForEl);
	const showDecodedText = useAtomValue(select.showDecodedText);
	const ctx = useDisplayContext();
	const [pasting, setPasting] = useState<PasteContext | undefined>();
	const descriptionId = useUniqueId("grid-description-");

	useEffect(() => {
		const l = () => {
			ctx.isSelecting = undefined;
			ctx.rowSelection = undefined;
		};
		window.addEventListener("mouseup", l, { passive: true });
		return () => window.removeEventListener("mouseup", l);
	}, []);

	// Only the cells of the tab stop are in the tab order. While they're
	// scrolled out of view, the grid takes their place, and focuses a byte
	// in view when it gets focus.
	useEffect(() => {
		const update = (isTabStopRendered: boolean) => {
			if (isTabStopRendered) {
				containerRef.current?.removeAttribute("tabindex");
			} else {
				containerRef.current?.setAttribute("tabindex", "0");
			}
		};
		update(ctx.isTabStopRendered);
		const disposable = ctx.onDidChangeIsTabStopRendered(update);
		return () => disposable.dispose();
	}, []);

	// Focus doesn't move to bytes that are changed by undo, redo, or paste, so tell screen readers.
	useEffect(() => {
		const disposable = select.onDidApplyHostEdits(({ previous, edits, reason }) => {
			const message = getHostEditsAnnouncement(strings, previous, edits, reason);
			if (message) {
				announce(message);
			}
		});
		return () => disposable.dispose();
	}, []);

	const announceSelection = () =>
		announce(
			formatString(strings.announceSelected, formatByteCount(strings, ctx.getSelectedByteCount())),
		);

	// Key of a newly focused element to scroll into view horizontally once it's
	// rendered and gets DOM focus. Only new focus is revealed, so that focus
	// coming back to the webview doesn't scroll.
	const pendingHorizontalReveal = useRef<bigint | undefined>(undefined);

	// When the focused byte changes, make sure it's in view
	useEffect(() => {
		const disposable = ctx.onDidChangeAnyFocus(byte => {
			if (byte === undefined) {
				return;
			}

			// Selecting rows in the gutter focuses their first byte, but shouldn't
			// scroll away from the bytes that are shown.
			pendingHorizontalReveal.current = ctx.rowSelection ? undefined : ctx.focusedElement?.key;

			const displayedBytes = select.getDisplayedBytes(dimensions, columnWidth);
			const byteRowStart = select.startOfRowContainingByte(byte, columnWidth);
			let newOffset: number;

			setOffset(offset => {
				// If the focused byte is before the selected byte, adjust upwards.
				// If the focused byte is off the window, adjust the offset so it's displayed
				if (byte < offset) {
					return (newOffset = byteRowStart);
				} else if (byte - offset >= displayedBytes) {
					return (newOffset = byteRowStart - displayedBytes + columnWidth);
				} else {
					return offset;
				}
			});

			if (newOffset! !== undefined) {
				// Ensure the scroll bounds contain the new offset.
				setScrollBounds(scrollBounds => {
					if (newOffset < scrollBounds.start) {
						return scrollBounds.expandToContain(newOffset);
					} else if (newOffset > scrollBounds.end) {
						return scrollBounds.expandToContain(newOffset + displayedBytes * 2);
					} else {
						return scrollBounds;
					}
				});
			}
		});
		return () => disposable.dispose();
	}, [dimensions, columnWidth]);

	// Whenever the edit timeline changes, update unsaved ranges.
	useEffect(() => {
		const unsavedRanges: Range[] = [];
		for (let i = 0; i < allEditTimeline.ranges.length; i++) {
			const range = allEditTimeline.ranges[i];
			// todo: eventually support delete decorations?
			if (range.op !== EditRangeOp.Insert || range.editIndex < unsavedEditIndex) {
				continue;
			}

			if (range.value.byteLength > 0) {
				unsavedRanges.push(new Range(range.offset, range.offset + range.value.byteLength));
			}
		}
		ctx.unsavedRanges = unsavedRanges;
	}, [allEditTimeline, unsavedEditIndex]);

	const isDataFocused = () =>
		document.activeElement === document.body ||
		!!containerRef.current?.contains(document.activeElement);

	const store = useStore();
	const selectAllBytes = useCallback(() => {
		if (fileSize === undefined) {
			return false;
		}

		ctx.isSelecting = undefined;
		if (!ctx.focusedElement && fileSize > 0) {
			// Copying needs a focused byte, so focus the first visible one to avoid scrolling.
			const firstVisible = store.get(select.offset);
			ctx.focusedElement = new FocusedElement(false, Math.min(firstVisible, fileSize - 1));
		}
		ctx.setSelectionRanges(fileSize > 0 ? [new Range(0, fileSize)] : []);
		announceSelection();
		return true;
	}, [fileSize, store]);

	// "Select All" from the keyboard, the Edit menu, or VS Code (which runs
	// `document.execCommand("selectAll")` in the webview) dispatches `selectstart`
	// on the body when focus isn't in an editable element. Select all bytes
	// instead of letting the browser select all of the text on the page.
	useGlobalHandler(
		"selectstart",
		(e: Event) => {
			if (e.target === document.body && isDataFocused() && selectAllBytes()) {
				e.preventDefault();
			}
		},
		[selectAllBytes],
	);

	useGlobalHandler(
		"keydown",
		(e: KeyboardEvent) => {
			// handle keydown events not sent to a more specific element. The user can
			// scroll to a point where the 'focused' element is no longer rendered,
			// but we still want to allow use of arrow keys.
			if (!isDataFocused()) {
				return;
			}

			if (
				(isMac ? e.metaKey : e.ctrlKey) &&
				!e.altKey &&
				!e.shiftKey &&
				e.key.toLowerCase() === "a"
			) {
				if (selectAllBytes()) {
					e.preventDefault();
				}
				return;
			}

			// Without a focused byte, such as after a popup closed, continue from the last one.
			const current = ctx.focusedElement || ctx.tabStop;
			const delta = getNavigationDelta(e, {
				byte: current.byte,
				columnWidth,
				displayedBytes: select.getDisplayedBytes(dimensions, columnWidth),
				fileSize,
				isMac,
			});

			const next = new FocusedElement(
				current.char,
				// Clamp on fileSize due to the added data cell for appending bytes at eof
				clamp(0, current.byte + delta, fileSize !== undefined ? fileSize : Infinity),
			);
			if (next.key === current.key) {
				return;
			}

			e.preventDefault();
			e.stopPropagation();
			ctx.focusedElement = next;

			if (e.shiftKey) {
				const srange = ctx.selection[0];
				// On a shift key, expand the selection to include the byte. If there
				// was no previous selection, create one. If the old selection didn't
				// include the newly focused byte, expand it. Otherwise, adjust the
				// closer of the start or end of the selection to the focused byte
				// (allows shrinking the selection.)
				if (!srange) {
					ctx.setSelectionRanges([Range.inclusive(current.byte, next.byte)]);
				} else if (!srange.includes(next.byte)) {
					ctx.replaceLastSelectionRange(srange.expandToContain(next.byte));
				} else {
					const closerToEnd =
						Math.abs(srange.end - current.byte) < Math.abs(srange.start - current.byte);
					const nextRange = closerToEnd
						? new Range(srange.start, next.byte + 1)
						: new Range(next.byte, srange.end);
					ctx.replaceLastSelectionRange(nextRange);
				}
				announceSelection();
			} else {
				ctx.setSelectionRanges([Range.single(next.byte)]);
			}
		},
		[dimensions, columnWidth, fileSize, selectAllBytes],
	);

	useGlobalHandler<ClipboardEvent>("paste", evt => {
		const target = document.activeElement;
		if (!(target instanceof HTMLElement) || !target.classList.contains(dataCellCls)) {
			return;
		}

		if (ctx.isReadonly) {
			setReadonlyWarning(target);
			return;
		}

		const pasteData = evt.clipboardData?.getData("text");
		const focused = ctx.focusedElement;
		if (!pasteData || !focused) {
			return;
		}

		// Text a hex editor just copied is pasted in the current edit mode without
		// asking how to decode it, if it decodes by default to the copied bytes.
		// Otherwise the user chooses how to decode it.
		select.messageHandler
			.sendRequest<PasteResultMessage>({
				type: MessageType.RequestPaste,
				offset: focused.byte,
				text: pasteData,
				intoDecodedText: focused.char,
				copyType: store.get(select.copyType),
				mode:
					store.get(select.editMode) === HexDocumentEditOp.Insert
						? PasteMode.Insert
						: PasteMode.Replace,
			})
			.then(result => {
				if (!result.pasted) {
					setPasting({ target, offset: focused.byte, data: pasteData, intoDecodedText: focused.char });
				}
			});
	});

	useGlobalHandler<ClipboardEvent>("copy", () => {
		if (ctx.focusedElement) {
			select.messageHandler.sendEvent({
				type: MessageType.DoCopy,
				selections: ctx.selection.map(r => [r.start, r.end]),
				format: ctx.focusedElement.char ? CopyFormat.Utf8 : copyType,
			});
		}
	});

	useGlobalHandler<ClipboardEvent>(
		"cut",
		evt => {
			const focused = ctx.focusedElement;
			if (!focused || !isDataFocused()) {
				return;
			}

			evt.preventDefault();
			if (ctx.isReadonly) {
				setReadonlyWarning(getDataCellElement(focused) as HTMLElement | null);
				return;
			}

			const deletes = ctx.getSelectionRanges().map(r => ({ start: r.start, end: r.end }));
			if (!deletes.length) {
				return;
			}

			select.messageHandler
				.sendRequest<DeleteAcceptedMessage>({
					type: MessageType.RequestDeletes,
					deletes,
					copyFormat: focused.char ? CopyFormat.Utf8 : copyType,
				})
				.then(() => {
					ctx.setSelectionRanges([]);
					const count = deletes.reduce((n, d) => n + d.end - d.start, 0);
					announce(formatString(strings.announceCut, formatByteCount(strings, count)));
				});
		},
		[copyType],
	);

	const clearPasting = useCallback(() => setPasting(undefined), []);

	const onFocus = (e: React.FocusEvent) => {
		if (e.target === e.currentTarget) {
			const byte = getGridEntryByte(store.get(select.offset), fileSize, ctx.isReadonly);
			if (byte !== undefined) {
				ctx.focusCell(new FocusedElement(ctx.tabStop.char && showDecodedText, byte));
			}
			return;
		}

		const key = e.target.getAttribute("data-key");
		if (containerRef.current && key !== null && key === String(pendingHorizontalReveal.current)) {
			pendingHorizontalReveal.current = undefined;
			revealHorizontally(getHorizontalSpan(e.target, containerRef.current));
		}
	};

	return (
		<>
			<div
				ref={containerRef}
				className={style.dataDisplay}
				onFocus={onFocus}
				role="grid"
				aria-label={strings.hexEditor}
				aria-describedby={descriptionId}
				aria-rowcount={getGridRowCount(fileSize, columnWidth, ctx.isReadonly)}
				aria-colcount={showDecodedText ? columnWidth * 2 : columnWidth}
				aria-multiselectable="true"
				aria-readonly={ctx.isReadonly || undefined}
			>
				<DataRows />
				<PastePopup context={pasting} hide={clearPasting} />
			</div>
			<EditModeDescription id={descriptionId} />
		</>
	);
};

/**
 * Hidden description of the grid, read when focus moves into it, with the
 * edit mode. Changes to the edit mode are announced.
 */
const EditModeDescription: React.FC<{ id: string }> = ({ id }) => {
	const ctx = useDisplayContext();
	const editMode = useAtomValue(select.editMode);
	const description = ctx.isReadonly
		? strings.readonlyMode
		: editMode === HexDocumentEditOp.Replace
			? strings.replaceMode
			: strings.insertMode;
	useOnChange(description, announce);

	return (
		<div id={id} hidden>
			{description}
		</div>
	);
};

const DataRows: React.FC = () => {
	const ctx = useDisplayContext();
	const offset = useAtomValue(select.offset);
	const columnWidth = useAtomValue(select.columnWidth);
	const bytesPerGroup = useAtomValue(select.bytesPerGroup);
	const showDecodedText = useAtomValue(select.showDecodedText);
	const dimensions = useAtomValue(select.dimensions);
	const fileSize = useAtomValue(select.fileSize) ?? Infinity;

	const displayedBytes = select.getDisplayedBytes(dimensions, columnWidth);
	const dataPageSize = useAtomValue(select.dataPageSize);

	const startPageNo = Math.floor(offset / dataPageSize);
	const startPageStartsAt = startPageNo * dataPageSize;
	const endPageNo = Math.floor((offset + displayedBytes) / dataPageSize);
	const endPageStartsAt = endPageNo * dataPageSize;

	const rows: React.ReactElement[] = [];
	// i === startPageStartsAt so that we always show at least 1 page, allowing users to append to empty files (#534)
	for (let i = startPageStartsAt; i <= endPageStartsAt && (i === startPageStartsAt || i < fileSize); i += dataPageSize) {
		rows.push(
			<DataPage
				key={i}
				pageNo={i / dataPageSize}
				pageStart={i}
				rowsStart={Math.max(i, offset)}
				rowsEnd={Math.min(i + dataPageSize, offset + displayedBytes)}
				top={((i - offset) / columnWidth) * dimensions.rowPxHeight}
				columnWidth={columnWidth}
				bytesPerGroup={bytesPerGroup}
				showDecodedText={showDecodedText}
				fileSize={fileSize}
				isReadonly={ctx.isReadonly}
				dimensions={dimensions}
			/>,
		);
	}

	return <>{rows}</>;
};

const LoadingDataRow: React.FC<{
	width: number;
	bytesPerGroup: number;
	showDecodedText: boolean;
}> = ({ width, bytesPerGroup, showDecodedText }) => {
	const bytes: React.ReactNode[] = [];
	const chars: React.ReactNode[] = [];
	const text = strings.loadingUpper;
	for (let i = 0; i < width; i++) {
		const str = (text[i * 2] || ".") + (text[i * 2 + 1] || ".");
		const cell = (className?: string) => (
			<span className={clsx(dataCellCls, className)} aria-hidden style={{ opacity: 0.5 }} key={i}>
				{str}
			</span>
		);
		bytes.push(cell(getByteGroupCls(i, bytesPerGroup)));
		chars.push(cell());
	}

	return (
		<>
			<DataCellGroup>{bytes}</DataCellGroup>
			{showDecodedText && <DataCellGroup>{chars}</DataCellGroup>}
		</>
	);
};

interface IDataPageProps {
	// Page number
	pageNo: number;
	// Start of the page
	pageStart: number;
	// the offset rows should start displaying at
	rowsStart: number;
	// the offset rows should finish displaying at
	rowsEnd: number;
	// count of many rows are displayed before this data page
	top: number;

	// common properties:
	columnWidth: number;
	bytesPerGroup: number;
	fileSize: number;
	isReadonly: boolean;
	showDecodedText: boolean;
	dimensions: select.IDimensions;
}

// Page data is read without Suspense so already-loaded data stays on screen
// while a page reloads, and newly scrolled-to pages render their loading rows
// directly instead of waiting on React's Suspense reveal throttling.
const DataPage: React.FC<IDataPageProps> = props => (
	<div className={style.dataPage} style={{ transform: `translateY(${props.top}px)` }}>
		<DataPageContents {...props} />
	</div>
);

const generateRows = (
	props: IDataPageProps,
	fn: (offset: number, isRowWithInsertDataCell: boolean) => React.ReactNode,
	isLoading = false,
) => {
	const rows: React.ReactNode[] = [];
	let row = (props.rowsStart - props.pageStart) / props.columnWidth;
	const lastRowIndex = props.columnWidth * Math.floor(props.fileSize / props.columnWidth);
	for (let i = props.rowsStart; i < props.rowsEnd && i <= lastRowIndex; i += props.columnWidth) {
		// Rows of a read-only file that's a whole number of rows long end with
		// an empty row, where editable files have the cell for appending.
		const hasCells = !isLoading && (i < props.fileSize || !props.isReadonly);
		const addressId = `row-address-${i}`;
		rows.push(
			<div
				key={i}
				className={style.dataRow}
				style={{ top: `${row++ * props.dimensions.rowPxHeight}px` }}
				role={hasCells ? "row" : undefined}
				aria-rowindex={hasCells ? getGridRowIndex(i, props.columnWidth) : undefined}
				// Name rows by their address, rather than by all of their cells.
				aria-labelledby={hasCells ? addressId : undefined}
				aria-hidden={hasCells ? undefined : true}
			>
				<DataCellGroup className={style.addressGutter} aria-hidden="true">
					<RowAddress
						id={addressId}
						offset={i}
						columnWidth={props.columnWidth}
						fileSize={props.fileSize}
					/>
				</DataCellGroup>
				{fn(i, i === lastRowIndex)}
			</div>,
		);
	}

	return rows;
};

const LoadingDataRows: React.FC<IDataPageProps> = props => (
	<>
		{generateRows(
			props,
			() => (
				<LoadingDataRow
					width={props.columnWidth}
					bytesPerGroup={props.bytesPerGroup}
					showDecodedText={props.showDecodedText}
				/>
			),
			true,
		)}
	</>
);

const noBytes = new Uint8Array(0);

/**
 * Decodes the page's bytes for the decoded text. Characters can cross into the
 * next or previous pages, so this also reads the end of the previous page and
 * the start of the next one, if the encoding needs them. The page is shown
 * while they load, and decoded again once they do.
 */
const useDecodedText = (
	props: IDataPageProps,
	data: Uint8Array | undefined,
): IDecodedCells | undefined => {
	const encoding = useAtomValue(select.decodedTextEncoding);
	const renderControlCharacters = useAtomValue(select.renderControlCharacters);
	const pageSize = useAtomValue(select.dataPageSize);
	const { lookbehind, lookahead } = getDecodingContext(encoding);
	const hasPrevious = props.showDecodedText && lookbehind > 0 && props.pageNo > 0;
	const hasNext = props.showDecodedText && lookahead > 0 && data?.length === pageSize;
	// Reading the page itself when its neighbors aren't needed avoids reading more pages.
	const previous = useLastAsyncAtomValue(
		select.editedDataPages(hasPrevious ? props.pageNo - 1 : props.pageNo),
	);
	const next = useLastAsyncAtomValue(
		select.editedDataPages(hasNext ? props.pageNo + 1 : props.pageNo),
	);

	return useMemo(() => {
		if (!data || !props.showDecodedText) {
			return undefined;
		}

		const before = (hasPrevious && previous?.subarray(-lookbehind)) || noBytes;
		const after = (hasNext && next?.subarray(0, lookahead)) || noBytes;
		const bytes = new Uint8Array(before.length + data.length + after.length);
		bytes.set(before);
		bytes.set(data, before.length);
		bytes.set(after, before.length + data.length);
		return decodeCells(
			encoding,
			renderControlCharacters,
			bytes,
			before.length,
			before.length + data.length,
			props.pageStart - before.length,
		);
	}, [data, previous, next, hasPrevious, hasNext, encoding, renderControlCharacters]);
};

const DataPageContents: React.FC<IDataPageProps> = props => {
	const decorators = useAtomValue(select.decoratorsPage(props.pageNo));
	const data = useLastAsyncAtomValue(select.editedDataPages(props.pageNo));
	const decoded = useDecodedText(props, data);
	if (data === undefined) {
		return <LoadingDataRows {...props} />;
	}

	return (
		<>
			{generateRows(props, (offset, isRowWithInsertDataCell) => (
				<DataRowContents
					offset={offset}
					rawBytes={data.subarray(
						offset - props.pageStart,
						offset - props.pageStart + props.columnWidth,
					)}
					width={props.columnWidth}
					bytesPerGroup={props.bytesPerGroup}
					decoded={decoded}
					decodedStart={offset - props.pageStart}
					isRowWithInsertDataCell={isRowWithInsertDataCell}
					decorators={decorators}
				/>
			))}
		</>
	);
};

const DataCell: React.FC<
	React.PropsWithChildren<{
		offset: number;
		value: number;
		isChar: boolean;
		isAppend: boolean;
		className?: string;
		/** Accessible name of the cell. */
		label: string;
		/** 1-based column of the cell in the grid. */
		columnIndex: number;
	}>
> = ({ offset, value, className, children, isChar, isAppend, label, columnIndex }) => {
	const elRef = useRef<HTMLSpanElement | null>(null);
	const focusedElement = new FocusedElement(isChar, offset);
	const ctx = useDisplayContext();
	const setReadonlyWarning = useSetAtom(select.showReadonlyWarningForEl);
	const editMode = useAtomValue(select.editMode);

	const onMouseEnter = useCallback(() => {
		ctx.hoveredByte = focusedElement;
		if (ctx.rowSelection) {
			// Keep selecting whole rows if a drag that started in the gutter moves over the data.
			const range = getRowSelectionRange(ctx.rowSelection, offset);
			if (range) {
				ctx.replaceLastSelectionRange(range);
			}
		} else if (!isAppend && ctx.isSelecting !== undefined) {
			ctx.replaceLastSelectionRange(Range.inclusive(ctx.isSelecting, offset));
		}
	}, [offset, focusedElement]);

	const onMouseLeave = useCallback(
		(e: React.MouseEvent) => {
			ctx.hoveredByte = undefined;
			if (!isAppend && e.buttons & 1 && ctx.isSelecting === undefined && !ctx.rowSelection) {
				ctx.isSelecting = offset;
				if (e.ctrlKey || e.metaKey) {
					ctx.addSelectionRange(Range.single(offset));
				} else {
					ctx.setSelectionRanges([Range.single(offset)]);
				}
			}
		},
		[offset, isAppend],
	);

	const onMouseDown = useCallback(
		(e: React.MouseEvent) => {
			if (e.buttons === 2) {
				// Sets a new range and focused when the user opens
				// the context menu outside the selected range, just
				// like the text editor.
				if (!ctx.isSelected(focusedElement.byte)) {
					ctx.focusedElement = focusedElement;
					ctx.isSelecting = undefined;
					ctx.setSelectionRanges([Range.single(offset)]);
				}
				return;
			}
			if (!(e.buttons & 1)) {
				return;
			}

			const prevFocused = ctx.focusedElement;
			ctx.focusedElement = focusedElement;

			if (ctx.isSelecting !== undefined) {
				ctx.isSelecting = undefined;
			} else if (e.shiftKey && prevFocused) {
				// on a shift key, the user is expanding the selection (or deselection)
				// of an existing offset. We *don't* include that offset since we don't want
				// to swap the offset.
				if (e.ctrlKey || e.metaKey) {
					ctx.addSelectionRange(Range.inclusive(prevFocused.byte, offset));
				} else {
					ctx.setSelectionRanges([Range.inclusive(prevFocused.byte, offset)]);
				}
			} else if (e.ctrlKey || e.metaKey) {
				ctx.addSelectionRange(Range.single(offset));
			} else {
				ctx.setSelectionRanges([Range.single(offset)]);
			}
		},
		[focusedElement.key, offset],
	);

	const cellFocus = useCellFocus(focusedElement);
	const isFocused = (cellFocus & CellFocus.Focused) !== 0;
	useEffect(() => {
		if (isFocused) {
			// Focus may have moved to another byte before this effect ran. Focusing
			// this cell then would make it the focused byte again through onFocus.
			if (document.hasFocus() && ctx.focusedElement?.key === focusedElement.key) {
				// The display scrolls to the byte itself, so the browser shouldn't.
				elRef.current?.focus({ preventScroll: true });
			}
		} else {
			setFirstOctetOfEdit(undefined);
		}
	}, [isFocused]);

	// Filling in a byte cell requires two octets to be entered. This stores
	// the first octet, and is reset if the user stops editing.
	const [firstOctetOfEdit, setFirstOctetOfEdit] = useState<number>();
	const announceFirstDigit = (digit: number) =>
		announce(formatString(strings.announceFirstDigit, digit.toString(16).toUpperCase()));

	/** Enters the bytes of a character typed into the decoded text, in its encoding. */
	const typeCharacter = (e: React.KeyboardEvent) => {
		const typed = encodeCharacter(select.store.get(select.decodedTextEncoding), e.key);
		if (typed === undefined) {
			return;
		}

		e.stopPropagation();
		if (ctx.isReadonly) {
			setReadonlyWarning(elRef.current);
			return;
		}

		if (isAppend) {
			ctx.edit({ op: HexDocumentEditOp.Insert, value: typed, offset });
			announce(getTypedEditAnnouncement(strings, { op: HexDocumentEditOp.Insert, value: typed }));
			ctx.focusedElement = ctx.focusedElement?.shift(typed.length);
		} else if (editMode === HexDocumentEditOp.Insert) {
			ctx.focusedElement = ctx.focusedElement?.shift(typed.length);
			ctx.edit({ op: HexDocumentEditOp.Insert, value: typed, offset });
			announce(getTypedEditAnnouncement(strings, { op: HexDocumentEditOp.Insert, value: typed }));
		} else if (editMode === HexDocumentEditOp.Replace) {
			ctx.focusedElement = ctx.focusedElement?.shift(typed.length);
			if (typed.length === 1) {
				ctx.edit({
					op: HexDocumentEditOp.Replace,
					previous: Uint8Array.of(value),
					value: typed,
					offset,
				});
				announce(
					getTypedEditAnnouncement(strings, {
						op: HexDocumentEditOp.Replace,
						previous: value,
						value: typed,
					}),
				);
			} else {
				// Characters of several bytes replace as many bytes.
				select.readDisplayedBytes(offset, typed.length).then(previous => {
					ctx.edit({ op: HexDocumentEditOp.Replace, previous, value: typed, offset });
					announce(
						getTypedEditAnnouncement(strings, {
							op: HexDocumentEditOp.Replace,
							previous,
							value: typed,
						}),
					);
				});
			}
		}
	};

	const onKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) {
				return;
			}

			if (e.key === "Delete") {
				if (ctx.isReadonly) {
					setReadonlyWarning(elRef.current);
					return;
				}

				// this is a bit of a hack, but this is kind of tricky: we got a delete
				// for a range, and the edit must be undoable, but we aren't ensured to
				// have the data paged in for the range. So make a separate request
				// that will result in the extension host sending the edit to us.
				const deletes = ctx.getSelectionRanges().map(r => ({ start: r.start, end: r.end }));
				select.messageHandler
					.sendRequest<DeleteAcceptedMessage>({ type: MessageType.RequestDeletes, deletes })
					.then(() => {
						ctx.setSelectionRanges([]);
						const count = deletes.reduce((n, d) => n + d.end - d.start, 0);
						if (count) {
							announce(formatString(strings.announceDeleted, formatByteCount(strings, count)));
						}
					});
			}

			if (isChar) {
				return typeCharacter(e);
			}

			let newValue = parseHexDigit(e.key);
			if (newValue === undefined) {
				return;
			}

			e.stopPropagation();

			if (ctx.isReadonly) {
				setReadonlyWarning(elRef.current);
				return;
			}
			// Inserting at eof
			if (isAppend) {
				if (firstOctetOfEdit !== undefined) {
					newValue = firstOctetOfEdit | newValue;
				} else {
					announceFirstDigit(newValue);
					return setFirstOctetOfEdit(newValue << 4);
				}
				ctx.edit({
					op: HexDocumentEditOp.Insert,
					value: new Uint8Array([newValue]),
					offset: offset,
				});
				announce(
					getTypedEditAnnouncement(strings, { op: HexDocumentEditOp.Insert, value: newValue }),
				);
				ctx.focusedElement = ctx.focusedElement?.shift(1);
				return setFirstOctetOfEdit(undefined);

				// Inserting in the middle or at the beginning
			} else if (editMode === HexDocumentEditOp.Insert) {
				// Finishes byte insertion
				if (firstOctetOfEdit !== undefined) {
					ctx.edit({
						op: HexDocumentEditOp.Replace,
						previous: new Uint8Array([firstOctetOfEdit]),
						value: new Uint8Array([firstOctetOfEdit | newValue]),
						offset: offset,
					});
					announce(
						getTypedEditAnnouncement(strings, {
							op: HexDocumentEditOp.Insert,
							value: firstOctetOfEdit | newValue,
						}),
					);
					ctx.focusedElement = ctx.focusedElement?.shift(1);
					return setFirstOctetOfEdit(undefined);
					// Starts byte insertion
				} else {
					announceFirstDigit(newValue);
					setFirstOctetOfEdit(newValue << 4);
				}

				ctx.edit({
					op: HexDocumentEditOp.Insert,
					value: new Uint8Array([newValue]),
					offset: offset,
				});

				// Replaces bytes
			} else if (editMode === HexDocumentEditOp.Replace) {
				if (firstOctetOfEdit !== undefined) {
					newValue = (firstOctetOfEdit << 4) | newValue;
				} else {
					announceFirstDigit(newValue);
					return setFirstOctetOfEdit(newValue);
				}

				ctx.focusedElement = ctx.focusedElement?.shift(1);
				setFirstOctetOfEdit(undefined);
				ctx.edit({
					op: HexDocumentEditOp.Replace,
					previous: new Uint8Array([value]),
					value: new Uint8Array([newValue]),
					offset: offset,
				});
				announce(
					getTypedEditAnnouncement(strings, {
						op: HexDocumentEditOp.Replace,
						previous: value,
						value: newValue,
					}),
				);
			}
		},
		// Replacing a byte reads its value.
		[offset, isChar, firstOctetOfEdit, isAppend, editMode, value],
	);

	const onFocus = useCallback(() => {
		ctx.focusedElement = focusedElement;
	}, [focusedElement]);

	const onBlur = useCallback(() => {
		queueMicrotask(() => {
			// Keep the focused byte if the whole webview lost focus, for example when
			// switching to another app, so keyboard navigation resumes from it (#575)
			if (!document.hasFocus()) {
				return;
			}
			if (ctx.focusedElement?.key === focusedElement.key) {
				ctx.focusedElement = undefined;
			}
		});
	}, [focusedElement]);

	const isHovered = useIsHovered(focusedElement);
	const isSelected = useIsSelected(offset);

	const editStyle =
		editMode === HexDocumentEditOp.Replace
			? style.dataCellReplace
			: firstOctetOfEdit === undefined // Assumes HexDocumentEditOp.Insert
				? style.dataCellInsertBefore
				: style.dataCellInsertMiddle;
	return (
		<span
			ref={elRef}
			role="gridcell"
			aria-label={label}
			aria-colindex={columnIndex}
			aria-selected={isSelected || undefined}
			tabIndex={cellFocus & CellFocus.TabStop ? 0 : -1}
			onFocus={onFocus}
			onBlur={onBlur}
			className={clsx(
				isChar && style.dataCellChar,
				dataCellCls,
				className,
				isAppend && style.dataCellAppend,
				isFocused && editStyle,
				isHovered && style.dataCellHovered,
				isSelected && style.dataCellSelected,
				isHovered && isSelected && style.dataCellSelectedHovered,
				useIsUnsaved(offset) && style.dataCellUnsaved,
			)}
			onMouseEnter={onMouseEnter}
			onMouseDown={onMouseDown}
			onMouseLeave={onMouseLeave}
			onKeyDown={onKeyDown}
			data-key={focusedElement.key}
		>
			{firstOctetOfEdit !== undefined ? firstOctetOfEdit.toString(16).toUpperCase() : children}
		</span>
	);
};

/** Classes of spans that show a character across the cells of its bytes, by the number of cells. */
const decodedSpanClasses = [
	undefined,
	style.decodedSpan1,
	style.decodedSpan2,
	style.decodedSpan3,
	style.decodedSpan4,
];

/** Shows text across several cells of the decoded text, starting at the cell it's in. */
const DecodedSpan: React.FC<{ cells: number; text: string }> = ({ cells, text }) => (
	<span className={clsx(style.decodedSpan, decodedSpanClasses[Math.min(cells, 4)])}>{text}</span>
);

/** Gets the classes that highlight a byte with the {@link FindMatchFlags}. */
const getFindMatchClass = (flags: number): string | undefined => {
	if (flags & FindMatchFlags.Current) {
		return clsx(
			style.dataCellCurrentFindMatch,
			!!(flags & FindMatchFlags.CurrentStart) && style.dataCellFindMatchStart,
			!!(flags & FindMatchFlags.CurrentEnd) && style.dataCellFindMatchEnd,
		);
	}

	if (flags & FindMatchFlags.Match) {
		return clsx(
			style.dataCellFindMatch,
			!!(flags & FindMatchFlags.MatchStart) && style.dataCellFindMatchStart,
			!!(flags & FindMatchFlags.MatchEnd) && style.dataCellFindMatchEnd,
		);
	}

	return undefined;
};

const DataRowContents: React.FC<{
	offset: number;
	width: number;
	bytesPerGroup: number;
	rawBytes: Uint8Array;
	/** Decoded text of the page, if it's shown. */
	decoded: IDecodedCells | undefined;
	/** Index of the row's first byte in the decoded text. */
	decodedStart: number;
	isRowWithInsertDataCell: boolean;
	decorators: HexDecorator[];
}> = ({
	offset,
	width,
	bytesPerGroup,
	rawBytes,
	decoded,
	decodedStart,
	isRowWithInsertDataCell,
	decorators,
}) => {
	let memoValue = "";
	const ctx = useDisplayContext();
	const map = useAtomValue(select.displayOffsets);
	const cellStyles = getByteCellStyles(useAtomValue(select.byteColors));
	const showDecodedText = decoded !== undefined;
	for (let i = 0; i < rawBytes.length; i++) {
		memoValue += "," + rawBytes[i];
		if (decoded) {
			const cell = decodedStart + i;
			memoValue += decoded.text[cell] + decoded.kinds[cell] + decoded.lengths[cell];
		}
	}

	const highlights = useAtomValue(select.searchHighlights);
	const findMatches = getRowFindMatches(highlights.results, highlights.current, offset, width);
	const findMatchesKey = findMatches ? findMatches.join(",") : "";

	const { bytes, chars } = useMemo(() => {
		const bytes: React.ReactElement[] = [];
		const chars: React.ReactElement[] = [];
		let leadingContinuations = 0;
		while (
			decoded &&
			leadingContinuations < rawBytes.length &&
			decoded.kinds[decodedStart + leadingContinuations] === DecodedKind.Continuation
		) {
			leadingContinuations++;
		}
		const searcher = binarySearch<HexDecorator>(d => d.range.end);
		let j = searcher(offset, decorators);
		for (let i = 0; i < width; i++) {
			const boffset = offset + i;
			const value = rawBytes[i];
			const groupCls = getByteGroupCls(i, bytesPerGroup);
			let decorator: HexDecorator | undefined = undefined;
			// Searches for the decorator, if any. Leverages the fact that
			// the decorators are sorted by range.
			while (j < decorators.length && decorators[j].range.start <= boffset) {
				if (boffset >= decorators[j].range.start && boffset < decorators[j].range.end) {
					decorator = decorators[j];
					break;
				}
				j++;
			}

			if (value === undefined) {
				if (isRowWithInsertDataCell && !ctx.isReadonly) {
					const label = getCellLabel(strings, {
						value: undefined,
						fileOffset: map.toFile(boffset),
						isChar: false,
					});
					bytes.push(
						<DataCell
							key={i}
							className={groupCls}
							offset={boffset}
							isChar={false}
							isAppend={true}
							value={value}
							label={label}
							columnIndex={getGridColumnIndex(boffset, width, false)}
						>
							+
						</DataCell>,
					);
					if (showDecodedText) {
						chars.push(
							<DataCell
								key={i}
								offset={boffset}
								isChar={true}
								isAppend={true}
								value={value}
								label={label}
								columnIndex={getGridColumnIndex(boffset, width, true)}
							>
								+
							</DataCell>,
						);
					}
					isRowWithInsertDataCell = false;
				} else {
					bytes.push(<EmptyDataCell key={i} className={groupCls} />);
					if (showDecodedText) {
						chars.push(<EmptyDataCell key={i} />);
					}
				}
				continue;
			}

			// Padding in the diff view isn't part of a match, even one around it.
			const findMatchClass =
				findMatches && decorator?.type !== HexDecoratorType.Empty
					? getFindMatchClass(findMatches[i])
					: undefined;
			const fileOffset = map.toFileByte(boffset);

			bytes.push(
				<DataCell
					key={i}
					className={clsx(
						groupCls,
						cellStyles.byteClasses[value],
						decorator !== undefined && HexDecoratorStyles[decorator.type],
						findMatchClass,
					)}
					offset={boffset}
					isChar={false}
					isAppend={false}
					value={value}
					label={getCellLabel(strings, {
						value,
						fileOffset,
						isChar: false,
						decorator: decorator?.type,
					})}
					columnIndex={getGridColumnIndex(boffset, width, false)}
				>
					{value.toString(16).padStart(2, "0").toUpperCase()}
				</DataCell>,
			);

			if (decoded) {
				const cell = decodedStart + i;
				const kind = decoded.kinds[cell];
				const length = decoded.lengths[cell];
				let span: React.ReactNode;
				if (length > 1) {
					// Characters of several bytes are shown across their cells in the row.
					span = <DecodedSpan cells={Math.min(length, width - i)} text={decoded.text[cell]} />;
				} else if (i === 0 && leadingContinuations > 0) {
					// The rest of a character that started on an earlier row.
					span = <DecodedSpan cells={leadingContinuations} text="" />;
				}

				chars.push(
					<DataCell
						key={i}
						offset={boffset}
						isChar={true}
						isAppend={false}
						className={clsx(
							kind === DecodedKind.Symbol
								? cellStyles.symbolClasses[value]
								: cellStyles.characterClasses[value],
							span !== undefined && style.decodedSpanStart,
							decorator !== undefined && HexDecoratorStyles[decorator.type],
							findMatchClass,
						)}
						value={value}
						label={getCellLabel(strings, {
							value,
							fileOffset,
							isChar: true,
							// Spaces are named, rather than read as nothing.
							character:
								kind === DecodedKind.Character && decoded.text[cell].trim()
									? decoded.text[cell]
									: undefined,
							decorator: decorator?.type,
						})}
						columnIndex={getGridColumnIndex(boffset, width, true)}
					>
						{span ?? decoded.text[cell]}
					</DataCell>,
				);
			}
		}

		return { bytes, chars };
	}, [
		memoValue,
		offset,
		width,
		bytesPerGroup,
		decorators,
		showDecodedText,
		isRowWithInsertDataCell,
		map,
		cellStyles,
		findMatchesKey,
	]);

	return (
		<>
			<DataCellGroup>{bytes}</DataCellGroup>
			<DataCellGroup>{chars}</DataCellGroup>
		</>
	);
};
