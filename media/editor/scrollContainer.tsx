import { useAtom, useAtomValue, useSetAtom } from "jotai";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Range } from "../../shared/util/range";
import { DataDisplay } from "./dataDisplay";
import _style from "./scrollContainer.css";
import * as select from "./state";
import { throwOnUndefinedAccessInDev } from "./util";
import { ScrollBar, VirtualScrollContainer } from "./virtualScrollContainer";

const style = throwOnUndefinedAccessInDev(_style);

/**
 * "Overscroll" of data that the hex editor will try to load. For example, if
 * this is set to 2, then two additional window heights of data will be loaded
 * before and after the currently displayed data.
 */
const loadThreshold = 0.5;

export const ScrollContainer: React.FC = () => {
	const dimension = useAtomValue(select.dimensions);
	const columnWidth = useAtomValue(select.columnWidth);
	const fileSize = useAtomValue(select.fileSize);
	const { scrollBeyondLastLine } = useAtomValue(select.codeSettings);
	const [bounds, setBounds] = useAtom(select.scrollBounds);
	const [offset, setOffset] = useAtom(select.offset);
	const setScrollLeft = useSetAtom(select.scrollLeft);

	const [scrollTop, setScrollTop] = useState(0);

	const expandBoundsToContain = useCallback(
		(newOffset: number) => {
			const windowSize = select.getDisplayedBytes(dimension, columnWidth);

			// Expand the scroll bounds if the new position is too close to the
			// start or end of the selection, based on the loadThreshold.
			setBounds(old => {
				if (newOffset - old.start < windowSize * loadThreshold && old.start > 0) {
					return new Range(Math.max(0, old.start - windowSize), old.end);
				} else if (old.end - newOffset < windowSize * (1 + loadThreshold)) {
					return new Range(old.start, Math.min(fileSize ?? Infinity, old.end + windowSize));
				} else {
					return old;
				}
			});
		},
		[dimension, columnWidth, fileSize],
	);

	useEffect(() => {
		// Scrolling already moved to the offset, but offsets set elsewhere, such
		// as by the other side of the diff view, must be scrolled to.
		const newScrollTop = dimension.rowPxHeight * (offset / columnWidth);
		if (newScrollTop === scrollTop) {
			return;
		}

		expandBoundsToContain(offset);
		setScrollTop(newScrollTop);
	}, [offset]);

	// If scrolling slowly, an individual scroll event might not be able to move
	// to a new offset. This stores the "unused" scroll amount.
	const accumulatedScroll = useRef(0);

	const onScroll = useCallback(
		(scrollTop: number) => {
			// On scroll, figure out the offset displayed at the new position.
			scrollTop += accumulatedScroll.current;
			const rowNumber = Math.floor(scrollTop / dimension.rowPxHeight);
			accumulatedScroll.current = scrollTop - rowNumber * dimension.rowPxHeight;
			const newOffset = rowNumber * columnWidth;
			const newScrollTop = rowNumber * dimension.rowPxHeight;
			setOffset(newOffset);
			expandBoundsToContain(newOffset);
			setScrollTop(newScrollTop);
		},
		[dimension, columnWidth, expandBoundsToContain],
	);

	const onHorizontalScroll = useCallback((delta: number) => setScrollLeft(l => l + delta), []);

	const extraScroll = scrollBeyondLastLine ? dimension.height / 2 : 0;

	return (
		<VirtualScrollContainer
			className={style.wrapper}
			scrollTop={scrollTop}
			scrollStart={dimension.rowPxHeight * (bounds.start / columnWidth)}
			scrollEnd={dimension.rowPxHeight * (Math.ceil(bounds.end / columnWidth) + 1) + extraScroll}
			onScroll={onScroll}
			onHorizontalScroll={onHorizontalScroll}
		>
			<DataDisplay />
		</VirtualScrollContainer>
	);
};

/**
 * Scrolls the header and rows horizontally together when they're wider than
 * the window. They're offset by the `--scroll-left` property this sets, so a
 * single style change moves both and they can't get out of line.
 */
export const HorizontalScrollContainer: React.FC<
	React.PropsWithChildren<{ className?: string; style?: React.CSSProperties }>
> = ({ className, style: containerStyle, children }) => {
	const [scrollLeft, setScrollLeft] = useAtom(select.scrollLeft);
	const maxScrollLeft = useAtomValue(select.maxScrollLeft);
	const columnsWidth = useAtomValue(select.columnsWidth);
	const visibleWidth = useAtomValue(select.visibleColumnsWidth);
	const gutterWidth = useAtomValue(select.addressGutterWidth);

	// The position read is always in range, but store it too so it doesn't jump
	// back when the content grows again after shrinking.
	useEffect(() => setScrollLeft(l => l), [maxScrollLeft]);

	return (
		<div
			className={className}
			style={
				{ ...containerStyle, "--scroll-left": `${Math.round(scrollLeft)}px` } as React.CSSProperties
			}
		>
			{children}
			{maxScrollLeft > 0 && (
				// Like in the text editor, the scrollbar is beside the address gutter, since only the rest scrolls.
				<ScrollBar
					axis="x"
					style={{ marginLeft: gutterWidth }}
					size={Math.max(0, visibleWidth - gutterWidth)}
					scrollStart={0}
					scrollEnd={columnsWidth - gutterWidth}
					position={scrollLeft}
					onScroll={setScrollLeft}
				/>
			)}
		</div>
	);
};
