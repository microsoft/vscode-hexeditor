/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { useAtomValue, type Atom } from "jotai";
import { unwrap } from "jotai/utils";
import React, {
	DependencyList,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ColorMap, observeColors, parseColors } from "vscode-webview-tools";
import * as select from "./state";

export const useTheme = (): ColorMap => {
	const [colors, setColors] = useState(parseColors());
	useEffect(() => observeColors(setColors), []);
	return colors;
};

/**
 * Like useEffect, but only runs when its inputs change, not on the first render.
 */
export const useLazyEffect = (
	fn: () => void | (() => void),
	inputs: React.DependencyList,
): void => {
	const isFirst = useRef(true);
	useEffect(() => {
		if (!isFirst.current) {
			return fn();
		}

		isFirst.current = false;
	}, inputs);
};

/**
 * Like useState, but also persists changes to the VS Code webview API.
 */
export const usePersistedState = <T>(
	key: string,
	defaultValue: T,
): [T, React.Dispatch<React.SetStateAction<T>>] => {
	const [value, setValue] = useState<T>(select.getWebviewState(key, defaultValue));

	useLazyEffect(() => {
		select.setWebviewState(key, value);
	}, [value]);

	return [value, setValue];
};

/**
 * An effect-priority hook that invokes the function when the value changes.
 */
export const useOnChange = <T>(value: T, fn: (value: T, previous: T) => void): void => {
	const previous = useRef<T>(value);
	useEffect(() => {
		if (value !== previous.current) {
			fn(value, previous.current);
			previous.current = value;
		}
	}, [value]);
};

let idCounter = 0;

/** Creates a unique ID for use in the DOM */
export const useUniqueId = (prefix = "uniqueid-"): string =>
	useMemo(() => `${prefix}${idCounter++}`, [prefix]);

const zeroRect: DOMRectReadOnly = new DOMRect();

/** Uses the measured DOM size of the element, watching for resizes. */
export const useSize = (target: React.RefObject<HTMLElement | null>): DOMRectReadOnly => {
	const [size, setSize] = useState<DOMRectReadOnly>(zeroRect);

	const observer = useMemo(
		() =>
			new ResizeObserver(entry => {
				if (entry.length) {
					setSize(entry[0].target.getBoundingClientRect());
				}
			}),
		[],
	);

	useLayoutEffect(() => {
		if (!target.current) {
			return;
		}

		const el = target.current;
		setSize(el.getBoundingClientRect());
		observer.observe(el);
		return () => observer.unobserve(el);
	}, [target.current]);

	return size;
};

const keepPrevious = <T>(prev?: T) => prev;

/**
 * Reads an async atom without suspending. Returns the last resolved value
 * while a new one loads, and undefined until the first value resolves.
 *
 * `unwrap` memoizes per (atom, fallback) pair, so each page atom gets a
 * single unwrapped atom that remembers its own previous value.
 */
export const useLastAsyncAtomValue = <T>(value: Atom<Promise<T>>): T | undefined =>
	useAtomValue(unwrap(value, keepPrevious<T>));

export const useGlobalHandler = <T = Event>(
	name: string,
	handler: (evt: T) => void,
	deps: DependencyList = [],
) => {
	useEffect(() => {
		const l = (evt: Event) => handler(evt as unknown as T);
		window.addEventListener(name, l);
		return () => window.removeEventListener(name, l);
	}, deps);
};

/**
 * Hook that returns up to "count" bytes at the offset in the file, or
 * undefined while the data is first loaded. Like data pages, it doesn't
 * suspend, and keeps returning the last bytes while they're reloaded.
 * @param offset The byte offset in the file
 * @param count The number of bytes to read
 * @param pages The pages to read from, the displayed data by default
 */
export const useFileBytes = (
	offset: number,
	count: number,
	pages = select.editedDataPages,
): Uint8Array | undefined => {
	const dataPageSize = useAtomValue(select.dataPageSize);
	if (count > dataPageSize) {
		throw new Error("Cannot useFileBytes() with a count larger than the page size");
	}

	// We have to select both the 'start' and 'end' page since the data might
	// span across multiple. (We enforce the count is never larger than a page
	// size, so 2 is all we need.)
	const startPageNo = Math.floor(offset / dataPageSize);
	const startPageStartsAt = startPageNo * dataPageSize;
	const endPageNo = Math.floor((offset + count) / dataPageSize);
	const endPageStartsAt = endPageNo * dataPageSize;

	const startPage = useLastAsyncAtomValue(pages(startPageNo));
	const endPage = useLastAsyncAtomValue(pages(endPageNo));
	const target = useMemo(() => new Uint8Array(count), [count]);
	if (startPage === undefined || endPage === undefined) {
		return undefined;
	}

	for (let i = 0; i < count; i++) {
		const value =
			offset + i >= endPageStartsAt
				? endPage[offset + i - endPageStartsAt]
				: startPage[offset + i - startPageStartsAt];
		if (value === undefined) {
			return target.subarray(0, i);
		}

		target[i] = value;
	}

	return target;
};
