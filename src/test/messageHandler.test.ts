/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { MessageHandler, WebviewMessage } from "../../shared/protocol";

type Req = { kind: "add"; a: number; b: number } | { kind: "event"; value: string };
type Res = { kind: "sum"; value: number };

/** Creates two message handlers wired to each other with an async transport. */
const connect = (
	onHostMessage: (msg: Res) => Promise<Req | undefined>,
	onPeerMessage: (msg: Req) => Promise<Res | undefined>,
) => {
	const sent: WebviewMessage<unknown>[] = [];
	const deliver = (to: () => { handleMessage(m: any): void }) => (msg: WebviewMessage<unknown>) => {
		sent.push(msg);
		setTimeout(() => to().handleMessage(msg));
	};
	const host: MessageHandler<Req, Res> = new MessageHandler<Req, Res>(
		onHostMessage,
		deliver(() => peer),
	);
	const peer: MessageHandler<Res, Req> = new MessageHandler<Res, Req>(
		onPeerMessage,
		deliver(() => host),
	);
	return { host, peer, sent };
};

describe("MessageHandler", () => {
	it("resolves requests with the matching reply", async () => {
		const { host } = connect(
			async () => undefined,
			async msg => (msg.kind === "add" ? { kind: "sum", value: msg.a + msg.b } : undefined),
		);
		const [r1, r2] = await Promise.all([
			host.sendRequest<Res>({ kind: "add", a: 1, b: 2 }),
			host.sendRequest<Res>({ kind: "add", a: 10, b: 20 }),
		]);
		expect(r1).to.deep.equal({ kind: "sum", value: 3 });
		expect(r2).to.deep.equal({ kind: "sum", value: 30 });
	});

	it("matches replies that arrive out of order", async () => {
		const { host } = connect(
			async () => undefined,
			async msg => {
				if (msg.kind !== "add") {
					return undefined;
				}
				// answer the first request last
				await new Promise(r => setTimeout(r, msg.a === 1 ? 30 : 0));
				return { kind: "sum", value: msg.a + msg.b };
			},
		);
		const first = host.sendRequest<Res>({ kind: "add", a: 1, b: 1 });
		const second = host.sendRequest<Res>({ kind: "add", a: 2, b: 2 });
		expect((await second).value).to.equal(4);
		expect((await first).value).to.equal(2);
	});

	it("doesn't reply to events or to handlers that return nothing", async () => {
		const received: Req[] = [];
		const { host, sent } = connect(
			async () => undefined,
			async msg => {
				received.push(msg);
				return undefined;
			},
		);
		host.sendEvent({ kind: "event", value: "hello" });
		await new Promise(r => setTimeout(r, 10));
		expect(received).to.deep.equal([{ kind: "event", value: "hello" }]);
		expect(sent).to.have.length(1);
		expect(sent[0].inReplyTo).to.equal(undefined);
	});
});
