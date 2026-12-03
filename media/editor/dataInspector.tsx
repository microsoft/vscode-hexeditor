import { useAtomValue } from "jotai";
import React, { useEffect, useMemo, useState } from "react";
import { dataInspectorLookahead, Endianness } from "../../shared/protocol";
import { FocusedElement, getDataCellElement, useDisplayContext } from "./dataDisplayContext";
import _style from "./dataInspector.css";
import { inspectableTypes } from "./dataInspectorProperties";
import { useFileBytes, usePersistedState } from "./hooks";
import * as select from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsTooltipPopover } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

/** Component that shows a data inspector when bytes are hovered. */
export const DataInspectorHover: React.FC = () => {
	const ctx = useDisplayContext();
	const [inspected, setInspected] = useState<FocusedElement>();
	const anchor = useMemo(() => inspected && getDataCellElement(inspected), [inspected]);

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

	return (
		<VsTooltipPopover anchor={anchor} hide={() => setInspected(undefined)} visible={true}>
			<InspectorContents columns={4} offset={inspected.byte} />
		</VsTooltipPopover>
	);
};

/** Data inspector view shown to the right hand side of the hex editor. */
export const DataInspectorAside: React.FC<{ onInspecting?(isInspecting: boolean): void }> = ({
	onInspecting,
}) => {
	const ctx = useDisplayContext();
	const [inspected, setInspected] = useState<FocusedElement | undefined>(ctx.focusedElement);

	useEffect(() => {
		const disposable = ctx.onDidFocus(focused => {
			if (!inspected) {
				onInspecting?.(true);
			}
			if (focused) {
				setInspected(focused);
			}
		});
		return () => disposable.dispose();
	}, []);

	if (!inspected) {
		return null;
	}

	return <InspectorContents columns={2} offset={inspected.byte} />;
};

/** Inner contents of the data inspector, reused between the hover and aside inspector views. */
const InspectorContents: React.FC<{
	offset: number;
	columns: number;
}> = ({ offset, columns }) => {
	const defaultEndianness = useAtomValue(select.editorSettings).defaultEndianness;
	const [endianness, setEndianness] = usePersistedState("endianness", defaultEndianness);
	// In the diff view, decode the bytes of the file that follow the inspected
	// byte, rather than the padding displayed between them.
	const map = useAtomValue(select.displayOffsets);
	const isPadding = map.isPadding(offset);
	const target = useFileBytes(
		map.toFile(offset),
		dataInspectorLookahead,
		map.hasPadding ? select.filePages : select.editedDataPages,
	);
	if (target === undefined && !isPadding) {
		return <>{strings.loadingDotDotDot}</>;
	}

	const dv = target && new DataView(target.buffer);
	const le = endianness === Endianness.Little;

	return (
		<>
			<dl className={style.types} style={{ gridTemplateColumns: "max-content ".repeat(columns) }}>
				{inspectableTypes.map(({ label, convert, minBytes }) => (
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
