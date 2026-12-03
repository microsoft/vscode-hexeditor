/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { clamp } from "./util";

export interface IScrollbarHandle {
	/** Distance of the handle from the start of the scrollbar, in px. */
	start: number;
	/** Length of the handle, in px. */
	size: number;
}

export interface IScrollbarState {
	/** Length of the scrollbar, which is also the visible length of the content, in px. */
	size: number;
	scrollStart: number;
	scrollEnd: number;
	/** Current scroll position, between scrollStart and scrollEnd - size. */
	position: number;
	minHandleSize: number;
}

/** Gets where the scrollbar handle is, or undefined if all content is visible. */
export const getScrollbarHandle = ({
	size,
	scrollStart,
	scrollEnd,
	position,
	minHandleSize,
}: IScrollbarState): IScrollbarHandle | undefined => {
	const scrollSize = scrollEnd - scrollStart;
	if (scrollSize <= size) {
		return undefined;
	}

	// The handle is as long as the proportion of the content that's visible,
	// and is as far along the scrollbar as the position is through the content.
	const handleSize = Math.max(minHandleSize, (size * size) / scrollSize);
	const progress = clamp(0, (position - scrollStart) / (scrollSize - size), 1);
	return { start: progress * (size - handleSize), size: handleSize };
};

/**
 * Gets the scroll position that moves the handle to `handleStart`, the
 * inverse of {@link getScrollbarHandle}, clamped to the scrollable range.
 */
export const getScrollPositionForHandle = (
	state: Omit<IScrollbarState, "position">,
	handleStart: number,
): number => {
	const { size, scrollStart, scrollEnd } = state;
	const handle = getScrollbarHandle({ ...state, position: scrollStart });
	if (!handle || handle.size >= size) {
		return scrollStart;
	}

	const position =
		scrollStart + (handleStart / (size - handle.size)) * (scrollEnd - scrollStart - size);
	return clamp(scrollStart, position, scrollEnd - size);
};

/**
 * Gets how far a wheel event scrolls on each axis. Like the text editor, it
 * only scrolls along the predominant axis, so that a vertical swipe on a
 * trackpad doesn't drift sideways. Shift+wheel scrolls horizontally.
 */
export const getWheelScrollDelta = (
	evt: Pick<WheelEvent, "deltaX" | "deltaY" | "shiftKey">,
): { x: number; y: number } => {
	if (evt.shiftKey && !evt.deltaX) {
		return { x: evt.deltaY, y: 0 };
	}

	return Math.abs(evt.deltaX) > Math.abs(evt.deltaY)
		? { x: evt.deltaX, y: 0 }
		: { x: 0, y: evt.deltaY };
};

export interface IScrollView {
	/** Current scroll position. */
	position: number;
	/** Length of the view, in px. */
	size: number;
	/** Length at the start of the view that content scrolls under, like the address gutter, in px. */
	covered: number;
}

/**
 * Gets the scroll position that shows the content from `start` to `end` in
 * the part of the view that isn't covered, scrolling as little as possible.
 * When scrolling back, it goes all the way to the start if that shows the
 * content too. Content larger than the uncovered view is aligned to its start.
 */
export const getRevealScrollPosition = (
	{ position, size, covered }: IScrollView,
	start: number,
	end: number,
): number => {
	// Content is uncovered when it and the covered length before it are in view.
	start -= covered;
	if (start < position || end - start > size) {
		return end <= size ? 0 : start;
	} else if (end > position + size) {
		return end - size;
	} else {
		return position;
	}
};

export interface IPointerSample {
	/** Event time, in ms. */
	time: number;
	x: number;
	y: number;
}

/** Only pointer moves this recent before the last one count toward its velocity, in ms. */
const velocityWindow = 100;

/** A pointer that rests this long before it's let go doesn't fling, in ms. */
const maxRestBeforeRelease = 50;

/**
 * Gets how fast a pointer was moving, in px/ms, when it was let go at
 * `releaseTime` after moving through the samples (oldest first).
 */
export const getReleaseVelocity = (
	samples: readonly IPointerSample[],
	releaseTime: number,
): { x: number; y: number } => {
	const last = samples[samples.length - 1];
	if (!last || releaseTime - last.time > maxRestBeforeRelease) {
		return { x: 0, y: 0 };
	}

	const first = samples.find(s => last.time - s.time <= velocityWindow) ?? last;
	const elapsed = last.time - first.time;
	return elapsed > 0
		? { x: (last.x - first.x) / elapsed, y: (last.y - first.y) / elapsed }
		: { x: 0, y: 0 };
};
