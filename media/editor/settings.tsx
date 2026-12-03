import SettingsGearIcon from "@vscode/codicons/src/icons/settings-gear.svg";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import React, { useState } from "react";
import { ByteColors, bytesPerGroupChoices, maxColumnWidth } from "../../shared/protocol";
import _style from "./settings.css";
import { decodedTextEncodings } from "./decodedText";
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
				aria-haspopup="dialog"
				aria-expanded={isOpen}
				ref={setAnchor}
			>
				<SettingsGearIcon />
			</VsIconButton>
			<VsWidgetPopover
				anchor={anchor}
				hide={() => setIsOpen(false)}
				visible={isOpen}
				aria-label={strings.settings}
			>
				<SettingsContent />
			</VsWidgetPopover>
		</>
	);
};

const SettingsContent: React.FC = () => (
	<div className={style.content}>
		<TextCheckbox />
		<EncodingSelect />
		<ColumnWidth />
		<BytesPerGroup />
		<ByteColorsSelect />
		<ControlCharactersCheckbox />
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

const byteColorsOptions: readonly [ByteColors, string][] = [
	[ByteColors.None, strings.byteColorsNone],
	[ByteColors.DimZeros, strings.byteColorsDimZeros],
	[ByteColors.Categories, strings.byteColorsCategories],
	[ByteColors.Rainbow, strings.byteColorsRainbow],
];

const ByteColorsSelect: React.FC = () => {
	const [settings, updateSettings] = useAtom(select.editorSettings);

	return (
		<>
			<label htmlFor="byte-colors">{strings.byteColors}</label>
			<VsSelect
				id="byte-colors"
				value={settings.byteColors ?? ByteColors.None}
				onChange={evt =>
					updateSettings(s => ({ ...s, byteColors: evt.target.value as ByteColors }))
				}
			>
				{byteColorsOptions.map(([value, label]) => (
					<option key={value} value={value}>
						{label}
					</option>
				))}
			</VsSelect>
		</>
	);
};

const ControlCharactersCheckbox: React.FC = () => {
	const [settings, updateSettings] = useAtom(select.editorSettings);

	return (
		<>
			<label htmlFor="control-characters-checkbox">{strings.renderControlCharacters}</label>
			<input
				type="checkbox"
				id="control-characters-checkbox"
				checked={!!settings.renderControlCharacters}
				onChange={evt =>
					updateSettings(s => ({ ...s, renderControlCharacters: evt.target.checked }))
				}
			/>
		</>
	);
};

const EncodingSelect: React.FC = () => {
	const updateSettings = useSetAtom(select.editorSettings);
	const encoding = useAtomValue(select.decodedTextEncoding);

	return (
		<>
			<label htmlFor="decoded-text-encoding">{strings.decodedTextEncoding}</label>
			<VsSelect
				id="decoded-text-encoding"
				value={encoding}
				onChange={evt => updateSettings(s => ({ ...s, decodedTextEncoding: evt.target.value }))}
			>
				{decodedTextEncodings.map(({ id, label }) => (
					<option key={id} value={id}>
						{label}
					</option>
				))}
			</VsSelect>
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
