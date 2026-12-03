import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSize } from "./hooks";
import {
	getReleaseVelocity,
	getScrollbarHandle,
	getScrollPositionForHandle,
	getWheelScrollDelta,
	IPointerSample,
	IScrollbarState,
} from "./scrolling";
import { clamp, clsx, getScrollDimensions, throwOnUndefinedAccessInDev } from "./util";
import _style from "./virtualScrollContainer.css";

const style = throwOnUndefinedAccessInDev(_style);

/**
 * Generic virtual scroll container. We use this instead
 * of native scrolling because native browser scrolling has a limited scroll
 * height, which we run into easily for larger files.
 *
 * Note that, unlike traditional scroll elements, this doesn't have a
 * scrollHeight but rather a scrollStart and scrollEnd (given in px). This is
 * used for dynamically expanding scroll bounds while keeping the position.
 */
export const VirtualScrollContainer: React.FC<
	React.PropsWithChildren<{
		className?: string;
		scrollStart: number;
		scrollEnd: number;
		scrollTop: number;
		minHandleHeight?: number;
		onScroll(top: number): void;
		/** Called with how far horizontal wheel or touch input scrolls, in px. */
		onHorizontalScroll?(delta: number): void;
	}>
> = ({
	className,
	children,
	scrollStart,
	scrollEnd,
	minHandleHeight = 20,
	scrollTop,
	onScroll,
	onHorizontalScroll,
}) => {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const size = useSize(containerRef);

	/** Clamps the `newScrollTop` witihn the valid scrollable region. */
	const clampScroll = (newScrollTop: number) =>
		clamp(scrollStart, newScrollTop, scrollEnd - size.height);

	const scrollBy = (x: number, y: number) => {
		if (y) {
			onScroll(clampScroll(scrollTop + y));
		}
		if (x) {
			onHorizontalScroll?.(x);
		}
	};

	const touch = useTouchPanning(scrollBy);

	const onWheel = (evt: React.WheelEvent) => {
		if (evt.defaultPrevented) {
			return;
		}

		touch.stopFling();
		const delta = getWheelScrollDelta(evt);
		scrollBy(delta.x, delta.y);
	};

	return (
		<div
			ref={containerRef}
			className={clsx(style.container, className)}
			onWheel={onWheel}
			{...touch.handlers}
		>
			{children}
			<ScrollBar
				axis="y"
				size={size.height}
				scrollStart={scrollStart}
				scrollEnd={scrollEnd}
				position={scrollTop}
				minHandleSize={minHandleHeight}
				onScroll={onScroll}
			/>
		</div>
	);
};

/** Distance a touch moves before it pans rather than taps, in px. */
const touchSlop = 8;

/** Fraction of a fling's velocity that's kept after each ms. */
const flingFriction = 0.997;

/** Velocity at which a fling stops, in px/ms. */
const minFlingVelocity = 0.05;

/** Number of recent touch moves kept to measure the velocity on release. */
const maxTouchSamples = 20;

/**
 * Pans the content with one-finger touch drags, since the browser has nothing
 * to scroll natively, and flings it when the finger is let go while moving.
 * Taps are left alone so they still focus and select bytes, and mouse and pen
 * drags still select bytes.
 */
const useTouchPanning = (scrollBy: (x: number, y: number) => void) => {
	// Flings outlive the render they start in, so they use the latest scrollBy.
	const latestScrollBy = useRef(scrollBy);
	useLayoutEffect(() => {
		latestScrollBy.current = scrollBy;
	});

	const pan = useRef<{ pointerId: number; isPanning: boolean; samples: IPointerSample[] }>(
		undefined,
	);
	const didPan = useRef(false);
	const flingFrame = useRef<number>(undefined);

	const stopFling = useCallback(() => {
		if (flingFrame.current !== undefined) {
			cancelAnimationFrame(flingFrame.current);
			flingFrame.current = undefined;
		}
	}, []);

	useEffect(() => stopFling, []);

	const fling = ({ x, y }: { x: number; y: number }) => {
		// Time is measured from the first frame, since a frame's time can be before
		// the release that requested it.
		let lastTime: number | undefined;
		const scheduleStep = () => {
			flingFrame.current =
				Math.hypot(x, y) > minFlingVelocity ? requestAnimationFrame(step) : undefined;
		};
		const step = (time: number) => {
			if (lastTime !== undefined) {
				const elapsed = time - lastTime;
				latestScrollBy.current(-x * elapsed, -y * elapsed);
				x *= flingFriction ** elapsed;
				y *= flingFriction ** elapsed;
			}
			lastTime = time;
			scheduleStep();
		};
		scheduleStep();
	};

	// Captured, so that grabbing a scrollbar stops a fling too.
	const onPointerDownCapture = (evt: React.PointerEvent) => {
		stopFling();
		if (evt.isPrimary) {
			didPan.current = false;
		}
	};

	const onPointerDown = (evt: React.PointerEvent) => {
		// Ignore events from portals, like the paste popup, which bubble through React.
		if (
			evt.pointerType !== "touch" ||
			!evt.isPrimary ||
			!evt.currentTarget.contains(evt.target as Node)
		) {
			return;
		}

		pan.current = {
			pointerId: evt.pointerId,
			isPanning: false,
			samples: [{ time: evt.timeStamp, x: evt.clientX, y: evt.clientY }],
		};
	};

	const onPointerMove = (evt: React.PointerEvent) => {
		const p = pan.current;
		if (p?.pointerId !== evt.pointerId) {
			return;
		}

		const last = p.samples[p.samples.length - 1];
		if (!p.isPanning) {
			if (Math.hypot(evt.clientX - last.x, evt.clientY - last.y) < touchSlop) {
				return;
			}

			p.isPanning = didPan.current = true;
			// Keep getting moves after the touched byte scrolls away and unmounts.
			evt.currentTarget.setPointerCapture(evt.pointerId);
		}

		latestScrollBy.current(last.x - evt.clientX, last.y - evt.clientY);
		p.samples.push({ time: evt.timeStamp, x: evt.clientX, y: evt.clientY });
		if (p.samples.length > maxTouchSamples) {
			p.samples.shift();
		}
	};

	const onPointerUp = (evt: React.PointerEvent) => {
		const p = pan.current;
		if (p?.pointerId === evt.pointerId) {
			pan.current = undefined;
			if (p.isPanning) {
				fling(getReleaseVelocity(p.samples, evt.timeStamp));
			}
		}
	};

	const onPointerCancel = (evt: React.PointerEvent) => {
		if (pan.current?.pointerId === evt.pointerId) {
			pan.current = undefined;
		}
	};

	// Don't let a touch that panned also tap, focusing the byte under it. Some
	// browsers already don't once a touch moves, and don't let this be canceled.
	const onTouchEnd = (evt: React.TouchEvent) => {
		if (didPan.current && evt.cancelable) {
			evt.preventDefault();
		}
	};

	return {
		stopFling,
		handlers: {
			onPointerDownCapture,
			onPointerDown,
			onPointerMove,
			onPointerUp,
			onPointerCancel,
			onTouchEnd,
		},
	};
};

/**
 * Scrollbar for custom scrolling along one axis. It's as long as the visible
 * content (`size`), and its handle can be dragged with any pointer.
 */
export const ScrollBar: React.FC<
	Omit<IScrollbarState, "minHandleSize"> & {
		axis: "x" | "y";
		minHandleSize?: number;
		style?: React.CSSProperties;
		onScroll(position: number): void;
	}
> = ({ axis, style: scrollbarStyle, onScroll, minHandleSize = 20, ...rest }) => {
	const state = { ...rest, minHandleSize };
	// Set while the handle is dragged: the pointer dragging it, and how far along
	// the handle it was grabbed. Other pointers are ignored until it's let go.
	const [drag, setDrag] = useState<{ pointerId: number; grabOffset: number }>();
	const handle = getScrollbarHandle(state);
	const isVertical = axis === "y";

	const getPointerOffset = (evt: React.PointerEvent) => {
		const rect = evt.currentTarget.getBoundingClientRect();
		return isVertical ? evt.clientY - rect.top : evt.clientX - rect.left;
	};

	const onPointerDown = (evt: React.PointerEvent) => {
		if (drag) {
			// Don't let another finger or the mouse take over the drag, or pan.
			evt.stopPropagation();
			return;
		}
		if (!handle || evt.button !== 0) {
			return;
		}

		// Keep the handle where it was grabbed. Pressing the scrollbar outside
		// the handle centers the handle on the pointer, and drags it from there.
		const offset = getPointerOffset(evt);
		const isOnHandle = offset >= handle.start && offset <= handle.start + handle.size;
		const grab = isOnHandle ? offset - handle.start : handle.size / 2;
		if (!isOnHandle) {
			onScroll(getScrollPositionForHandle(state, offset - grab));
		}

		evt.stopPropagation();
		evt.currentTarget.setPointerCapture(evt.pointerId);
		setDrag({ pointerId: evt.pointerId, grabOffset: grab });
	};

	const onPointerMove = (evt: React.PointerEvent) => {
		if (drag?.pointerId === evt.pointerId) {
			onScroll(getScrollPositionForHandle(state, getPointerOffset(evt) - drag.grabOffset));
		}
	};

	const endDrag = (evt: React.PointerEvent) => {
		if (drag?.pointerId === evt.pointerId) {
			setDrag(undefined);
		}
	};

	const thickness = isVertical ? getScrollDimensions().width : getScrollDimensions().height;
	return (
		<div
			className={clsx(
				style.scrollbar,
				isVertical ? style.vertical : style.horizontal,
				drag && style.dragging,
			)}
			style={{
				...scrollbarStyle,
				opacity: handle ? 1 : 0,
				pointerEvents: handle ? "auto" : "none",
				width: isVertical ? thickness : rest.size,
				height: isVertical ? rest.size : thickness,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
			onLostPointerCapture={endDrag}
			// Don't move focus or start selecting text.
			onMouseDown={evt => evt.preventDefault()}
			// Scrollbars can't be focused. The keyboard scrolls by moving between
			// bytes, which screen readers follow, so they're only for pointers.
			aria-hidden="true"
		>
			<div
				className={style.handle}
				style={
					handle && {
						// We use transform rather than top/height here since it's cheaper to rerender.
						transform: isVertical
							? `translateY(${handle.start}px) scaleY(${handle.size / rest.size})`
							: `translateX(${handle.start}px) scaleX(${handle.size / rest.size})`,
					}
				}
			/>
		</div>
	);
};
