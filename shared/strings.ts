/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

export interface ILocalizedStrings {
	pasteAs: string;
	pasteMode: string;
	replace: string;
	insert: string;
	bytes: string;
	encodingError: string;
	decodedText: string;
	loadingUpper: string;
	loadingDotDotDot: string;
	littleEndian: string;
	onlyHexChars: string;
	onlyHexCharsAndPlaceholders: string;
	toggleReplace: string;
	findBytes: string;
	findText: string;
	regexSearch: string;
	searchInBinaryMode: string;
	caseSensitive: string;
	cancelSearch: string;
	previousMatch: string;
	nextMatch: string;
	historyHint: string;
	closeWidget: string;
	replaceSelectedMatch: string;
	replaceAllMatches: string;
	resultOverflow: string;
	resultCount: string;
	foundNResults: string;
	noResults: string;
	openLargeFileWarning: string;
	openAnyways: string;
	readonlyWarning: string;
	openSettings: string;
	showDecodedText: string;
	bytesPerRow: string;
	byteColors: string;
	byteColorsNone: string;
	byteColorsDimZeros: string;
	byteColorsCategories: string;
	byteColorsRainbow: string;
	renderControlCharacters: string;
	decodedTextEncoding: string;
	bytesPerGroup: string;
	close: string;
	dataInspector: string;
	endOfFile: string;
	bytesSelected: string;
	hexEditor: string;
	insertMode: string;
	replaceMode: string;
	readonlyMode: string;
	byteCellLabel: string;
	appendCellLabel: string;
	paddingCellLabel: string;
	insertedCellLabel: string;
	removedCellLabel: string;
	spaceCharacter: string;
	nonPrintableCharacter: string;
	oneByte: string;
	byteCount: string;
	announceFirstDigit: string;
	announceInserted: string;
	announceReplaced: string;
	announceDeleted: string;
	announceCut: string;
	announcePasted: string;
	announceUndo: string;
	announceRedo: string;
	announceSelected: string;
	announceMatch: string;
	matchPosition: string;
	findReplace: string;
	settings: string;
}

export const placeholder1 = "%1%";
export const placeholder2 = "%2%";
export const placeholder3 = "%3%";

/** Localized strings for the sidebar data inspector webview. */
export interface IDataInspectorStrings {
	endOfFile: string;
	bytesSelected: string;
}
