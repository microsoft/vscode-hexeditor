/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import _style from "./announcer.css";
import { throwOnUndefinedAccessInDev } from "./util";

const style = throwOnUndefinedAccessInDev(_style);

/**
 * How long to wait before announcing, in ms. Announcements made in the
 * meantime replace the pending one, so that typing or holding a key down
 * doesn't queue up a message for every key press.
 */
const announceDelay = 150;

/** Pair of live regions. Messages alternate between them so a repeated message is read again. */
type RegionPair = [HTMLElement, HTMLElement];

let regions: { polite: RegionPair; assertive: RegionPair } | undefined;
const pending: { polite?: string; assertive?: string } = {};
let timeout: ReturnType<typeof setTimeout> | undefined;

const createRegion = (parent: HTMLElement, assertive: boolean) => {
	const el = document.createElement("div");
	el.setAttribute("role", assertive ? "alert" : "status");
	el.setAttribute("aria-live", assertive ? "assertive" : "polite");
	el.setAttribute("aria-atomic", "true");
	return parent.appendChild(el);
};

/**
 * Adds the live regions announcements are read from. Screen readers only
 * read changes to live regions that already exist, so this is done when the
 * editor starts. When `enabled` is false, such as when VS Code's
 * `editor.accessibilitySupport` is off, nothing is announced.
 */
export const initAnnouncer = (enabled: boolean): void => {
	if (!enabled || regions) {
		return;
	}

	const container = document.createElement("div");
	container.className = style.liveRegions;
	document.body.appendChild(container);
	regions = {
		polite: [createRegion(container, false), createRegion(container, false)],
		assertive: [createRegion(container, true), createRegion(container, true)],
	};
};

const write = ([a, b]: RegionPair, message: string) => {
	// Like VS Code, write to whichever region doesn't already have the message.
	const [target, other] = a.textContent === message ? [b, a] : [a, b];
	other.textContent = "";
	target.textContent = message;
};

const flush = () => {
	timeout = undefined;
	if (!regions) {
		return;
	}

	for (const kind of ["assertive", "polite"] as const) {
		const message = pending[kind];
		if (message !== undefined) {
			pending[kind] = undefined;
			write(regions[kind], message);
		}
	}
};

const schedule = (message: string, kind: keyof typeof pending) => {
	if (!regions) {
		return;
	}

	pending[kind] = message;
	if (timeout !== undefined) {
		clearTimeout(timeout);
	}
	timeout = setTimeout(flush, announceDelay);
};

/** Has screen readers read the message once they're done with what they're reading. */
export const announce = (message: string): void => schedule(message, "polite");

/** Has screen readers read the message right away, for errors. */
export const announceAlert = (message: string): void => schedule(message, "assertive");
