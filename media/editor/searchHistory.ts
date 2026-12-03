/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

/** Most entries kept in a search history. */
export const maxHistoryLength = 50;

/**
 * Adds the entry as the newest one in the history, moving it there if it was
 * already in it, and dropping the oldest entries beyond the maximum length.
 * Returns the same history if nothing changes.
 */
export const addToHistory = (
	history: readonly string[],
	entry: string,
	maxLength = maxHistoryLength,
): readonly string[] => {
	if (!entry || history[history.length - 1] === entry) {
		return history;
	}

	const next = history.filter(e => e !== entry);
	next.push(entry);
	return next.slice(Math.max(0, next.length - maxLength));
};

/** Where the user is while going through a history. */
export interface IHistoryPosition {
	/** Index of the entry that's shown. */
	index: number;
	/** What the user had typed before going through the history. */
	draft: string;
}

/**
 * Goes to an older (-1) or newer (1) entry of the history, like Up and Down do
 * in VS Code's find widget. Going newer than the newest entry gets back what
 * the user had typed. Returns the value to show and the new position, which is
 * undefined once back at what was typed, or undefined if there's nowhere to go.
 *
 * @param position Where the user is in the history, or undefined if they
 * aren't going through it, in which case `value` is what they typed.
 * @param value The value that's shown.
 */
export const navigateHistory = (
	history: readonly string[],
	position: IHistoryPosition | undefined,
	value: string,
	direction: -1 | 1,
): { value: string; position: IHistoryPosition | undefined } | undefined => {
	const draft = position ? position.draft : value;
	let index = (position ? position.index : history.length) + direction;
	// Skip an entry that's already shown, such as the query that was just searched.
	if (history[index] === value) {
		index += direction;
	}
	// The newest entry is the same as the draft; going back to it is enough.
	if (direction === 1 && index === history.length - 1 && history[index] === draft) {
		index++;
	}

	if (index < 0) {
		return undefined;
	}

	if (index >= history.length) {
		return position && { value: draft, position: undefined };
	}

	return { value: history[index], position: { index, draft } };
};
