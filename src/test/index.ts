/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import Mocha from "mocha";
import { testFiles } from "test-files:";

export async function run(): Promise<void> {
	const mocha = new Mocha({
		ui: "bdd",
		color: true,
		grep: process.env.MOCHA_GREP || undefined,
		forbidOnly: !!process.env.CI,
	});

	if (testFiles.length === 0) {
		throw new Error("No test files were found in src/test");
	}

	for (const { file, load } of testFiles) {
		const before = mocha.suite.total();
		mocha.suite.emit(Mocha.Suite.constants.EVENT_FILE_PRE_REQUIRE, global, file, mocha);
		await load();
		mocha.suite.emit(Mocha.Suite.constants.EVENT_FILE_REQUIRE, {}, file, mocha);
		mocha.suite.emit(Mocha.Suite.constants.EVENT_FILE_POST_REQUIRE, global, file, mocha);
		if (mocha.suite.total() === before) {
			throw new Error(`${file} did not register any tests`);
		}
	}

	return new Promise((c, e) => {
		mocha.run(failures => {
			if (failures > 0) {
				e(new Error(`${failures} tests failed.`));
			} else {
				c();
			}
		});
	});
}
