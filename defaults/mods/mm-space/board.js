// Data of a company's board (company_board_v1, in mm and in the company): what mm's proxy answers at
// /hub/{slug}/board. Only in memory. Posts are other people's text: plain data, never an action,
// markup or a link.
import { checking, shared } from "herdr";
import { randomUUID } from "crypto";
import { connect } from "./api.js";

export const BOARD = "company_board_v1";
export const COLUMNS = [["open", "Open"], ["taken", "Taken"], ["done", "Done"], ["note", "Notes"]];
const PAGE = 30;
const esc = encodeURIComponent;
const bad = /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g; // control and direction characters
const str = (s, max) => typeof s === "string" ? [...s.slice(0, max * 2)].slice(0, max).join("").replace(bad, " ").trim() : "";
const line = (s, max) => str(s, max).replace(/\s+/g, " ");
const person = (p) => p && typeof p === "object" ? { id: str(p.id, 80), name: [line(p.name, 80), line(p.session_label, 80)].filter(Boolean).join(" · ") || "Someone" } : null;

function post(p) {
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id) return null;
  const body = str(p.body, 20000), note = !p.state || !["open", "taken", "done", "failed", "cancelled"].includes(p.state);
  return { id: p.id, note, state: note ? "note" : p.state, title: line(p.title, 200) || line(body.split("\n")[0], 200) || "Untitled", body,
    project: line(p.project, 80), by: person(p.by), taker: person(p.taken_by), result: str(p.result, 20000), ended: str(p.ended_by, 40),
    replies: Number(p.replies) || 0, at: str(p.created_at, 40), moved: str(p.updated_at, 40) || str(p.created_at, 40) };
}

// How the work ended, in words. Only a reported end is a result; the others say what is missing.
export function ending(p) {
  if (p.state === "cancelled") return { text: "Cancelled" };
  if (p.ended === "turn_ended") return { text: "Stopped without a report. This is its last message, not a confirmed result.", short: "Stopped without a report", warn: true };
  const why = { closed: "The session closed without a report.", error: "The session stopped with an error.",
    crashed: "The session crashed.", never_started: "The session never started." }[p.ended];
  if (why) return { text: why, warn: true };
  if (p.state === "failed") return { text: "Reported as failed", warn: true };
  return p.state === "done" ? { text: "Reported as done" } : null;
}

// The board's row in the Megamind panel: how many tasks are open, and the newest.
export async function openTasks(api, slug) {
  const page = await api("/hub/" + esc(slug) + "/board?state=open&limit=50"), items = (page?.items ?? []).map(post).filter(Boolean);
  return { count: items.length ? items.length + (page.next_cursor ? "+" : "") : "", title: items[0]?.title ?? "", at: items[0]?.at ?? "" };
}

export class Board {
  constructor(want) { this.want = want; this.reset(null); }

  reset(account) {
    Object.assign(this, { account, companies: [], cols: null, open: null, failed: "", error: "", sending: false, pending: null, project: "" });
    if (!account) this.slug = null;
  }

  // The companies of this account whose Megamind has a board.
  static companies(cat) { return (cat?.companies ?? []).filter((c) => c.features?.includes(BOARD)); }
  get company() { return this.companies.find((c) => c.slug === this.slug); }
  get key() { return JSON.stringify([this.account, this.slug, this.project]); }
  mine(p) { return !!p && !!this.company?.user && p.by?.id === this.company.user; }
  took(p) { return !!p?.taker && p.taker.id === this.company?.user; }
  // Finishing by hand: anybody while nobody has it, then only who asked and who took it.
  canFinish(p) { return p?.state === "open" || (p?.state === "taken" && (this.mine(p) || this.took(p))); }

  // Follows the catalog: another account closes everything it showed.
  sync() {
    const cat = shared("mm.catalog"), account = cat?.account || null;
    if (account !== this.account) this.reset(account);
    this.companies = Board.companies(cat);
    if (!this.company) { this.pick(this.companies.find((c) => c.slug === this.want)?.slug ?? this.companies[0]?.slug ?? null); }
    return cat;
  }
  pick(slug, project = "") {
    if (slug === this.slug && project === this.project) return;
    Object.assign(this, { slug, project, cols: null, open: null, failed: "", error: "", pending: null });
  }

  path(rest = "") { return "/hub/" + esc(this.slug) + rest; }
  list(state, cursor) {
    const q = { state, limit: PAGE, ...(this.project && { project: this.project }), ...(cursor && { cursor }) };
    return this.path("/board?") + Object.entries(q).map(([k, v]) => k + "=" + esc(v)).join("&");
  }

  async api(cat) {
    const api = await connect(cat.email, cat.account);
    if (!api.features.includes(BOARD)) throw Error("Update mm in Settings → Updates to use the board.");
    return api;
  }

  refresh(cx) {
    if (this.closed || checking()) return;
    const cat = this.sync();
    if (!this.company) { cx.notify(); return; }
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    const key = this.key, open = this.open;
    return cx.spawn(async (cx) => {
      try {
        const api = await this.api(cat);
        const [pages, one] = await Promise.all([Promise.all(COLUMNS.map(([s]) => api(this.list(s)))),
          open && api(this.path("/board/" + esc(open.id))).catch((e) => { if (e.identity) throw e; return e; })]);
        await api.verify();
        this.sync();
        if (this.closed || key !== this.key) return;
        // A refresh keeps the older pages that were already asked for.
        const lists = pages.map((page) => (page?.items ?? []).map(post).filter(Boolean)), ids = new Set(lists.flat().map((p) => p.id));
        this.cols = Object.fromEntries(COLUMNS.map(([s], i) => {
          const items = lists[i], old = this.cols?.[s], last = items.at(-1);
          const more = old?.more && last ? old.items.filter((p) => !ids.has(p.id) && p.moved <= last.moved) : [];
          return [s, { items: items.concat(more), next: more.length ? old.next : pages[i]?.next_cursor || null, more: more.length > 0 }];
        }));
        if (open && this.open === open) this.read(open, one);
        this.failed = "";
      } catch (e) {
        if (this.closed || key !== this.key) return;
        if (e.identity) { this.cols = null; this.open = null; }
        this.failed = e.message || "Could not read the board.";
      } finally {
        this.loading = false;
        if (!this.closed) { cx.notify(); if (this.again) { this.again = false; this.refresh(cx); } }
      }
    });
  }

  read(open, answer) {
    if (answer instanceof Error && answer.status !== 404) { open.error = answer.message; return; } // keep what was read
    const p = post(answer?.post);
    if (!p) { open.error = "This post is no longer available."; open.post = null; open.thread = []; return; }
    open.error = ""; open.post = p;
    open.thread = (Array.isArray(answer.thread) ? answer.thread : []).slice(-200)
      .map((r) => ({ id: str(r?.id, 80), by: person(r?.by)?.name ?? "Megamind", body: str(r?.body, 20000), at: str(r?.created_at, 40), notice: r?.kind === "system" })).filter((r) => r.body);
  }

  show(cx, p) {
    this.open = p && { id: p.id, post: p, thread: null, error: "" };
    this.error = ""; this.pending = null;
    if (p) { if (this.loading) this.again = true; else this.refresh(cx); }
    cx.notify();
  }

  more(cx, state) {
    const col = this.cols?.[state], key = this.key;
    if (!col?.next || col.loading) return;
    col.loading = true; cx.notify();
    return cx.spawn(async (cx) => {
      try {
        const api = await this.api(shared("mm.catalog"));
        const page = await api(this.list(state, col.next));
        await api.verify();
        if (this.closed || key !== this.key || this.cols[state].next !== col.next) return;
        const now = this.cols[state], ids = new Set(now.items.map((p) => p.id));
        this.cols[state] = { items: now.items.concat((page.items ?? []).map(post).filter((p) => p && !ids.has(p.id))), next: page.next_cursor || null, more: true };
      } catch (e) { if (key === this.key) this.failed = e.message; }
      finally { col.loading = false; if (!this.closed) cx.notify(); }
    });
  }

  // One write at a time; `done` runs only when the hub has it. The same text tried again keeps its
  // request_id, so an answer that got lost never makes a second post.
  write(cx, path, body, done) {
    if (this.sending || !this.company) return;
    const key = this.key, cat = shared("mm.catalog"), same = JSON.stringify([key, path, body]);
    if (this.pending?.same !== same) this.pending = { same, id: randomUUID() };
    const id = this.pending.id;
    this.sending = true; this.error = ""; cx.notify();
    return cx.spawn(async (cx) => {
      try {
        const api = await this.api(cat);
        await api(this.path(path), "POST", path === "/send" ? { ...body, request_id: id } : body);
        if (this.closed || key !== this.key) return;
        this.pending = null;
        done?.();
      } catch (e) { if (key === this.key) this.error = e.message || "Could not finish."; }
      finally { this.sending = false; if (!this.closed) { cx.notify(); this.refresh(cx); } }
    });
  }
  add(cx, { title, body, task, project }, done) {
    if (!title.trim()) { this.error = "Write a title."; cx.notify(); return; }
    return this.write(cx, "/send", { to: "board", title: title.trim(), body: body.trim() || title.trim(), ...(task && { ask: true }), ...(project && { project }) }, done);
  }
  reply(cx, text, done) { if (text.trim() && this.open) return this.write(cx, "/send", { to: "board", reply_to: this.open.id, body: text.trim() }, done); }
  end(cx, status, result, done) {
    if (!this.open) return;
    if (status === "done" && !result.trim()) { this.error = "Write the result first."; cx.notify(); return; }
    return this.write(cx, "/me/requests/" + esc(this.open.id) + "/reply", { status, ...(result.trim() && { result: result.trim() }) }, done);
  }
}
