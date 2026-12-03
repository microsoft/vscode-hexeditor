import SettingsGearIcon from "@vscode/codicons/src/icons/settings-gear.svg";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import React, { useState } from "react";
import { bytesPerGroupChoices, maxColumnWidth } from "../../shared/protocol";
import _style from "./settings.css";
import * as select from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsIconButton, VsSelect, VsTextField, VsWidgetPopover } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

export const SettingsGear: React.FC = () => {
	const [isOpen, setIsOpen] = useState(false);
	const [anchor, setAnchor] = useState<Element | null>(null);

	return (
		<>
			<VsIconButton
				title={strings.openSettings}
				className={style.gear}
				onClick={() => setIsOpen(!isOpen)}
				ref={setAnchor}
			>
				<SettingsGearIcon />
			</VsIconButton>
			<VsWidgetPopover anchor={anchor} hide={() => setIsOpen(false)} visible={isOpen}>
				<SettingsContent />
			</VsWidgetPopover>
		</>
	);
};

const SettingsContent: React.FC = () => (
	<div className={style.content}>
		<TextCheckbox />
		<ColumnWidth />
		<BytesPerGroup />
	</div>
);

const TextCheckbox: React.FC = () => {
	const [settings, updateSettings] = useAtom(select.editorSettings);

	return (
		<>
			<label htmlFor="text-checkbox">{strings.showDecodedText}</label>
			<input
				type="checkbox"
				id="text-checkbox"
				checked={settings.showDecodedText}
				onChange={evt => updateSettings(s => ({ ...s, showDecodedText: evt.target.checked }))}
			/>
		</>
	);
};

const ColumnWidth: React.FC = () => {
	const [settings, updateSettings] = useAtom(select.editorSettings);

	const updateColumnWidth = (evt: React.ChangeEvent<HTMLInputElement>) => {
		updateSettings(s => {
			const colWidth = isNaN(evt.target.valueAsNumber) ? 1 : Math.max(evt.target.valueAsNumber, 1);
			const newSetting = { ...s, columnWidth: Math.min(colWidth, maxColumnWidth) };
			return newSetting;
		});
	};

	return (
		<>
			<label htmlFor="column-width">{strings.bytesPerRow}</label>
			<VsTextField
				type="number"
				id="column-width"
				value={settings.columnWidth}
				min={1}
				max={maxColumnWidth}
				style={{ width: 40 }}
				onChange={updateColumnWidth}
			/>
		</>
	);
};

const BytesPerGroup: React.FC = () => {
	const updateSettings = useSetAtom(select.editorSettings);
	const bytesPerGroup = useAtomValue(select.bytesPerGroup);

	return (
		<>
			<label htmlFor="bytes-per-group">{strings.bytesPerGroup}</label>
			<VsSelect
				id="bytes-per-group"
				value={bytesPerGroup}
				onChange={evt => updateSettings(s => ({ ...s, bytesPerGroup: Number(evt.target.value) }))}
			>
				{bytesPerGroupChoices.map(n => (
					<option key={n} value={n}>
						{n}
					</option>
				))}
			</VsSelect>
		</>
	);
};
