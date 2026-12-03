// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { Provider, useAtom, useAtomValue, useSetAtom } from "jotai";
import React, { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { InspectorLocation } from "../../shared/protocol";
import { initAnnouncer } from "./announcer";
import { DataHeader } from "./dataDisplay";
import { DataDisplayContext, DisplayContext } from "./dataDisplayContext";
import { DataInspectorHover } from "./dataInspector";
import { registerDiffNavigation } from "./diffNavigation";
import { FindWidget } from "./findWidget";
import _style from "./hexEdit.css";
import { useTheme } from "./hooks";
import { ReadonlyWarning } from "./readonlyWarning";
import { HorizontalScrollContainer, ScrollContainer } from "./scrollContainer";
import { SettingsGear } from "./settings";
import * as select from "./state";
import { strings } from "./strings";
import { throwOnUndefinedAccessInDev } from "./util";
import { VsProgressIndicator } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

const Root: React.FC = () => {
	const setDimensions = useSetAtom(select.windowDimensions);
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

	return <Editor />;
};

const Editor: React.FC = () => {
	const dimensions = useAtomValue(select.dimensions);
	const inspectorLocation = useAtomValue(select.dataInspectorLocation);

	const isLargeFile = useAtomValue(select.isLargeFile);
	const [bypassLargeFilePrompt, setBypassLargeFile] = useAtom(select.bypassLargeFilePrompt);

	if (isLargeFile && !bypassLargeFilePrompt) {
		return (
			<div>
				<p>
					{strings.openLargeFileWarning}{" "}
					<a
						id="open-anyway"
						role="button"
						tabIndex={0}
						onClick={() => setBypassLargeFile(true)}
						onKeyDown={e => {
							if (e.key === "Enter" || e.key === " ") {
								e.preventDefault();
								setBypassLargeFile(true);
							}
						}}
					>
						{strings.openAnyways}
					</a>
				</p>
			</div>
		);
	}

	return (
		<HorizontalScrollContainer
			className={style.container}
			style={{ "--cell-size": `${dimensions.rowPxHeight}px` } as React.CSSProperties}
		>
			<FindWidget />
			<SettingsGear />
			<DataHeader />
			<ScrollContainer />
			<ReadonlyWarning />
			{inspectorLocation === InspectorLocation.Hover && <DataInspectorHover />}
		</HorizontalScrollContainer>
	);
};

const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);
root.render(<VsProgressIndicator />);

// Only page data is loaded asynchronously: the initial document state is
// requested before the first render and seeded into the store.
select.initializeState().then(() => {
	initAnnouncer(select.store.get(select.codeSettings).accessibilitySupport !== "off");

	// The display context registers host message handlers and window listeners
	// for the lifetime of the webview, so it's created once rather than during
	// rendering, where React may construct it more than once.
	const displayContext = new DisplayContext(
		update => select.store.set(select.edits, update),
		select.store.get(select.isReadonly),
	);
	registerDiffNavigation(displayContext);

	root.render(
		<StrictMode>
			<Provider store={select.store}>
				<DataDisplayContext.Provider value={displayContext}>
					<Root />
				</DataDisplayContext.Provider>
			</Provider>
		</StrictMode>,
	);
});
