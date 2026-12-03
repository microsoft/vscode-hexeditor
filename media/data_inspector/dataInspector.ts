// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { IDataInspectorStrings, placeholder1 } from "../../shared/strings";
import { getInspectableTypes, inspectableTypes } from "../editor/dataInspectorProperties";

declare const LOC_STRINGS: IDataInspectorStrings;

interface IInspectorRow {
	/** Grid items of the label and the input. */
	items: HTMLElement[];
	input: HTMLInputElement;
}

/** Gets (building if necessary) the note shown when inspecting a selection. */
const getSelectionNote = (() => {
	let note: HTMLElement | undefined;

	return () => {
		if (!note) {
			const container = document.querySelector("#data-inspector .grid-container") as HTMLElement;
			note = document.createElement("div");
			note.className = "selection-note";
			note.hidden = true;
			container.before(note);
		}

		return note;
	};
})();

/**
 * Gets (building if necessary) the rows for each inspectable type, in order.
 */
const getRows = (() => {
	let rows: IInspectorRow[] | undefined;

	return () => {
		if (rows) {
			return rows;
		}

		const container = document.querySelector("#data-inspector .grid-container") as HTMLElement;
		const existingChild = container.firstElementChild;
		rows = [];

		for (const { label } of inspectableTypes) {
			const labelGridItem = document.createElement("div");
			labelGridItem.className = "grid-item";
			const labelEl = labelGridItem.appendChild(document.createElement("label"));
			labelEl.htmlFor = `inspect-${label}`;
			labelEl.textContent = label;

			const inputGridItem = document.createElement("div");
			inputGridItem.className = "grid-item";
			const inputEl = inputGridItem.appendChild(document.createElement("input"));
			inputEl.id = `inspect-${label}`;
			inputEl.type = "text";
			inputEl.disabled = true;
			inputEl.readOnly = true;
			inputEl.autocomplete = "off";
			inputEl.spellcheck = false;

			container.insertBefore(labelGridItem, existingChild);
			container.insertBefore(inputGridItem, existingChild);
			rows.push({ items: [labelGridItem, inputGridItem], input: inputEl });
		}

		return rows;
	};
})();

/**
 * Shows the note when inspecting a selection, and only the rows of the types
 * that are shown, which are those that fit within a selection.
 */
const showInspected = (selected: number | undefined) => {
	const note = getSelectionNote();
	note.hidden = selected === undefined;
	note.textContent =
		selected === undefined
			? ""
			: LOC_STRINGS.bytesSelected.replace(placeholder1, new Intl.NumberFormat().format(selected));

	const shown = new Set(getInspectableTypes(selected));
	getRows().forEach((row, i) => {
		for (const item of row.items) {
			item.hidden = !shown.has(inspectableTypes[i]);
		}
	});
};

/**
 * @description Builds input elemenets and labels for the data inspector.
 */
export const buildDataInspectorUi = () => {
	getSelectionNote();
	getRows();
};

/**
 * @description Clears the data inspector back to its default state
 */
export function clearDataInspector(): void {
	showInspected(undefined);
	for (const { input } of getRows()) {
		input.disabled = true;
		input.value = "";
	}
}

/**
 * @description Giving an ArrayBuffer object and what endianness, populates the data inspector
 * @param {ByteData} arrayBuffer The ArrayBuffer object to represent on the data inspector
 * @param {boolean} littleEndian Wether the data inspector is in littleEndian or bigEndian mode
 * @param selected Number of selected bytes that are inspected, if inspecting a selection
 */
export function populateDataInspector(
	arrayBuffer: ArrayBuffer,
	littleEndian: boolean,
	selected?: number,
): void {
	const dv = new DataView(arrayBuffer);
	showInspected(selected);
	const rows = getRows();
	for (let i = 0; i < rows.length; i++) {
		const element = rows[i].input;
		const { convert, minBytes } = inspectableTypes[i];
		if (dv.byteLength < minBytes) {
			element.disabled = true;
			element.value = LOC_STRINGS.endOfFile;
		} else {
			element.disabled = false;
			element.value = convert(dv, littleEndian);
		}
	}
}

// This is bound to the on change event for the select which decides to render big or little endian
/**
 * @description Handles when the user changes the dropdown for whether they want little or big endianness
 * @param {ByteData} arrayBuffer The ArrayBuffer object to represent on the data inspector
 */
export function changeEndianness(arrayBuffer: ArrayBuffer, selected?: number): void {
	const littleEndian =
		(document.getElementById("endianness") as HTMLInputElement).value === "little";
	populateDataInspector(arrayBuffer, littleEndian, selected);
}
