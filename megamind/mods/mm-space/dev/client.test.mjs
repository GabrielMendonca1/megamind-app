// Runs the mod's modules against the temporary mm started by dev/e2e.py.
import { session, endpoint } from "../api.js";
import { Hub } from "../chat.js";
import { openEvents } from "../events.js";
import { calls } from "herdr";
import { createInterface } from "node:readline";

const assert = (x, m) => { if (!x) throw Error("FAIL: " + m); };
const env = JSON.parse(process.env.TEST_CTX);
const s = await session(env.email);
assert(s?.features.includes("chat_person_v1") && s.features.includes("spaces_v1"), "features");
const api = s.company(env.slug);
const { id } = await api.call("/spaces", "POST", { project: env.project, name: "Inbox", branch: "main" });

// The panel's model reads every company at once.
const hub = new Hub(), cat = { email: env.email, companies: [{ slug: env.slug, name: "Arca", user: env.user }] };
await hub.load(cat);
const d = hub.company(env.slug);
assert(d.people.length > 1 && d.spaces.some((x) => x.id === id), "people and spaces");
assert(d.asks.some((a) => a.title === "mm review"), "asks for me");
assert(d.convs.some((c) => c.kind === "group"), "group conversation");

// Events: chat hints and inbox_open, the way main.js subscribes.
const events = [];
const stream = await openEvents(await endpoint(), "inbox_open", (kind, data) => events.push([kind, data]));
const running = stream.run();
const until = async (f, what) => { for (let i = 0; i < 150; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw Error("timeout: " + what); };
await until(() => events.some(([k]) => k === "status"), "status frame");

hub.open = { slug: env.slug, channel: "space:" + id, kind: "space", joined: true, to: "space:" + id };
await api.call("/messages", "POST", { to: "space:" + id, body: "teste do painel" });
await until(() => events.some(([k, v]) => k === "chat" && v.company === env.slug), "chat hint");
await hub.loadMessages();
assert(hub.messages.at(-1)?.body === "teste do painel", "messages");
await api.call("/messages", "POST", { to: "space:" + id, body: "segunda" });
await hub.loadMessages();
assert(hub.messages.length === 2 && hub.messages[1].body === "segunda", "since cursor");

const a = d.asks.find((x) => x.title === "mm review");
await api.hub("/me/requests/" + a.id + "/reply", "POST", { status: "accepted", result: "Aprovado." });
await hub.load(cat);
assert(hub.company(env.slug).asks.find((x) => x.id === a.id)?.status === "accepted", "ask accepted");

console.log("READY", JSON.stringify({ calls: calls.length }));
// e2e.py now sends an item to this device; the App must open an agent and report it.
const want = (await createInterface({ input: process.stdin })[Symbol.asyncIterator]().next()).value.trim();
const ev = await until(() => events.find(([k, v]) => k === "inbox_open" && v.inbox_item === want)?.[1], "inbox_open");
const { openInbox } = await import("../inbox.js");
const handle = openInbox(ev);
const [name, args] = calls.find(([n]) => n === "space.new" || n === "tab.new");
assert(name === "space.new" && args.folder === ev.cwd && args.argv.at(-1) === "pi" && args.argv.includes("MEGAMIND_SPAWN_COMMAND=" + ev.id), "opens pi with mm env");
const ep = await endpoint();
const r = await fetch(ep.url + "/v1/inbox-open/" + ev.id + "/result", { method: "POST", headers: { Authorization: "Bearer " + ep.token, "Content-Type": "application/json" }, body: JSON.stringify({ ok: true, terminal_handle: handle }) });
assert(r.status === 204, "result accepted");
await api.call("/spaces/" + id, "DELETE");
stream.close(); await running.catch(() => null);
console.log("INBOX", ev.inbox_item);
