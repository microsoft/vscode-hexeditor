import { useAtomValue } from "jotai";
import React, { useEffect, useMemo, useState } from "react";
import { dataInspectorLookahead, Endianness } from "../../shared/protocol";
import { placeholder1 } from "../../shared/strings";
import { Range } from "../../shared/util/range";
import { FocusedElement, getDataCellElement, useDisplayContext } from "./dataDisplayContext";
import _style from "./dataInspector.css";
import { getInspectableTypes } from "./dataInspectorProperties";
import { useFileBytes, usePersistedState } from "./hooks";
import * as select from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsTooltipPopover } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

/** Hook that returns the selection that the data inspector decodes, if any. */
const useInspectedSelection = (): Range | undefined => {
	const ctx = useDisplayContext();
	const [selection, setSelection] = useState(ctx.inspectedSelection);

	useEffect(() => {
		setSelection(ctx.inspectedSelection);
		const disposable = ctx.onDidChangeInspectedSelection(setSelection);
		return () => disposable.dispose();
	}, []);

	return selection;
};

/** Component that shows a data inspector when bytes are hovered. */
export const DataInspectorHover: React.FC = () => {
	const ctx = useDisplayContext();
	const [inspected, setInspected] = useState<FocusedElement>();
	const anchor = useMemo(() => inspected && getDataCellElement(inspected), [inspected]);
	const selection = useInspectedSelection();

	useEffect(() => {
		let hoverTimeout: NodeJS.Timeout | undefined;

		const disposable = ctx.onDidHover(target => {
			if (hoverTimeout) {
				clearTimeout(hoverTimeout);
				hoverTimeout = undefined;
			}
			// Padding in the diff view has no data to inspect.
			const isPadding = target && select.store.get(select.displayOffsets).isPadding(target.byte);
			if (target && !isPadding && ctx.isSelecting === undefined) {
				setInspected(undefined);
				hoverTimeout = setTimeout(() => setInspected(target), 500);
			}
		});

		return () => disposable.dispose();
	}, []);

	if (!inspected || !anchor) {
		return null;
	}

	// Hovering the selection inspects it, like the aside inspector does.
	const inspectsSelection = selection?.includes(inspected.byte);
	return (
		<VsTooltipPopover anchor={anchor} hide={() => setInspected(undefined)} visible={true}>
			<InspectorContents
				columns={4}
				offset={inspectsSelection ? selection!.start : inspected.byte}
				end={inspectsSelection ? selection!.end : undefined}
			/>
		</VsTooltipPopover>
	);
};

/** Data inspector view shown to the right hand side of the hex editor. */
export const DataInspectorAside: React.FC<{ onInspecting?(isInspecting: boolean): void }> = ({
	onInspecting,
}) => {
	const ctx = useDisplayContext();
	const [focused, setFocused] = useState<FocusedElement | undefined>(ctx.focusedElement);
	const selection = useInspectedSelection();

	useEffect(() => {
		const disposable = ctx.onDidFocus(element => {
			if (element) {
				setFocused(element);
			}
		});
		return () => disposable.dispose();
	}, []);

	const isInspecting = !!(selection || focused);
	useEffect(() => {
		if (isInspecting) {
			onInspecting?.(true);
		}
	}, [isInspecting]);

	if (selection) {
		return <InspectorContents columns={2} offset={selection.start} end={selection.end} />;
	}

	if (!focused) {
		return null;
	}

	return <InspectorContents columns={2} offset={focused.byte} />;
};

const selectedFormat = new Intl.NumberFormat();

/** Inner contents of the data inspector, reused between the hover and aside inspector views. */
const InspectorContents: React.FC<{
	/** Displayed offset of the inspected byte, or of the start of the inspected selection. */
	offset: number;
	/** Displayed offset of the end of the inspected selection, if inspecting one. */
	end?: number;
	columns: number;
}> = ({ offset, end, columns }) => {
	const defaultEndianness = useAtomValue(select.editorSettings).defaultEndianness;
	const [endianness, setEndianness] = usePersistedState("endianness", defaultEndianness);
	// In the diff view, decode the bytes of the file that follow the inspected
	// byte, rather than the padding displayed between them.
	const map = useAtomValue(select.displayOffsets);
	const isPadding = end === undefined && map.isPadding(offset);
	const fileOffset = map.toFile(offset);
	const selected = end === undefined ? undefined : map.toFile(end) - fileOffset;
	const target = useFileBytes(
		fileOffset,
		Math.min(selected ?? dataInspectorLookahead, dataInspectorLookahead),
		map.hasPadding ? select.filePages : select.editedDataPages,
	);
	if (target === undefined && !isPadding) {
		return <>{strings.loadingDotDotDot}</>;
	}

	const dv = target && new DataView(target.buffer);
	const le = endianness === Endianness.Little;

	return (
		<>
			{selected !== undefined && (
				<div className={style.selectionNote}>
					{strings.bytesSelected.replace(placeholder1, selectedFormat.format(selected))}
				</div>
			)}
			<dl className={style.types} style={{ gridTemplateColumns: "max-content ".repeat(columns) }}>
				{getInspectableTypes(selected).map(({ label, convert, minBytes }) => (
					<React.Fragment key={label}>
						<dt>{label}</dt>
						<dd>
							{/* Padding has no value, so its types are left empty. */}
							{isPadding || !target || !dv ? null : target.length < minBytes ? (
								<span style={{ opacity: 0.8 }}>{strings.endOfFile}</span>
							) : (
								convert(dv, le)
							)}
						</dd>
					</React.Fragment>
				))}
			</dl>
			<EndiannessToggle endianness={endianness} setEndianness={setEndianness} />
		</>
	);
};

/** Controlled checkbox that toggles between little and big endian. */
const EndiannessToggle: React.FC<{
	endianness: Endianness;
	setEndianness: (e: Endianness) => void;
}> = ({ endianness, setEndianness }) => (
	<div className={style.endiannessToggleContainer}>
		<input
			type="checkbox"
			id="endian-checkbox"
			checked={endianness === Endianness.Little}
			onChange={evt => setEndianness(evt.target.checked ? Endianness.Little : Endianness.Big)}
		/>
		<label htmlFor="endian-checkbox">{strings.littleEndian}</label>
	</div>
);
