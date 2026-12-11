// Runs the mod's modules against the temporary mm started by dev/e2e.py.
import { endpoint } from "../api.js";
import { Hub } from "../chat.js";
import { openEvents } from "../events.js";
import { calls } from "herdr";
import { createInterface } from "node:readline";

const assert = (x, m) => { if (!x) throw Error("FAIL: " + m); };
const until = async (f, what) => { for (let i = 0; i < 150; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw Error("timeout: " + what); };
const env = JSON.parse(process.env.TEST_CTX);
let requests = 0;
const realFetch = fetch;
globalThis.fetch = (...a) => (requests++, realFetch(...a));

const hub = new Hub(), cat = { email: env.email, companies: [{ slug: env.slug, name: "Arca", user: env.user }], projects: { [env.slug]: [{ id: "hello-world" }] } };
await hub.load(cat, true);
const d = hub.company(env.slug), founder = d.people.find((p) => p.handle === "founder");
assert(founder && !d.people.some((p) => p.handle === d.handle), "people without me");
assert(d.asks.some((a) => a.title === "mm review" && hub.toMe(d, a)), "asks for me");
const group = d.convs.find((c) => c.kind === "group");
assert(group, "group conversation");

// A light tick is one request per company; nothing is read while the channel is unchanged.
requests = 0; await hub.load(cat, false);
assert(requests === 1, "light tick: " + requests);

const cx = { spawn: (f) => f(cx), notify() {} };
hub.cat = cat;
await hub.show(cx, { slug: env.slug, kind: "group", title: "geral", with: "#" + group.channel });
await new Promise((ok) => hub.send(cx, "teste do painel", ok));
await until(async () => { await hub.load(cat, false); return hub.messages.at(-1)?.body === "teste do painel"; }, "message read back");
assert(hub.messages.at(-1).who === "Você", "own message");
requests = 0; await hub.load(cat, false);
assert(requests === 1, "no read when unchanged: " + requests);

// "Pedir ao agente dele": the message becomes a request to the person, shown in their conversation.
await hub.show(cx, { slug: env.slug, kind: "dm", title: "founder", with: "@founder", person: "founder", ask: true });
await new Promise((ok) => hub.send(cx, "Gera os testes de frete\npor região", ok));
await until(async () => { await hub.load(cat, true); const c = hub.company(env.slug); return hub.asks(c, c.people.find((p) => p.handle === "founder")).some((x) => x.title === "Gera os testes de frete" && x.status === "sent"); }, "ask to the person");
const a = d.asks.find((x) => x.title === "mm review");
await new Promise((ok) => hub.answer(cx, env.slug, a, "accepted", "Aprovado.", ok));
await until(async () => { await hub.load(cat, true); return hub.company(env.slug).asks.find((x) => x.id === a.id)?.status === "accepted"; }, "ask accepted");

// Events: inbox_open, the way main.js subscribes.
const events = [];
const stream = await openEvents(await endpoint(), "inbox_open", (kind, data) => events.push([kind, data]));
const running = stream.run();
await until(() => events.some(([k]) => k === "status"), "status frame");
console.log("READY");
// e2e.py now sends an item to this device; the App must open an agent and report it.
const want = (await createInterface({ input: process.stdin })[Symbol.asyncIterator]().next()).value.trim();
const ev = await until(() => events.find(([k, v]) => k === "inbox_open" && v.inbox_item === want)?.[1], "inbox_open");
const { openInbox } = await import("../inbox.js");
const handle = openInbox(ev);
const [name, args] = calls.find(([n]) => n === "space.new" || n === "tab.new");
assert(name === "space.new" && args.folder === ev.cwd && args.argv.at(-1) === "pi" && args.argv.includes("MEGAMIND_SPAWN_COMMAND=" + ev.id), "opens pi with mm env");
const ep = await endpoint();
const r = await realFetch(ep.url + "/v1/inbox-open/" + ev.id + "/result", { method: "POST", headers: { Authorization: "Bearer " + ep.token, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, terminal_handle: handle }) });
assert(r.status === 204, "result accepted");
stream.close(); await running.catch(() => null);
console.log("INBOX", ev.inbox_item);
