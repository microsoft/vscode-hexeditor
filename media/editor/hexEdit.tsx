// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { Provider, useAtom, useAtomValue, useSetAtom } from "jotai";
import React, { Suspense, useLayoutEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { InspectorLocation } from "../../shared/protocol";
import { DataHeader } from "./dataDisplay";
import { DataDisplayContext, DisplayContext } from "./dataDisplayContext";
import { DataInspectorHover } from "./dataInspector";
import { FindWidget } from "./findWidget";
import _style from "./hexEdit.css";
import { useTheme } from "./hooks";
import { ReadonlyWarning } from "./readonlyWarning";
import { ScrollContainer } from "./scrollContainer";
import { SettingsGear } from "./settings";
import * as select from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsProgressIndicator } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

const Root: React.FC = () => {
	const setDimensions = useSetAtom(select.dimensions);
	const theme = useTheme();

	useLayoutEffect(() => {
		const applyDimensions = () =>
			setDimensions({
				width: window.innerWidth,
				height: window.innerHeight,
				rowPxHeight: parseInt(theme["editor-font-size"]) + 8,
			});

		window.addEventListener("resize", applyDimensions);
		applyDimensions();
		return () => window.removeEventListener("resize", applyDimensions);
	}, [theme]);

	return (
		<Suspense fallback={<VsProgressIndicator />}>
			<Editor />
		</Suspense>
	);
};

const Editor: React.FC = () => {
	const dimensions = useAtomValue(select.dimensions);
	const setEdit = useSetAtom(select.edits);
	const isReadonly = useAtomValue(select.isReadonly);
	const inspectorLocation = useAtomValue(select.dataInspectorLocation);
	const ctx = useMemo(() => new DisplayContext(setEdit, isReadonly), []);

	const isLargeFile = useAtomValue(select.isLargeFile);
	const [bypassLargeFilePrompt, setBypassLargeFile] = useAtom(select.bypassLargeFilePrompt);

	if (isLargeFile && !bypassLargeFilePrompt) {
		return (
			<div>
				<p>
					{strings.openLargeFileWarning}{" "}
					<a id="open-anyway" role="button" onClick={() => setBypassLargeFile(true)}>
						{strings.openAnyways}
					</a>
				</p>
			</div>
		);
	}

	return (
		<DataDisplayContext.Provider value={ctx}>
			<div
				className={style.container}
				style={{ "--cell-size": `${dimensions.rowPxHeight}px` } as React.CSSProperties}
			>
				<FindWidget />
				<SettingsGear />
				<DataHeader />
				<ScrollContainer />
				<ReadonlyWarning />
				{inspectorLocation === InspectorLocation.Hover && <DataInspectorHover />}
			</div>
		</DataDisplayContext.Provider>
	);
};

const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);
root.render(<VsProgressIndicator />);

// Only page data is loaded asynchronously: the initial document state is
// requested before the first render and seeded into the store.
select.initializeState().then(() =>
	root.render(
		<Provider store={select.store}>
			<Root />
		</Provider>,
	),
);
