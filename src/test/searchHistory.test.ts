/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import {
	IHistoryPosition,
	addToHistory,
	navigateHistory,
} from "../../media/editor/searchHistory";

describe("searchHistory", () => {
	describe("addToHistory", () => {
		it("adds the entry as the newest one", () => {
			expect(addToHistory(["a", "b"], "c")).to.deep.equal(["a", "b", "c"]);
		});

		it("moves an entry that's already in the history instead of repeating it", () => {
			expect(addToHistory(["a", "b", "c"], "a")).to.deep.equal(["b", "c", "a"]);
		});

		it("returns the same history if the entry is empty or already the newest", () => {
			const history = ["a", "b"];
			expect(addToHistory(history, "")).to.equal(history);
			expect(addToHistory(history, "b")).to.equal(history);
		});

		it("drops the oldest entries beyond the maximum length", () => {
			expect(addToHistory(["a", "b", "c"], "d", 3)).to.deep.equal(["b", "c", "d"]);
		});
	});

	describe("navigateHistory", () => {
		/** Presses Up (-1) and Down (1) from the typed value, returning the values shown. */
		const press = (history: string[], typed: string, ...directions: (-1 | 1)[]) => {
			let position: IHistoryPosition | undefined;
			let value = typed;
			const shown: string[] = [];
			for (const direction of directions) {
				const next = navigateHistory(history, position, value, direction);
				if (next) {
					({ value, position } = next);
				}
				shown.push(value);
			}
			return shown;
		};

		it("goes to older entries with Up and stops at the oldest", () => {
			expect(press(["a", "b", "c"], "x", -1, -1, -1, -1)).to.deep.equal(["c", "b", "a", "a"]);
		});

		it("goes to newer entries with Down, then back to what was typed", () => {
			expect(press(["a", "b", "c"], "x", -1, -1, 1, 1, 1)).to.deep.equal([
				"c",
				"b",
				"c",
				"x",
				"x",
			]);
		});

		it("does nothing with Down when not going through the history", () => {
			expect(navigateHistory(["a"], undefined, "x", 1)).to.equal(undefined);
		});

		it("does nothing without a history", () => {
			expect(navigateHistory([], undefined, "x", -1)).to.equal(undefined);
		});

		it("skips the newest entry when it's what was typed", () => {
			expect(press(["a", "b", "c"], "c", -1, -1, 1, 1)).to.deep.equal(["b", "a", "b", "c"]);
		});

		it("keeps what was typed while going through the history", () => {
			const first = navigateHistory(["a", "b"], undefined, "draft", -1)!;
			expect(first).to.deep.equal({ value: "b", position: { index: 1, draft: "draft" } });
			const back = navigateHistory(["a", "b"], first.position, first.value, 1);
			expect(back).to.deep.equal({ value: "draft", position: undefined });
		});
	});
});
