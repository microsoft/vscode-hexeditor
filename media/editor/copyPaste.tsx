// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license

import { useAtomValue } from "jotai";
import React, { useCallback, useMemo, useState } from "react";
import {
	canDecodePaste,
	decodePaste,
	getDefaultPasteEncoding,
	PasteEncoding,
	pasteEncodingLabel,
	pasteEncodings,
} from "../../shared/pasteEncoding";
import { MessageType, PasteMode } from "../../shared/protocol";
import _style from "./copyPaste.css";
import { useUniqueId } from "./hooks";
import { copyType as copyTypeAtom, messageHandler } from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsButton, VsWidgetPopover } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

const EncodingOption: React.FC<{
	value: PasteEncoding;
	enabled: boolean;
	checked: boolean;
	onChecked: (encoding: PasteEncoding) => void;
}> = ({ value, enabled, checked, onChecked }) => {
	const id = useUniqueId();
	return (
		<div className={style.radioContainer}>
			<input
				id={id}
				type="radio"
				name="encoding"
				disabled={!enabled}
				value={value}
				checked={checked}
				onChange={evt => {
					if (evt.target.checked) {
						onChecked(value);
					}
				}}
			/>
			<label htmlFor={id}>{pasteEncodingLabel[value]}</label>
		</div>
	);
};

const InsertionOption: React.FC<{
	value: PasteMode;
	label: string;
	checked: boolean;
	onChecked: (encoding: PasteMode) => void;
}> = ({ value, label, checked, onChecked }) => {
	const id = useUniqueId();
	return (
		<div className={style.radioContainer}>
			<input
				id={id}
				type="radio"
				name="insertMode"
				value={value}
				checked={checked}
				onChange={evt => {
					if (evt.target.checked) {
						onChecked(value);
					}
				}}
			/>
			<label htmlFor={id}>{label}</label>
		</div>
	);
};

export interface PasteContext {
	target: HTMLElement;
	data: string;
	offset: number;
	/** Whether the text is pasted into the decoded text rather than the bytes. */
	intoDecodedText: boolean;
}

export const PastePopup: React.FC<{
	context?: PasteContext;
	hide: () => void;
}> = ({ context, hide }) => {
	const copyType = useAtomValue(copyTypeAtom);
	const [encoding, setEncoding] = useState(PasteEncoding.Utf8);
	const [mode, setMode] = useState(PasteMode.Replace);

	// Start each paste with the encoding that most likely matches the text.
	const [previousContext, setPreviousContext] = useState(context);
	if (context !== previousContext) {
		setPreviousContext(context);
		if (context) {
			setEncoding(getDefaultPasteEncoding(context.data, context.intoDecodedText, copyType));
		}
	}

	const decoded: Uint8Array | Error = useMemo(() => {
		try {
			return context ? decodePaste[encoding](context.data) : new Uint8Array();
		} catch (e) {
			return e as Error;
		}
	}, [context, encoding]);

	const decodedValid = decoded instanceof Uint8Array;
	const encodingLabelId = useUniqueId("paste-encoding-");
	const modeLabelId = useUniqueId("paste-mode-");

	const doReplace = useCallback(() => {
		if (decoded instanceof Uint8Array && context) {
			messageHandler.sendEvent({
				type: MessageType.DoPaste,
				data: decoded,
				mode,
				offset: context.offset,
			});
			hide();
		}
	}, [decoded, mode, hide, context?.offset]);

	return (
		<VsWidgetPopover
			anchor={context?.target || null}
			hide={hide}
			visible={!!context}
			aria-label={strings.pasteAs}
		>
			<div className={style.radioList} role="radiogroup" aria-labelledby={encodingLabelId}>
				<span id={encodingLabelId}>{strings.pasteAs}:</span>
				{pasteEncodings.map(e => (
					<EncodingOption
						key={e}
						value={e}
						enabled={canDecodePaste[e](context?.data || "")}
						checked={e === encoding}
						onChecked={setEncoding}
					/>
				))}
			</div>
			<div className={style.radioList} role="radiogroup" aria-labelledby={modeLabelId}>
				<span id={modeLabelId}>{strings.pasteMode}:</span>
				<InsertionOption
					label={strings.replace}
					checked={mode == PasteMode.Replace}
					value={PasteMode.Replace}
					onChecked={setMode}
				/>
				<InsertionOption
					label={strings.insert}
					checked={mode == PasteMode.Insert}
					value={PasteMode.Insert}
					onChecked={setMode}
				/>
			</div>
			<div className={style.buttonWrap}>
				<VsButton disabled={!decodedValid} onClick={doReplace}>
					{decodedValid ? (
						<>
							{mode === PasteMode.Replace ? strings.replace : strings.insert} {decoded.length}{" "}
							{strings.bytes}
						</>
					) : (
						strings.encodingError
					)}
				</VsButton>
			</div>
		</VsWidgetPopover>
	);
};
