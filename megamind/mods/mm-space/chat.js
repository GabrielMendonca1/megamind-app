// Data of the Megamind chat through mm's hub proxy (contract: megamind/wiki/contrato-hub.md).
// Channels every tick (one cheap call per company); people (MCP who) and asks (/me/requests)
// every 30 s or when mm says something arrived. Shown from a local cache first.
import { checking, window as appWindow } from "herdr";
import { connect } from "./api.js";
import { randomUUID } from "crypto";

export const ACTIVE = ["sent", "accepted", "in_progress"];
const load = (k) => JSON.parse(localStorage.getItem(k) || "null"), save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export class Hub {
  companies = load("cache") ?? []; seen = load("seen"); messages = []; open = null; reply = null; hint = "Carregando…"; hellos = {};

  company(slug) { return this.companies.find((d) => d.slug === slug); }
  unread(c) { return Boolean(c?.last_message_at) && c.last_message_at > (this.seen?.[c.channel] ?? ""); }
  toMe(d, a) { return a.to_owner === d.me; }
  // Asks between me and person p (p = null: my own agents asking me), newest first.
  asks(d, p) {
    const is = (id, name) => p ? id !== d.me && (id === p.uid || name === p.name) : id === d.me;
    return d.asks.filter((a) => a.to_kind === "actor" && (a.to_owner === d.me ? is(a.from_owner, a.from_owner_name) : p && a.from_owner === d.me && is(a.to_owner, a.to_owner_name)));
  }

  async mcp(slug, name, args) {
    const r = await this.hub(slug, "/mcp", "POST", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    const out = JSON.parse(r.result?.content?.[0]?.text ?? "{}");
    if (r.error || r.result?.isError) throw Error(out?.error?.message || r.error?.message || "O hub recusou " + name + ".");
    return out;
  }

  // A presence-only "desktop" session of this app per company, for MCP read/send. Never woken.
  async hello(d) {
    if (Date.now() - (this.hellos[d.slug] ?? 0) < 24e4) return d.sid;
    d.sid ||= localStorage.getItem("sid:" + d.slug) || randomUUID();
    localStorage.setItem("sid:" + d.slug, d.sid);
    const r = await this.mcp(d.slug, "hello", { session_id: d.sid, harness: "desktop", label: "app Megamind", features: ["inbox_open_v2"] });
    d.handle = r.you?.handle ?? ""; this.hellos[d.slug] = Date.now();
    return d.sid;
  }

  refresh(cx, cat, full) {
    if (!cat || checking() || appWindow()?.visible === false) return;
    if (this.loading) return void (this.again = this.again || full || 0);
    this.loading = true;
    cx.spawn(async (cx) => {
      try { await this.load(cat, full || Date.now() - (this.fullAt ?? 0) > 3e4); this.hint = ""; }
      catch (e) { this.hub = null; this.hint = e.message || "Não foi possível ler o Megamind."; }
      this.loading = false; cx.notify();
      if (this.again !== undefined) { const f = this.again; this.again = undefined; this.refresh(cx, cat, f); }
    });
  }

  async load(cat, full) {
    if (!this.hub || this.email !== cat.email || Date.now() - this.at > 6e4) Object.assign(this, { hub: await connect(cat.email), email: cat.email, at: Date.now() });
    if (full) this.fullAt = Date.now();
    this.companies = await Promise.all((cat.companies ?? []).map(async (c) => {
      const d = { asks: [], people: [], convs: [], ...this.company(c.slug), slug: c.slug, name: c.name || c.slug, me: c.user, error: "" };
      try {
        const [ch, who, asks] = await Promise.all([this.hub(c.slug, "/chat/channels"), full && this.mcp(c.slug, "who", {}),
          full && this.hub(c.slug, "/me/requests?box=all&limit=30"), !d.handle && this.hello(d)]);
        d.convs = ch.items ?? [];
        if (asks) d.asks = asks.items ?? [];
        if (who) d.myName = who.people.find((p) => p.handle === d.handle)?.name;
        if (who) d.people = who.people.filter((p) => p.handle && p.handle !== d.handle).map((p) => ({ handle: p.handle, name: p.name || p.handle, online: p.app_online,
          agents: p.sessions.filter((a) => a.status !== "closed").map((a) => ({ label: a.note || a.label, state: a.status })) }));
        // People's hub ids (asks name owners by id) come from their DM channel "dm:<id>:<id>".
        for (const p of d.people) p.uid = d.convs.find((x) => x.handle === p.handle)?.channel.split(":").slice(1).find((x) => x !== d.me);
      } catch (e) { d.error = e.message; }
      return d;
    }));
    save("cache", this.companies);
    if (!this.seen) { this.seen = {}; for (const d of this.companies) for (const c of d.convs) this.seen[c.channel] = c.last_message_at; }
    if (this.open) await this.read();
    save("seen", this.seen);
  }

  // o = { slug, kind: "group" | "dm" | "own", title, with?: "@handle" | "#channel", person?, ask?, project? }
  show(cx, o) {
    Object.assign(this, { open: o, messages: [], reply: null, error: "" });
    cx.spawn(async (cx) => { try { await this.read(); } catch (e) { this.error = e.message; } cx.notify(); });
  }

  // Reads (since the last message) only when the channel moved since the last read.
  async read() {
    const o = this.open, d = this.company(o?.slug), c = d?.convs.find((x) => (x.kind === "dm" ? "@" + x.handle : "#" + x.channel) === o.with);
    if (c) this.seen[c.channel] = c.last_message_at;
    if (!d || !o.with || o.read >= (c?.last_message_at ?? "")) return;
    o.read = c?.last_message_at ?? "";
    const prior = this.messages, last = prior.at(-1)?.id;
    const r = await this.mcp(d.slug, "read", { session_id: await this.hello(d), with: o.with, ...(last && { since: last }) });
    if (this.open !== o) return;
    const name = (h) => d.people.find((p) => p.handle === h)?.name || h || "";
    const add = r.items.filter((m) => m.body !== undefined && !prior.some((x) => x.id === m.id)).map((m) => {
      const mine = m.from?.session_id === d.sid, agent = !mine && m.from?.kind === "agent";
      return { id: m.id, created_at: m.created_at, agent, body: m.body_placeholder ? "Anexo" : m.body,
        who: mine ? "Você" : name(m.from?.handle) + (agent && m.from.label ? " · " + m.from.label : "") };
    });
    this.messages = prior.concat(add).slice(-300);
    this.fresh ||= add.length > 0;
  }

  act(cx, fn) {
    if (!this.hub || this.busy) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async (cx) => {
      try { await fn(); this.refresh(cx, this.cat, true); } catch (e) { this.error = e.message || "Não foi possível concluir."; }
      this.busy = false; cx.notify();
    });
  }

  // POST /me/requests/{id}/reply: sent -> accepted | declined; accepted -> in_progress | done | failed.
  answer(cx, slug, ask, status, result, done) {
    this.act(cx, async () => { await this.hub(slug, "/me/requests/" + encodeURIComponent(ask.id) + "/reply", "POST", { status, result }); this.reply = null; done?.(); });
  }

  send(cx, text, done) {
    const o = this.open, r = this.reply, body = text.trim(), d = this.company(o?.slug);
    if (!body || !d) return;
    if (r) return this.answer(cx, r.slug, r.ask, r.ask.status === "sent" ? "accepted" : "done", body, done);
    // "Pedir ao agente dele": a request to the person (request_create), tracked with status in their inbox.
    if (o.with) this.act(cx, async () => {
      const sid = await this.hello(d);
      if (o.ask) await this.mcp(d.slug, "request_create", { from_session: sid, to: o.with, title: body.split("\n")[0].slice(0, 120), body,
        request_id: randomUUID(), project_id: o.project || this.cat?.projects?.[d.slug]?.[0]?.id });
      else await this.mcp(d.slug, "send", { session_id: sid, to: o.with, body });
      done();
    });
  }
}
