import React, { useRef, useState } from "react";
import { useSize } from "./hooks";
import {
	getScrollbarHandle,
	getScrollPositionForHandle,
	getWheelScrollDelta,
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
		/** Called with how far horizontal wheel input scrolls, in px. */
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

	const onWheel = (evt: React.WheelEvent) => {
		if (evt.defaultPrevented) {
			return;
		}

		const delta = getWheelScrollDelta(evt);
		if (delta.y) {
			onScroll(clampScroll(scrollTop + delta.y));
		}
		if (delta.x) {
			onHorizontalScroll?.(delta.x);
		}
	};

	return (
		<div ref={containerRef} className={clsx(style.container, className)} onWheel={onWheel}>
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
	// Set while the handle is dragged, to how far along the handle it was grabbed.
	const [grabOffset, setGrabOffset] = useState<number>();
	const handle = getScrollbarHandle(state);
	const isVertical = axis === "y";

	const getPointerOffset = (evt: React.PointerEvent) => {
		const rect = evt.currentTarget.getBoundingClientRect();
		return isVertical ? evt.clientY - rect.top : evt.clientX - rect.left;
	};

	const onPointerDown = (evt: React.PointerEvent) => {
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
		setGrabOffset(grab);
	};

	const onPointerMove = (evt: React.PointerEvent) => {
		if (grabOffset !== undefined) {
			onScroll(getScrollPositionForHandle(state, getPointerOffset(evt) - grabOffset));
		}
	};

	const endDrag = () => setGrabOffset(undefined);

	const thickness = isVertical ? getScrollDimensions().width : getScrollDimensions().height;
	return (
		<div
			className={clsx(
				style.scrollbar,
				isVertical ? style.vertical : style.horizontal,
				grabOffset !== undefined && style.dragging,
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
		>
			<div
				className={style.handle}
				role="scrollbar"
				aria-orientation={isVertical ? "vertical" : "horizontal"}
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
