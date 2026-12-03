import { EventEmitter, IDisposable } from "cockatiel";
import { createContext, SetStateAction, useContext, useEffect, useState } from "react";
import { HexDocumentEdit } from "../../shared/hexDocumentModel";
import { MessageType } from "../../shared/protocol";
import { Range, RangeDirection, getRangeSelectionsFromStack } from "../../shared/util/range";
import _style from "./dataDisplayContext.css";
import { getInspectedSelection } from "./inspectedSelection";
import { IRowSelection } from "./rowSelection";
import {
	displayOffsets,
	getWebviewState,
	messageHandler,
	offset,
	registerHandler,
	setWebviewState,
	store,
} from "./state";
import { throwOnUndefinedAccessInDev } from "./util";

const style = throwOnUndefinedAccessInDev(_style);

export class FocusedElement {
	public readonly key = (BigInt(this.byte) << 1n) | (this.char ? 1n : 0n);

	constructor(
		/** If true, the character rather than data is focused */
		public readonly char: boolean,
		/** Focused byte index */
		public readonly byte: number,
	) {}

	/** Gets the other element at this byte (the character or non-character) */
	public other(): FocusedElement {
		return new FocusedElement(!this.char, this.byte);
	}

	/**
	 * Returns the element "delta" bytes away from this one.
	 */
	public shift(delta: number): FocusedElement {
		return new FocusedElement(this.char, this.byte + delta);
	}
}

const selectionStateKey = "DisplayContextSelection";

/** Focus state of a data cell, as flags. */
export const enum CellFocus {
	None = 0,
	/** The cell has focus, and shows the cursor. */
	Focused = 1 << 0,
	/**
	 * The cell is in the tab order. Only the hex and decoded text cells of the
	 * last focused byte are, so that Tab moves into the grid, between its two
	 * columns, and out of it, rather than through every byte.
	 */
	TabStop = 1 << 1,
}

type SelectionState = { start: number; end: number; dir: RangeDirection }[];

/**
 * Data management context component. Initially we used Recoil for this, but
 * this ended up introducing performance issues with very many components.
 */
export class DisplayContext {
	private _selection: Range[] = getWebviewState<SelectionState>(selectionStateKey, []).map(
		r => new Range(r.start, r.end, r.dir),
	);
	private _hoveredByte?: FocusedElement;
	private _focusedByte?: FocusedElement;
	private _tabStop = new FocusedElement(false, store.get(offset));
	private _isTabStopRendered = false;
	private isWindowBlurred = false;
	private _unsavedRanges: readonly Range[] = [];
	private readonly unsavedRangesEmitter = new EventEmitter<readonly Range[]>();
	private readonly selectionChangeEmitter = new EventEmitter<{
		range: Range;
		isSingleSwap: boolean;
	}>();
	private readonly hoverChangeEmitter = new EventEmitter<FocusedElement | undefined>();
	private readonly hoverChangeHandlers = new Map<bigint, (isSelected: boolean) => void>();
	private readonly focusChangeEmitter = new EventEmitter<FocusedElement | undefined>();
	private readonly cellFocusHandlers = new Map<bigint, () => void>();
	private readonly focusChangeGenericHandler = new EventEmitter<number | undefined>();
	private readonly tabStopRenderedEmitter = new EventEmitter<boolean>();
	private readonly revealColumnEmitter = new EventEmitter<number>();
	private _inspectedSelection?: Range;
	private readonly inspectedSelectionEmitter = new EventEmitter<Range | undefined>();

	/**
	 * If the user is currently selecting data, the 'anchor' byte they started from.
	 */
	public isSelecting?: number;

	/**
	 * If the user is currently selecting whole rows by dragging in the offset gutter.
	 */
	public rowSelection?: IRowSelection;

	/**
	 * Handler for when any focus changes.
	 */
	public readonly onDidFocus = this.focusChangeEmitter.addListener;

	/**
	 * Handler for when any hover changes.
	 */
	public readonly onDidHover = this.hoverChangeEmitter.addListener;

	/**
	 * Emitter that fires when a selection for a single byte changes.
	 */
	public onDidChangeSelection(
		forByte: number,
		listener: (isSingleSwap: boolean) => void,
	): IDisposable {
		return this.selectionChangeEmitter.addListener(evt => {
			if (evt.range.includes(forByte)) {
				listener(evt.isSingleSwap);
			}
		});
	}

	/**
	 * Emitter that fires when the unsaved state for a single byte changes.
	 */
	public onDidChangeUnsavedState(
		forByte: number,
		listener: (isEdited: boolean) => void,
	): IDisposable {
		let wasEdited = this._unsavedRanges.some(e => e.includes(forByte));

		return this.unsavedRangesEmitter.addListener(ranges => {
			const isEdited = ranges.some(r => r.includes(forByte));
			if (isEdited !== wasEdited) {
				wasEdited = isEdited;
				listener(isEdited);
			}
		});
	}

	/**
	 * Emitter that fires when the {@link CellFocus} of the given cell may have
	 * changed. Cells register while they're rendered.
	 */
	public onDidChangeCellFocus(element: FocusedElement, listener: () => void): IDisposable {
		if (this.cellFocusHandlers.has(element.key)) {
			throw new Error(`Duplicate focus change handler for byte ${element.byte}`);
		}

		this.cellFocusHandlers.set(element.key, listener);
		this.updateIsTabStopRendered();
		return {
			dispose: () => {
				this.cellFocusHandlers.delete(element.key);
				this.updateIsTabStopRendered();
			},
		};
	}

	/** Gets the focus state of the cell. */
	public getCellFocus(element: FocusedElement): CellFocus {
		let state = CellFocus.None;
		if (this._focusedByte?.key === element.key && !this.isWindowBlurred) {
			state |= CellFocus.Focused;
		}
		if (this._tabStop.byte === element.byte) {
			state |= CellFocus.TabStop;
		}
		return state;
	}

	/**
	 * Byte whose cells are in the tab order: the last focused byte, or the
	 * first byte displayed when the editor opened.
	 */
	public get tabStop(): FocusedElement {
		return this._tabStop;
	}

	/**
	 * Whether a cell of the {@link tabStop} is rendered. When it isn't, the
	 * grid itself has to be in the tab order, or Tab would skip over it.
	 */
	public get isTabStopRendered(): boolean {
		return this._isTabStopRendered;
	}

	/** Emitter that fires when {@link isTabStopRendered} changes. */
	public readonly onDidChangeIsTabStopRendered = this.tabStopRenderedEmitter.addListener;

	private updateIsTabStopRendered() {
		const isRendered =
			this.cellFocusHandlers.has(this._tabStop.key) ||
			this.cellFocusHandlers.has(this._tabStop.other().key);
		if (isRendered !== this._isTabStopRendered) {
			this._isTabStopRendered = isRendered;
			this.tabStopRenderedEmitter.emit(isRendered);
		}
	}

	private notifyCellFocus(element: FocusedElement | undefined) {
		if (element) {
			this.cellFocusHandlers.get(element.key)?.();
			this.cellFocusHandlers.get(element.other().key)?.();
		}
	}

	/**
	 * Focuses the cell, scrolling to it if needed. Unlike setting
	 * {@link focusedElement}, this also moves DOM focus back to the cell if it's
	 * already the focused element, such as when focus is in a popup.
	 */
	public focusCell(element: FocusedElement): void {
		if (this._focusedByte?.key === element.key) {
			(getDataCellElement(element) as HTMLElement | null)?.focus({ preventScroll: true });
		} else {
			this.focusedElement = element;
		}
	}

	/**
	 * Emitter that fires with the new focused byte.
	 */
	public readonly onDidChangeAnyFocus = this.focusChangeGenericHandler.addListener;

	/**
	 * Emitter that fires with the new {@link inspectedSelection}.
	 */
	public readonly onDidChangeInspectedSelection = this.inspectedSelectionEmitter.addListener;

	/**
	 * The selection that the data inspector decodes, if the selection is a
	 * single run of several bytes. Otherwise, it decodes from the focused byte.
	 */
	public get inspectedSelection(): Range | undefined {
		return this._inspectedSelection;
	}

	/**
	 * Emitter that fires with a byte whose column should be scrolled into view.
	 */
	public readonly onDidRequestRevealColumn = this.revealColumnEmitter.addListener;

	/**
	 * Scrolls horizontally to show the column of the byte. Showing its row is
	 * up to the caller.
	 */
	public revealColumn(byte: number): void {
		this.revealColumnEmitter.emit(byte);
	}

	/**
	 * Emitter that fires when the given byte is hovered or unhovered.
	 */
	public onDidChangeHovered(
		element: FocusedElement,
		listener: (isHovered: boolean) => void,
	): IDisposable {
		if (this.hoverChangeHandlers.has(element.key)) {
			throw new Error(`Duplicate hover change handler for byte ${element.byte}`);
		}

		this.hoverChangeHandlers.set(element.key, listener);
		return { dispose: () => this.hoverChangeHandlers.delete(element.key) };
	}

	/**
	 * Gets the currently focused byte, if any.
	 */
	public get focusedElement(): FocusedElement | undefined {
		return this._focusedByte;
	}

	/**
	 * Updates the currently focused byte.
	 */
	public set focusedElement(element: FocusedElement | undefined) {
		if (this._focusedByte?.key === element?.key) {
			return;
		}

		const previous = this._focusedByte;
		const previousTabStop = this._tabStop;
		this._focusedByte = element;
		if (element !== undefined) {
			this._tabStop = element;
		}
		this.notifyCellFocus(previous);
		this.notifyCellFocus(previousTabStop);
		this.notifyCellFocus(element);
		this.updateIsTabStopRendered();
		this.focusChangeEmitter.emit(element);

		if (this._focusedByte !== undefined) {
			this.focusChangeGenericHandler.emit(element?.byte);
			if (!this._inspectedSelection) {
				this.publishInspected();
			}
		}
	}

	/**
	 * Gets unsaved ranges in the file.
	 */
	public get unsavedRanges(): readonly Range[] {
		return this._unsavedRanges;
	}

	/**
	 * Sets unsaved ranges.
	 */
	public set unsavedRanges(ranges: readonly Range[]) {
		this._unsavedRanges = ranges;
		this.unsavedRangesEmitter.emit(ranges);
	}

	/**
	 * Gets the currently hovered byte, if any.
	 */
	public get hoveredByte(): FocusedElement | undefined {
		return this._hoveredByte;
	}

	/**
	 * Updates the currently hovered byte.
	 */
	public set hoveredByte(byte: FocusedElement | undefined) {
		if (this._hoveredByte === byte) {
			return;
		}

		if (this._hoveredByte !== undefined) {
			this.hoverChangeHandlers.get(this._hoveredByte.key)?.(false);
			this.hoverChangeHandlers.get(this._hoveredByte.other().key)?.(false);
		}

		this._hoveredByte = byte;
		this.hoverChangeEmitter.emit(byte);

		if (this._hoveredByte !== undefined) {
			this.hoverChangeHandlers.get(this._hoveredByte.key)?.(true);
			this.hoverChangeHandlers.get(this._hoveredByte.other().key)?.(true);
		}
	}

	/**
	 * Bytes the user has selected, as a list of ranges. Each range "switches"
	 * the state of included bytes. For instance, if X is included `[r1]`, it's
	 * selected. If X is included in both `[r1, r2]`, it's not selected.
	 */
	public get selection(): readonly Range[] {
		return this._selection;
	}

	constructor(
		private readonly setEdits: (update: SetStateAction<readonly HexDocumentEdit[]>) => void,
		public readonly isReadonly: boolean,
	) {
		registerHandler(MessageType.SetFocusedByte, msg => {
			if (!document.hasFocus()) {
				window.focus();
			}

			this.focusedElement = new FocusedElement(false, msg.offset);
			this.setSelectionRanges([Range.single(msg.offset)]);
		});

		registerHandler(MessageType.SetFocusedByteRange, msg => {
			if (!document.hasFocus()) {
				window.focus();
			}

			this.focusedElement = new FocusedElement(false, msg.startingOffset);
			this.setSelectionRanges([Range.inclusive(msg.startingOffset, msg.endingOffset)]);
		});

		registerHandler(MessageType.GoToOffset, msg => this.revealColumn(msg.offset));

		registerHandler(MessageType.TriggerCopyAs, msg => {
			messageHandler.sendEvent({
				type: MessageType.DoCopy,
				selections: this.selection.map(r => [r.start, r.end]),
				format: msg.format,
			});
		});

		this._inspectedSelection = getInspectedSelection(
			this.getSelectionRanges(),
			store.get(displayOffsets),
		);
		this.selectionChangeEmitter.addListener(() => this.publishSelections());
		this.hoverChangeEmitter.addListener(() => {
			// publishes the new hovered byte
			messageHandler.sendEvent({
				type: MessageType.SetHoveredByte,
				hovered: this._hoveredByte?.byte,
			});
		});

		// The focused byte is kept while the webview doesn't have focus (#575),
		// but show it as unfocused, and focus it again once the webview does.
		const setIsWindowBlurred = (isBlurred: boolean) => {
			this.isWindowBlurred = isBlurred;
			this.notifyCellFocus(this._focusedByte);
		};
		window.addEventListener("blur", () => setIsWindowBlurred(true));
		window.addEventListener("focus", () => setIsWindowBlurred(false));
	}

	/**
	 * Appends a new edit to the document.
	 */
	public edit(edits: HexDocumentEdit | readonly HexDocumentEdit[]): void {
		this.setEdits(prev => prev.concat(edits));
	}

	/**
	 * Gets whether the given byte is selected.
	 */
	public isSelected(byte: number): boolean {
		let selected = false;
		for (const range of this._selection) {
			if (range.includes(byte)) {
				selected = !selected;
			}
		}

		return selected;
	}

	/** Tells the extension host which bytes the sidebar data inspector decodes. */
	private publishInspected() {
		const selection = this._inspectedSelection;
		if (selection) {
			messageHandler.sendEvent({
				type: MessageType.SetInspectByte,
				offset: selection.start,
				end: selection.end,
			});
		} else if (this._focusedByte) {
			messageHandler.sendEvent({
				type: MessageType.SetInspectByte,
				offset: this._focusedByte.byte,
			});
		}
	}

	/** Gets the number of selected bytes of the file, not counting padding in the diff view. */
	public getSelectedByteCount(): number {
		const map = store.get(displayOffsets);
		let selected = 0;
		for (const range of this.getSelectionRanges()) {
			selected += map.toFile(range.end) - map.toFile(range.start);
		}
		return selected;
	}

	private publishSelections() {
		const selected = this.getSelectedByteCount();

		const inspected = getInspectedSelection(this.getSelectionRanges(), store.get(displayOffsets));
		const prev = this._inspectedSelection;
		if (inspected?.start !== prev?.start || inspected?.end !== prev?.end) {
			this._inspectedSelection = inspected;
			this.inspectedSelectionEmitter.emit(inspected);
			this.publishInspected();
		}

		setWebviewState(
			selectionStateKey,
			this._selection.map(r => ({
				start: r.start,
				end: r.end,
				dir: r.direction,
			})) satisfies SelectionState,
		);

		messageHandler.sendEvent({
			type: MessageType.SetSelectedCount,
			selected: selected,
			focused: this._focusedByte?.byte,
		});
	}

	/**
	 * Gets selected ranges.
	 */
	public getSelectionRanges(): Range[] {
		return getRangeSelectionsFromStack(this._selection);
	}

	/**
	 * Replaces the selection with the given ranges.
	 */
	public setSelectionRanges(ranges: Range[]): void {
		if (this._selection.length < 2 && ranges.length === 1) {
			this.replaceLastSelectionRange(ranges[0]);
			return;
		}

		let min = Infinity;
		let max = -Infinity;
		for (const rangeList of [ranges, this._selection]) {
			for (const range of rangeList) {
				min = Math.min(min, range.start);
				max = Math.max(max, range.end);
			}
		}

		this._selection = ranges;
		this.selectionChangeEmitter.emit({ range: new Range(min, max + 1), isSingleSwap: false });
	}

	/**
	 * Updates the last range in the selection to match the given new range.
	 */
	public replaceLastSelectionRange(range: Range): void {
		if (!this.selection.length) {
			this._selection.push(range);
			this.selectionChangeEmitter.emit({ range, isSingleSwap: true });
			return;
		}

		const changed = range.difference(this._selection[0]);
		this._selection[0] = range;
		for (const range of changed) {
			this.selectionChangeEmitter.emit({ range, isSingleSwap: true });
		}
	}

	/**
	 * Updates the selected range.
	 */
	public addSelectionRange(range: Range): void {
		this._selection.unshift(range);
		this.selectionChangeEmitter.emit({ range, isSingleSwap: true });
	}
}

export const DataDisplayContext = createContext<DisplayContext | undefined>(undefined);

export const useDisplayContext = (): DisplayContext => {
	const ctx = useContext(DataDisplayContext);
	if (!ctx) {
		throw new Error("Component must be wrapped in <DataDisplayContext />");
	}

	return ctx;
};

/** Hook that returns whether the given byte is selected */
export const useIsSelected = (byte: number): boolean => {
	const ctx = useDisplayContext();
	const [selected, setSelected] = useState(ctx.isSelected(byte));

	useEffect(() => {
		setSelected(ctx.isSelected(byte));

		const disposable = ctx.onDidChangeSelection(byte, isSingleSwap => {
			if (isSingleSwap) {
				setSelected(s => !s);
			} else {
				setSelected(ctx.isSelected(byte));
			}
		});
		return () => disposable.dispose();
	}, [byte]);

	return selected;
};

/** Hook that returns whether the given byte is hovered */
export const useIsHovered = (element: FocusedElement): boolean => {
	const ctx = useDisplayContext();
	const [hovered, setIsHovered] = useState(false);

	useEffect(() => {
		setIsHovered(ctx.hoveredByte?.key === element.key);
		const disposable = ctx.onDidChangeHovered(element, setIsHovered);
		return () => disposable.dispose();
	}, [element.key]);

	return hovered;
};

/** Hook that returns the {@link CellFocus} of the given cell */
export const useCellFocus = (element: FocusedElement): CellFocus => {
	const ctx = useDisplayContext();

	const [focus, setFocus] = useState(CellFocus.None);

	useEffect(() => {
		const update = () => setFocus(ctx.getCellFocus(element));
		update();
		const disposable = ctx.onDidChangeCellFocus(element, update);
		return () => disposable.dispose();
	}, [element.key]);

	return focus;
};

/** Hook that returns whether the given byte is unsaved */
export const useIsUnsaved = (byte: number): boolean => {
	const ctx = useDisplayContext();

	const [unsaved, setIsUnsaved] = useState(false);

	useEffect(() => {
		setIsUnsaved(ctx.unsavedRanges.some(r => r.includes(byte)));
		const disposable = ctx.onDidChangeUnsavedState(byte, setIsUnsaved);
		return () => disposable.dispose();
	}, [byte]);

	return unsaved;
};

export const dataCellCls = style.dataCell;

export const getDataCellElement = (element: FocusedElement) =>
	document.querySelector(`.${dataCellCls}[data-key="${element.key}"]`);
