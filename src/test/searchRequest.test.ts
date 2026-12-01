/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDocumentEditOp, HexDocumentModel } from "../../shared/hexDocumentModel";
import { SearchResult, SearchResultsWithProgress } from "../../shared/protocol";
import { HexDocument } from "../hexDocument";
import { ISearchRequest, LiteralSearchRequest, RegexSearchRequest } from "../searchRequest";
import { getTestFileAccessor } from "./util";

describe("searchRequest", () => {
	const testContent = `Esse in aliqua minim magna dolor tempor eiusmod exercitation ullamco veniam nisi ipsum cillum commodo. Velit ad aliquip dolor sint anim consequat. Excepteur culpa non adipisicing elit tempor laborum tempor qui. Do esse dolore incididunt consequat non excepteur fugiat fugiat veniam deserunt ut pariatur eiusmod. Deserunt irure qui cupidatat laboris.

Irure nulla nulla consequat reprehenderit nisi nulla consequat dolor. Ad consectetur cillum consectetur ea. Reprehenderit esse in in anim mollit laboris eiusmod. Pariatur enim ipsum dolor eiusmod laboris mollit aliqua ullamco laborum fugiat non et. Officia adipisicing duis id sit aliqua et et occaecat. Commodo Lorem laborum aliquip officia ex quis elit elit do qui consectetur dolore.

Lorem ad ullamco ad deserunt voluptate ullamco et in commodo et exercitation duis nisi. Reprehenderit deserunt deserunt eiusmod velit mollit cillum pariatur Lorem exercitation laboris non. Ad eiusmod mollit reprehenderit amet ex elit deserunt cupidatat ullamco ullamco consectetur elit. Laboris duis cupidatat ipsum id anim occaecat pariatur.`;

	const expectMatches = async (req: ISearchRequest, expected: SearchResult[]) => {
		let last: SearchResult[] | undefined;
		for await (const result of req.search()) {
			last = result.results.map(r => ({ from: r.from, to: r.to, previous: r.previous }));
		}

		if (!last) {
			throw new Error("no result");
		}

		const process = (results: SearchResult[]) =>
			results
				.sort((a, b) => a.from - b.from)
				.map(r => ({ ...r, previous: new TextDecoder().decode(r.previous) }));

		expect(process(last)).to.deep.equal(process(expected));
	};

	const testNeedle = "laboris";
	const testNeedleBytes = new TextEncoder().encode(testNeedle);
	const expectedForTestNeedle: SearchResult[] = [
		{ from: 341, previous: testNeedleBytes, to: 348 },
		{ from: 496, previous: testNeedleBytes, to: 503 },
		{ from: 547, previous: testNeedleBytes, to: 554 },
		{ from: 915, previous: testNeedleBytes, to: 922 },
	];

	const makeDocument = async (content = testContent) =>
		new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new TextEncoder().encode(content)),
				supportsLengthChanges: false,
				isFiniteSize: true,
			}),
			false,
			0,
		);

	it("searches for literal", async () => {
		const doc = await makeDocument();
		await expectMatches(
			new LiteralSearchRequest(doc, { literal: [testNeedleBytes] }, true, undefined),
			expectedForTestNeedle,
		);
	});

	it("searches for literal in an edited document", async () => {
		const doc = await makeDocument();
		const editedExpectedForTestNeedle = [
			...expectedForTestNeedle,
			{ from: 1026, previous: new TextEncoder().encode("Laboris"), to: 1033 },
			{ from: 1081, previous: new TextEncoder().encode("Laboris"), to: 1088 },
			{ from: 1088, previous: new TextEncoder().encode("Laboris"), to: 1095 },
			{ from: 1095, previous: new TextEncoder().encode("Laboris"), to: 1102 },
		];
		doc.makeEdits(
			new Array(3).fill({
				op: HexDocumentEditOp.Insert,
				offset: testContent.length,
				value: new TextEncoder().encode("Laboris"),
			}),
		);
		await expectMatches(
			new LiteralSearchRequest(doc, { literal: [testNeedleBytes] }, false, undefined),
			editedExpectedForTestNeedle,
		);
		await doc.save();
		await expectMatches(
			new LiteralSearchRequest(doc, { literal: [testNeedleBytes] }, false, undefined),
			editedExpectedForTestNeedle,
		);
	});

	it("searches for literal case insensitive", async () => {
		const doc = await makeDocument();
		await expectMatches(
			new LiteralSearchRequest(doc, { literal: [testNeedleBytes] }, false, undefined),
			[
				...expectedForTestNeedle,
				{ from: 1026, previous: new TextEncoder().encode("Laboris"), to: 1033 },
			],
		);
	});

	it("searches for regex", async () => {
		const doc = await makeDocument();
		await expectMatches(
			new RegexSearchRequest(doc, { re: testNeedle }, true, undefined),
			expectedForTestNeedle,
		);
	});

	it("searches for regex case insensitive", async () => {
		const doc = await makeDocument();
		await expectMatches(new RegexSearchRequest(doc, { re: testNeedle }, false, undefined), [
			...expectedForTestNeedle,
			{ from: 1026, previous: new TextEncoder().encode("Laboris"), to: 1033 },
		]);
	});

	describe("streaming", () => {
		const enc = (str: string) => new TextEncoder().encode(str);

		/** Document that yields the given chunks, calling `after` once each one is consumed. */
		const chunkedDocument = (chunks: string[], after?: (index: number) => void) =>
			({
				size: async () => chunks.reduce((n, c) => n + c.length, 0),
				readWithUnsavedEdits: async function* () {
					for (let i = 0; i < chunks.length; i++) {
						yield enc(chunks[i]);
						after?.(i);
					}
				},
			}) as unknown as HexDocument;

		const collect = async (req: ISearchRequest) => {
			const results: { from: number; to: number; text: string }[] = [];
			let final: SearchResultsWithProgress | undefined;
			for await (const r of req.search()) {
				results.push(
					...r.results.map(x => ({
						from: x.from,
						to: x.to,
						text: new TextDecoder().decode(x.previous),
					})),
				);
				final = r;
			}
			return { results, final: final! };
		};

		it("finds literals split across chunks", async () => {
			const doc = chunkedDocument(["xxlab", "o", "risyy laboris"]);
			const { results, final } = await collect(
				new LiteralSearchRequest(doc, { literal: [enc("laboris")] }, true, undefined),
			);
			expect(results).to.deep.equal([
				{ from: 2, to: 9, text: "laboris" },
				{ from: 12, to: 19, text: "laboris" },
			]);
			expect(final.progress).to.equal(1);
			expect(final.capped).to.equal(false);
		});

		it("supports wildcards in literal queries", async () => {
			const doc = chunkedDocument(["labXris labYYris laZris"]);
			const { results } = await collect(
				new LiteralSearchRequest(doc, { literal: [enc("lab"), "*", enc("ris")] }, true, undefined),
			);
			expect(results).to.deep.equal([{ from: 0, to: 7, text: "labXris" }]);
		});

		it("caps literal results", async () => {
			const doc = chunkedDocument(["ab ab ab", " ab ab"]);
			const { results, final } = await collect(
				new LiteralSearchRequest(doc, { literal: [enc("ab")] }, true, 2),
			);
			expect(results.map(r => r.from)).to.deep.equal([0, 3]);
			expect(final.capped).to.equal(true);
		});

		it("stops a literal search when cancelled", async () => {
			let req: ISearchRequest | undefined = undefined;
			const doc = chunkedDocument(["ab ab", " ab ab", " ab"], i => i === 0 && req!.dispose());
			req = new LiteralSearchRequest(doc, { literal: [enc("ab")] }, true, undefined);
			const { results, final } = await collect(req);
			expect(results.map(r => r.from)).to.deep.equal([0, 3]);
			expect(final.progress).to.equal(1);
		});

		it("finds regex matches split across chunks", async () => {
			const doc = chunkedDocument(["xx lab", "or", "is yy"]);
			const { results } = await collect(
				new RegexSearchRequest(doc, { re: "lab.ris" }, true, undefined),
			);
			expect(results).to.deep.equal([{ from: 3, to: 10, text: "laboris" }]);
		});

		it("keeps regex offsets correct once the search window slides", async () => {
			const filler = "x".repeat(9000);
			const doc = chunkedDocument([filler + "foo", filler, "foo" + filler + "FOO"]);
			const { results } = await collect(
				new RegexSearchRequest(doc, { re: "fo+" }, false, undefined),
			);
			expect(results).to.deep.equal([
				{ from: 9000, to: 9003, text: "foo" },
				{ from: 18003, to: 18006, text: "foo" },
				{ from: 27006, to: 27009, text: "FOO" },
			]);
		});

		it("caps and cancels regex searches", async () => {
			const capped = await collect(
				new RegexSearchRequest(chunkedDocument(["a1 a2 a3"]), { re: "a\\d" }, true, 2),
			);
			expect(capped.results.map(r => r.text)).to.deep.equal(["a1", "a2"]);
			expect(capped.final.capped).to.equal(true);

			let req: ISearchRequest | undefined = undefined;
			const doc = chunkedDocument(["a1 ", "a2 ", "a3"], i => i === 0 && req!.dispose());
			req = new RegexSearchRequest(doc, { re: "a\\d" }, true, undefined);
			const cancelled = await collect(req);
			expect(cancelled.results.map(r => r.text)).to.deep.equal(["a1"]);
		});
	});

	const makeBinaryDocument = async (content: number[]) =>
		new HexDocument(
			new HexDocumentModel({
				accessor: await getTestFileAccessor(new Uint8Array(content)),
				supportsLengthChanges: false,
				isFiniteSize: true,
			}),
			false,
			0,
		);

	const collectResults = async (req: ISearchRequest) => {
		const results: SearchResult[] = [];
		for await (const progress of req.search()) {
			results.push(...progress.results);
		}
		return results.map(r => ({ from: r.from, to: r.to, previous: [...r.previous] }));
	};

	it("reports the matched bytes for regex matches containing non-ASCII bytes", async () => {
		const doc = await makeBinaryDocument([0x61, 0x62, 0xe9, 0x80, 0x63, 0x64]);
		expect(
			await collectResults(new RegexSearchRequest(doc, { re: "b..c" }, true, undefined)),
		).to.deep.equal([{ from: 1, to: 5, previous: [0x62, 0xe9, 0x80, 0x63] }]);
	});

	it("only folds ASCII letters in case insensitive literal search", async () => {
		// 0xDF ("ß" in latin1) upper-cases to "SS"; 0xE3/0xC3 are distinct UTF-8 lead bytes
		const doc = await makeBinaryDocument([0x73, 0xdf, 0x53, 0xe3, 0xc3, 0xff]);
		const search = (needle: number[]) =>
			collectResults(
				new LiteralSearchRequest(doc, { literal: [new Uint8Array(needle)] }, false, undefined),
			);

		expect((await search([0x73])).map(r => r.from)).to.deep.equal([0, 2]);
		expect((await search([0xc3])).map(r => r.from)).to.deep.equal([4]);
		expect((await search([0xff])).map(r => r.from)).to.deep.equal([5]);
	});
});
