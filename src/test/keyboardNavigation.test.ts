/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { getNavigationDelta, INavigationState } from "../../media/editor/keyboardNavigation";

describe("getNavigationDelta", () => {
	const state = (byte: number, overrides: Partial<INavigationState> = {}): INavigationState => ({
		byte,
		columnWidth: 16,
		displayedBytes: 160,
		fileSize: 100,
		isMac: true,
		...overrides,
	});
	const key = (key: string, modifiers: { metaKey?: boolean; altKey?: boolean } = {}) => ({
		key,
		metaKey: false,
		altKey: false,
		...modifiers,
	});
	const target = (e: ReturnType<typeof key>, s: INavigationState) =>
		s.byte + getNavigationDelta(e, s);

	it("moves to the start and end of the row with Cmd+Left/Right on macOS", () => {
		expect(target(key("ArrowLeft", { metaKey: true }), state(20))).to.equal(16);
		expect(target(key("ArrowRight", { metaKey: true }), state(20))).to.equal(31);
	});

	it("stops at the last byte when the row is the last, partial row", () => {
		expect(target(key("ArrowRight", { metaKey: true }), state(97))).to.equal(99);
	});

	it("moves to the start and end of the file with Cmd+Up/Down on macOS", () => {
		expect(target(key("ArrowUp", { metaKey: true }), state(50))).to.equal(0);
		expect(target(key("ArrowDown", { metaKey: true }), state(50))).to.equal(99);
	});

	it("moves a page with Cmd+Down when the file size is unknown", () => {
		const s = state(50, { fileSize: undefined });
		expect(target(key("ArrowDown", { metaKey: true }), s)).to.equal(210);
	});

	it("keeps plain arrow movement when the meta key is used off macOS", () => {
		const s = state(20, { isMac: false });
		expect(target(key("ArrowRight", { metaKey: true }), s)).to.equal(21);
		expect(target(key("ArrowDown", { metaKey: true }), s)).to.equal(36);
	});

	it("moves eight times as far with Alt", () => {
		expect(target(key("ArrowRight", { altKey: true }), state(20))).to.equal(28);
		expect(target(key("ArrowUp", { altKey: true }), state(200))).to.equal(72);
	});
});
