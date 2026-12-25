// The company board against an in-memory mm. Imported by scripts/megamind-regression.mjs, which sets
// MEGAMIND_HOME to a temporary folder with an api.json.
import assert from "node:assert/strict";
import { state } from "herdr";
import { Board, ending, openTasks } from "../board.js";

export async function checkBoard() {
  const kept = [globalThis.fetch, state.shared["mm.catalog"]], feature = "company_board_v1";
  let user = "u1", features = [feature], fail = 0, gate = null;
  const sent = [], item = (id, s, x) => ({ id, kind: s === "note" ? "note" : "task", title: id, state: s === "note" ? null : s, by: { id: "u1", name: "Ana" }, updated_at: "2026-01-02", created_at: "2026-01-01", ...x });
  let rows = [item("a", "open"), item("b", "taken", { by: { id: "u2", name: "Bia" }, taken_by: { id: "u3", name: "Cy" } }), item("n", "note")];
  const done = Array.from({ length: 35 }, (_, i) => item("d" + i, "done", { updated_at: "2025-12-01T00:" + (59 - Math.floor(i / 2)) }));
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url), p = u.pathname, q = u.searchParams;
    if (p === "/v1/status") return Response.json({ signed_in: true, account: { id: user, email: user + "@test.invalid" }, features });
    assert.equal(o.headers["Megamind-Account"], user);
    if (o.method === "POST") { sent.push([p, JSON.parse(o.body)]); return fail-- > 0 ? Response.json({}, { status: 502 }) : Response.json({ id: "x" }); }
    if (gate) await gate;
    if (p === "/hub/team/board") {
      const all = q.get("state") === "done" ? done : rows.filter((r) => (r.state ?? "note") === q.get("state")), at = Number(q.get("cursor") || 0);
      return Response.json({ items: all.slice(at, at + Number(q.get("limit"))), next_cursor: at + 30 < all.length ? String(at + 30) : null });
    }
    const post = rows.find((r) => "/hub/team/board/" + r.id === p);
    return post ? Response.json({ post, thread: [{ id: "r", by: null, body: "opened again", kind: "system" }] }) : Response.json({}, { status: 404 });
  };
  const catalog = (on = true) => { state.shared["mm.catalog"] = { account: user, email: user + "@test.invalid", companies: [{ slug: "team", user, features: on ? [feature] : [] }, { slug: "old", user }] }; };
  const cx = { spawn: (f) => f(cx), notify() {} };
  try {
    // Hidden unless both the company and mm have it.
    catalog(false);
    let b = new Board(true);
    await b.refresh(cx);
    assert.equal(b.company, undefined);
    catalog(); features = [];
    await b.refresh(cx);
    assert.match(b.failed, /Update mm/);
    features = [feature];
    await b.refresh(cx);
    assert.deepEqual([b.failed, b.cols.open.items.length, b.cols.taken.items.length, b.cols.done.items.length, b.cols.note.items[0].state], ["", 1, 1, 30, "note"]);
    // Older pages stay after a refresh.
    await b.more(cx, "done");
    assert.deepEqual([b.cols.done.items.length, b.cols.done.next], [35, null]);
    await b.refresh(cx);
    assert.equal(new Set(b.cols.done.items.map((p) => p.id)).size, 35);
    // Who may do what.
    const [a] = b.cols.open.items, [taken] = b.cols.taken.items;
    assert.deepEqual([b.mine(a), b.canFinish(a), b.mine(taken), b.canFinish(taken)], [true, true, false, false]);
    b.show(cx, a);
    while (!b.open.thread) await new Promise((r) => setTimeout(r));
    assert.equal(b.open.thread[0].notice, true);
    // The same text after a lost answer keeps its request_id; another text gets a new one.
    fail = 1;
    let ok = 0;
    await b.reply(cx, "hello", () => ok++); assert.ok(b.error); assert.equal(ok, 0);
    await b.reply(cx, "hello", () => ok++); await b.reply(cx, "hello", () => ok++);
    const ids = sent.map(([, body]) => body.request_id);
    assert.deepEqual([ok, ids[0] === ids[1], ids[1] === ids[2], sent[0][1].reply_to], [2, true, false, "a"]);
    await b.end(cx, "done", " "); assert.equal(sent.length, 3); assert.match(b.error, /result/);
    await b.end(cx, "cancelled", ""); assert.deepEqual(sent.at(-1), ["/hub/team/me/requests/a/reply", { status: "cancelled" }]);
    await b.add(cx, { title: "T", body: "", task: true, project: "app" });
    assert.deepEqual({ ...sent.at(-1)[1], request_id: 0 }, { to: "board", title: "T", body: "T", ask: true, project: "app", request_id: 0 });
    // A post that is gone, and text that tries to look like something else.
    rows = [item("c", "open", { title: "x\u202ey\nz", body: 5, by: "no" })];
    await b.refresh(cx);
    while (b.loading) await new Promise((r) => setTimeout(r));
    assert.match(b.open.error, /no longer/); assert.equal(b.cols.open.items[0].title, "x y z");
    assert.deepEqual(await openTasks(async () => ({ items: rows, next_cursor: "1" }), "team").then((x) => [x.count, x.title]), ["1+", "x y z"]);
    // An answer for the account that just left is dropped.
    let open; gate = new Promise((r) => { open = r; });
    const late = b.refresh(cx);
    while (!b.loading) await 0;
    user = "u9"; catalog(); b.sync();
    gate = null; open(); await late;
    while (b.loading) await new Promise((r) => setTimeout(r));
    assert.equal(b.account, "u9"); assert.equal(b.open, null);
    // Only a report is a result.
    assert.equal(ending({ state: "done", ended: "reported" }).warn, undefined);
    assert.ok(ending({ state: "taken", ended: "turn_ended" }).warn && ending({ state: "failed", ended: "crashed" }).warn);
    assert.equal(ending({ state: "open", ended: "" }), null);
  } finally { [globalThis.fetch, state.shared["mm.catalog"]] = kept; }
}
