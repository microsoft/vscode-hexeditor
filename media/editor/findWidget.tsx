import ArrowDown from "@vscode/codicons/src/icons/arrow-down.svg";
import ArrowUp from "@vscode/codicons/src/icons/arrow-up.svg";
import CaseSensitive from "@vscode/codicons/src/icons/case-sensitive.svg";
import ChevronDown from "@vscode/codicons/src/icons/chevron-down.svg";
import ChevronRight from "@vscode/codicons/src/icons/chevron-right.svg";
import Close from "@vscode/codicons/src/icons/close.svg";
import BinaryFile from "@vscode/codicons/src/icons/file-binary.svg";
import RegexIcon from "@vscode/codicons/src/icons/regex.svg";
import ReplaceAll from "@vscode/codicons/src/icons/replace-all.svg";
import Replace from "@vscode/codicons/src/icons/replace.svg";
import SearchStop from "@vscode/codicons/src/icons/search-stop.svg";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
	HexDocumentEdit,
	HexDocumentEditOp,
	HexDocumentReplaceEdit,
} from "../../shared/hexDocumentModel";
import {
	LiteralSearchQuery,
	MessageType,
	SearchRequestMessage,
	SearchResult,
	SearchResultsWithProgress,
} from "../../shared/protocol";
import { placeholder1 } from "../../shared/strings";
import { Range } from "../../shared/util/range";
import { formatParts, formatString, getGridEntryByte, getMatchAnnouncement } from "./accessibility";
import { announce } from "./announcer";
import { FocusedElement, useDisplayContext } from "./dataDisplayContext";
import _style from "./findWidget.css";
import { useOnChange, usePersistedState } from "./hooks";
import { IHistoryPosition, addToHistory, navigateHistory } from "./searchHistory";
import * as select from "./state";
import { strings } from "./strings";
import { clsx, hexDecode, isHexString, parseHexDigit, throwOnUndefinedAccessInDev } from "./util";
import { VsIconButton, VsIconCheckbox, VsProgressIndicator, VsTextFieldGroup } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

const queryDebounce = 200;

const defaultResultCap = 10_000;

const resultCountFormat = new Intl.NumberFormat(undefined, { notation: "compact" });
const selectedFormat = new Intl.NumberFormat();

/**
 * Parses a query like "AABB??DD" or "AA BB DD" into a query looking for
 * `[[170, 187], "*", [221]]`.
 */
const parseHexStringWithPlaceholders = (str: string): LiteralSearchQuery | undefined => {
	const value = new Uint8Array(Math.ceil(str.length / 2));
	let valueStart = 0;
	let valueEnd = 0;

	const query: LiteralSearchQuery = { literal: [] };
	for (let i = 0; i < str.length; i += 2) {
		if (str[i] === "?" && (i + 1 === str.length || str[i + 1] === "?")) {
			if (valueEnd > valueStart) {
				query.literal.push(value.subarray(valueStart, valueEnd));
				valueStart = valueEnd;
			}

			query.literal.push("*");
			continue;
		}

		const a = parseHexDigit(str[i]);
		const b = i + 1 === str.length ? 0 : parseHexDigit(str[i + 1]);
		if (a === undefined || b === undefined) {
			return undefined;
		}

		value[valueEnd++] = (a << 4) | b;
	}

	if (valueEnd > valueStart) {
		query.literal.push(value.subarray(valueStart, valueEnd));
	}

	return query;
};

const getReplaceOrError = (replace: string, isBinaryMode: boolean) => {
	if (isBinaryMode) {
		return isHexString(replace) ? hexDecode(replace) : strings.onlyHexChars;
	}

	return new TextEncoder().encode(replace);
};

const getSearchQueryOrError = (
	query: string,
	isBinaryMode: boolean,
	isRegexp: boolean,
): SearchRequestMessage["query"] | string => {
	const hexPattern = /^\s*([0-9a-fA-F?]{2}\s*)+$/;
	if (isBinaryMode) {
		if (hexPattern.test(query)) {
			query = query.replace(/\s/g, "");
		}
		return parseHexStringWithPlaceholders(query) || strings.onlyHexCharsAndPlaceholders;
	}

	if (isRegexp) {
		try {
			new RegExp(query);
		} catch (e) {
			return (e as SyntaxError).message;
		}

		return { re: query };
	}

	return { literal: [new TextEncoder().encode(query)] };
};

const searchResultToEdit =
	(value: Uint8Array) =>
	(r: SearchResult): HexDocumentReplaceEdit => ({
		op: HexDocumentEditOp.Replace,
		offset: r.from,
		value,
		previous: r.previous,
	});

/** Adds a hint that Up and Down go through the history to the placeholder of an input that has one. */
const withHistoryHint = (placeholder: string, hasHistory: boolean) =>
	hasHistory ? strings.historyHint.replace(placeholder1, placeholder) : placeholder;

/** Gets which way a key goes through the history of an input: Up or Down without modifiers. */
const getHistoryDirection = (e: React.KeyboardEvent): -1 | 1 | undefined =>
	e.altKey || e.ctrlKey || e.metaKey || e.shiftKey
		? undefined
		: e.key === "ArrowUp"
			? -1
			: e.key === "ArrowDown"
				? 1
				: undefined;

/**
 * History of the values of an input, persisted with the webview state. Up and
 * Down go through it, like in VS Code's find widget.
 */
const useInputHistory = (key: string, value: string, setValue: (value: string) => void) => {
	const [history, setHistory] = usePersistedState<readonly string[]>(key, []);
	const position = useRef<IHistoryPosition | undefined>(undefined);

	return {
		hasEntries: history.length > 0,
		/** Adds the value as the newest entry. */
		remember: (entry: string) => {
			position.current = undefined;
			setHistory(h => addToHistory(h, entry));
		},
		/** Stops going through the history, e.g. when the user edits the value. */
		reset: () => {
			position.current = undefined;
		},
		/** Handles Up and Down. Returns whether the event was handled. */
		onKeyDown: (e: React.KeyboardEvent) => {
			const direction = getHistoryDirection(e);
			if (direction === undefined) {
				return false;
			}

			e.preventDefault();
			const next = navigateHistory(history, position.current, value, direction);
			if (next) {
				position.current = next.position;
				setValue(next.value);
			}
			return true;
		},
	};
};

export const FindWidget: React.FC = () => {
	const [visible, setVisible] = usePersistedState("find.visible", false);
	const [replaceVisible, setReplaceVisible] = usePersistedState("find.replacevisible", false);
	const [query, setQuery] = usePersistedState("find.query", "");
	const [replace, setReplace] = usePersistedState("find.replace", "");
	const [isBinaryMode, setIsBinaryMode] = usePersistedState("find.isBinaryMode", false);
	const [isRegexp, setIsRegexp] = usePersistedState("find.isRegexp", false);
	const [isCaseSensitive, setIsCaseSensitive] = usePersistedState("find.isCaseSensitive", false);
	const [results, setResults] = useAtom(select.searchResults);
	const [selectedResult, setSelectedResult] = useState<number>();
	const [offset, setOffset] = useAtom(select.offset);
	const dimensions = useAtomValue(select.dimensions);
	const columnWidth = useAtomValue(select.columnWidth);
	const ctx = useDisplayContext();
	const store = useStore();
	const textFieldRef = useRef<HTMLInputElement | null>(null);
	const edits = useAtomValue(select.edits);
	const setHighlights = useSetAtom(select.searchHighlights);
	/**
	 * Edits the results were found in. Other edits can change or move the
	 * matched bytes, so the results aren't highlighted until the search re-runs.
	 */
	const resultsEdits = useRef<readonly HexDocumentEdit[] | undefined>(undefined);
	/**
	 * Length of the "edits" after expected replacements were made. The query
	 * needs to be re-run if other edits get made and edits.length !== replacedEditLength.
	 */
	const safeReplacedEditsLen = useRef<number>(-1);
	/** Whether the number of results is uncapped. */
	const [isUncapped, setUncapped] = useState(false);
	/** Element that was focused before the find widget was shown */
	const previouslyFocusedElement = useRef<FocusedElement | undefined>(undefined);

	const queryOrError = getSearchQueryOrError(query, isBinaryMode, isRegexp);
	const replaceOrError = getReplaceOrError(replace, isBinaryMode);

	const changeQuery = (value: string) => {
		setQuery(value);
		setUncapped(false);
		setSelectedResult(undefined);
	};

	const queryHistory = useInputHistory("find.history", query, changeQuery);
	const replaceHistory = useInputHistory("find.replaceHistory", replace, setReplace);

	const onQueryChange = (evt: React.ChangeEvent<HTMLInputElement>) => {
		queryHistory.reset();
		changeQuery(evt.target.value);
	};

	const onReplaceChange = (evt: React.ChangeEvent<HTMLInputElement>) => {
		replaceHistory.reset();
		setReplace(evt.target.value);
	};

	/** Adds the query to the history once it's searched with. */
	const rememberQuery = () => {
		if (typeof queryOrError !== "string") {
			queryHistory.remember(query);
		}
	};

	const stopSearch = useCallback(
		() => select.messageHandler.sendEvent({ type: MessageType.CancelSearch }),
		[],
	);

	useEffect(() => {
		const l = (evt: KeyboardEvent) => {
			if ((evt.key === "f" || evt.key === "F") && (evt.metaKey || evt.ctrlKey)) {
				if (ctx.focusedElement) {
					previouslyFocusedElement.current = ctx.focusedElement;
				}
				// The widget is inert until it's rendered as visible.
				flushSync(() => setVisible(true));
				textFieldRef.current?.focus();
				textFieldRef.current?.select();
				evt.preventDefault();
			}
		};

		window.addEventListener("keydown", l);
		return () => window.removeEventListener("keydown", l);
	}, []);

	useEffect(() => {
		// The query is persisted, so don't scan the whole file on open or after
		// every edit while the widget is closed. Showing it re-runs the search.
		if (!visible || !query.length) {
			return;
		}

		if (typeof queryOrError === "string") {
			return;
		}

		let started = false;
		const timeout = setTimeout(() => {
			started = true;
			resultsEdits.current = store.get(select.edits);
			setResults({ progress: 0, results: [] });
			select.messageHandler.sendEvent({
				type: MessageType.SearchRequest,
				cap: isUncapped ? undefined : defaultResultCap,
				query: queryOrError,
				caseSensitive: isBinaryMode || isCaseSensitive,
			});
		}, queryDebounce);

		return () => {
			if (started) {
				select.messageHandler.sendEvent({ type: MessageType.CancelSearch });
			} else {
				clearTimeout(timeout);
			}
		};
	}, [
		visible,
		query,
		JSON.stringify(queryOrError),
		isUncapped,
		isCaseSensitive,
		isBinaryMode,
		edits.length - safeReplacedEditsLen.current,
		results.outdated,
	]);

	// Nothing is searched for an empty or invalid query, so its results would never update.
	const hasQuery = query.length > 0 && typeof queryOrError !== "string";
	useEffect(() => {
		const isUpToDate = !results.outdated && edits === resultsEdits.current;
		setHighlights(
			visible && hasQuery && isUpToDate
				? {
						results: results.results,
						current: selectedResult === undefined ? undefined : results.results[selectedResult],
					}
				: select.noSearchHighlights,
		);
	}, [visible, hasQuery, results, selectedResult, edits]);

	const closeWidget = () => {
		// Go back to the bytes: to the match the user went to, if any, or else
		// to where they were if it's still in view, or the first byte in view.
		const prev = previouslyFocusedElement.current;
		const match = selectedResult !== undefined ? results.results[selectedResult] : undefined;
		const firstByte = getGridEntryByte(offset, select.store.get(select.fileSize), ctx.isReadonly);
		if (match) {
			ctx.focusCell(new FocusedElement(!!prev?.char, match.from));
		} else if (
			prev !== undefined &&
			select.isByteVisible(dimensions, columnWidth, offset, prev.byte)
		) {
			ctx.focusCell(prev);
		} else if (firstByte !== undefined) {
			ctx.focusCell(new FocusedElement(false, firstByte));
		}

		previouslyFocusedElement.current = undefined;
		setVisible(false);
	};

	const onFindKeyDown = (e: React.KeyboardEvent) => {
		if (queryHistory.onKeyDown(e)) {
			return;
		}

		if (e.key === "Escape") {
			e.preventDefault();
			closeWidget();
		} else if (e.key === "Enter") {
			if (e.shiftKey) {
				e.preventDefault();
				navigateResults(-1);
			} else if (e.ctrlKey || e.metaKey) {
				// no-op, enter in text area
			} else if (e.altKey && results.results.length) {
				e.preventDefault();
				rememberQuery();
				ctx.setSelectionRanges(results.results.map(r => new Range(r.from, r.to)));
			} else {
				e.preventDefault();
				navigateResults(1);
			}
		}
	};

	const onReplaceKeyDown = (e: React.KeyboardEvent) => {
		if (replaceHistory.onKeyDown(e)) {
			return;
		}

		if (e.key === "Escape") {
			e.preventDefault();
			closeWidget();
		} else if (e.key === "Enter" && selectedResult !== undefined) {
			replaceSelected();
		}
	};

	const navigateResults = (increment: number) => {
		rememberQuery();
		if (results.results.length === 0) {
			return;
		}

		let next: number;
		if (selectedResult !== undefined) {
			next = selectedResult + increment;
		} else {
			// if there was no previous selected result, pick the next result on the
			// screen. If the user navigated backwards, then pick the one right before.
			next = results.results.findIndex(r => r.from > offset) + Math.min(increment, 0);
		}

		if (next < 0) {
			next = results.results.length - 1;
		} else if (next >= results.results.length) {
			next = 0;
		}

		const r = results.results[next];
		revealResult(r);
		setSelectedResult(next);
		announce(
			getMatchAnnouncement(
				strings,
				next,
				results.results.length,
				select.store.get(select.displayOffsets).toFile(r.from),
			),
		);
	};

	const revealResult = (r: SearchResult) => {
		ctx.setSelectionRanges([new Range(r.from, r.to)]);
		ctx.revealColumn(r.from);
		if (!select.isByteVisible(dimensions, columnWidth, offset, r.from)) {
			setOffset(
				Math.max(
					0,
					select.startOfRowContainingByte(
						r.to - select.getDisplayedBytes(dimensions, columnWidth) / 3,
						columnWidth,
					),
				),
			);
		}
	};

	const replaceSelected = () => {
		if (selectedResult === undefined || typeof replaceOrError === "string") {
			return;
		}

		const selected = results.results[selectedResult];
		const edit = searchResultToEdit(replaceOrError)(selected);
		safeReplacedEditsLen.current = edits.length + 1;
		ctx.edit(edit);
		// The remaining results are shifted to match the edit below.
		resultsEdits.current = store.get(select.edits);
		rememberQuery();
		replaceHistory.remember(replace);

		// Remove the result we replaced, and shift their ranges if necessary
		let nextResults = results.results.filter(r => r !== selected);
		const delta = edit.value.length - edit.previous.length;
		if (delta !== 0) {
			nextResults = nextResults.map(r =>
				r.from > selected.from
					? { from: r.from + delta, to: r.to + delta, previous: r.previous }
					: r,
			);
		}

		setResults(results => ({ ...results, results: nextResults }));

		// show the next result. Don't actually need to call `setSelectedResult` since
		// the index is the same now that we removed the replaced result.
		if (selectedResult < nextResults.length) {
			revealResult(nextResults[selectedResult]);
		}
	};

	const replaceAll = () => {
		if (typeof replaceOrError !== "string") {
			ctx.edit(
				results.results.map(searchResultToEdit(replaceOrError)).sort((a, b) => b.offset - a.offset),
			);
			resultsEdits.current = store.get(select.edits);
			rememberQuery();
			replaceHistory.remember(replace);
			safeReplacedEditsLen.current = edits.length + results.results.length;
			setResults({ progress: 1, results: [] });
			setSelectedResult(undefined);
		}
	};

	const toggleFindReplace = useCallback(() => setReplaceVisible(v => !v), []);

	// Tell screen readers how many results there are once a search finishes.
	useOnChange(results.progress, (progress, previous) => {
		if (visible && progress === 1 && previous < 1) {
			announce(
				results.results.length
					? formatString(strings.resultCount, selectedFormat.format(results.results.length))
					: strings.noResults,
			);
		}
	});

	const onWidgetKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === "Escape" && !e.defaultPrevented) {
			e.preventDefault();
			closeWidget();
		}
	};

	return (
		<div
			className={clsx(style.wrapper, visible && style.visible)}
			role="dialog"
			aria-label={strings.findReplace}
			// While it's hidden, the widget is above the window, but its controls
			// would still be focusable and read by screen readers.
			inert={!visible}
			aria-hidden={!visible || undefined}
			onKeyDown={onWidgetKeyDown}
		>
			{results.progress < 1 && <VsProgressIndicator />}
			{!ctx.isReadonly && (
				<VsIconButton
					title={strings.toggleReplace}
					onClick={toggleFindReplace}
					aria-expanded={replaceVisible}
					className={style.replaceToggle}
				>
					{replaceVisible ? <ChevronDown /> : <ChevronRight />}
				</VsIconButton>
			)}
			<div className={style.controlsContainer}>
				<div className={style.inputRow}>
					<VsTextFieldGroup
						buttons={3}
						ref={textFieldRef}
						outerClassName={style.textField}
						placeholder={withHistoryHint(
							isBinaryMode ? strings.findBytes : strings.findText,
							queryHistory.hasEntries,
						)}
						aria-label={isBinaryMode ? strings.findBytes : strings.findText}
						value={query}
						onChange={onQueryChange}
						onKeyDown={onFindKeyDown}
						error={typeof queryOrError === "string" ? queryOrError : undefined}
					>
						{!isBinaryMode && (
							<VsIconCheckbox checked={isRegexp} onToggle={setIsRegexp} title={strings.regexSearch}>
								<RegexIcon />
							</VsIconCheckbox>
						)}
						<VsIconCheckbox
							checked={isBinaryMode}
							onToggle={setIsBinaryMode}
							title={strings.searchInBinaryMode}
						>
							<BinaryFile />
						</VsIconCheckbox>
						<VsIconCheckbox
							checked={isCaseSensitive}
							onToggle={setIsCaseSensitive}
							title={strings.caseSensitive}
						>
							<CaseSensitive />
						</VsIconCheckbox>
					</VsTextFieldGroup>
					<ResultBadge
						onUncap={() => setUncapped(true)}
						results={results}
						selectedResult={selectedResult}
					/>
					<VsIconButton
						title={strings.cancelSearch}
						disabled={results.progress === 1}
						onClick={stopSearch}
					>
						<SearchStop />
					</VsIconButton>
					<VsIconButton
						disabled={results.results.length === 0}
						onClick={() => navigateResults(-1)}
						title={strings.previousMatch}
					>
						<ArrowUp />
					</VsIconButton>
					<VsIconButton
						disabled={results.results.length === 0}
						onClick={() => navigateResults(1)}
						title={strings.nextMatch}
					>
						<ArrowDown />
					</VsIconButton>
					<VsIconButton title={strings.closeWidget} onClick={closeWidget}>
						<Close />
					</VsIconButton>
				</div>
				{replaceVisible && (
					<div className={style.inputRow}>
						<VsTextFieldGroup
							outerClassName={style.textField}
							buttons={0}
							value={replace}
							onChange={onReplaceChange}
							onKeyDown={onReplaceKeyDown}
							placeholder={withHistoryHint(strings.replace, replaceHistory.hasEntries)}
							aria-label={strings.replace}
							error={typeof replaceOrError === "string" ? replaceOrError : undefined}
						/>
						<VsIconButton
							disabled={typeof replaceOrError === "string" || selectedResult === undefined}
							onClick={replaceSelected}
							title={strings.replaceSelectedMatch}
						>
							<Replace />
						</VsIconButton>
						<VsIconButton
							disabled={
								typeof replaceOrError === "string" ||
								results.progress < 1 ||
								!results.results.length
							}
							onClick={replaceAll}
							title={strings.replaceAllMatches}
						>
							<ReplaceAll />
						</VsIconButton>
					</div>
				)}
			</div>
		</div>
	);
};

const withKeys = (parts: React.ReactNode[]) =>
	parts.map((part, i) => <React.Fragment key={i}>{part}</React.Fragment>);

const ResultBadge: React.FC<{
	results: SearchResultsWithProgress;
	selectedResult: number | undefined;
	onUncap(): void;
}> = ({ results, selectedResult, onUncap }) => {
	const resultCountStr = resultCountFormat.format(results.results.length);
	const resultCountComponent = results.capped ? (
		<a
			role="button"
			tabIndex={0}
			title={strings.resultOverflow.replace(placeholder1, results.results.length.toString())}
			onClick={onUncap}
			onKeyDown={e => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onUncap();
				}
			}}
		>
			{resultCountStr}+
		</a>
	) : (
		<span title={strings.resultCount.replace(placeholder1, results.results.length.toString())}>
			{resultCountStr}
		</span>
	);

	return (
		<div className={style.resultBadge}>
			{results.progress < 1
				? strings.foundNResults.replace(placeholder1, resultCountStr)
				: !results.results.length
					? strings.noResults
					: selectedResult !== undefined
						? withKeys(
								formatParts<React.ReactNode>(
									strings.matchPosition,
									selectedFormat.format(selectedResult + 1),
									resultCountComponent,
								),
							)
						: withKeys(formatParts<React.ReactNode>(strings.resultCount, resultCountComponent))}
		</div>
	);
};
