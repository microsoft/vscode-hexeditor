import { useAtom } from "jotai";
import React, { useCallback, useEffect } from "react";
import { announceAlert } from "./announcer";
import * as select from "./state";
import { strings } from "./strings";
import { VsTooltipPopover } from "./vscodeUi";

export const ReadonlyWarning: React.FC = () => {
	const [anchor, setAnchor] = useAtom(select.showReadonlyWarningForEl);
	const hide = useCallback(() => setAnchor(null), []);

	useEffect(() => {
		if (anchor) {
			announceAlert(strings.readonlyWarning);
		}
	}, [anchor]);

	useEffect(() => {
		if (!anchor) {
			return;
		}

		const timeout = setTimeout(() => setAnchor(null), 3000);
		return () => clearTimeout(timeout);
	});

	return (
		<VsTooltipPopover anchor={anchor} hide={hide} visible={!!anchor}>
			{strings.readonlyWarning}
		</VsTooltipPopover>
	);
};
