// The Megamind chat of every company of the account: people, conversations, spaces and the
// asks agents sent to this person. Contract: megamind/wiki/contrato-hub.md.
import { checking, window as appWindow } from "herdr";
import { session, unavailable } from "./api.js";
import { randomUUID } from "crypto";

const esc = encodeURIComponent;
const HELLO_EVERY = 4 * 60000;

// Hubs without the /person routes (feat/mm-chat-api not deployed yet): the same data through the
// routes every hub has. People and presence from MCP "who", conversations from /chat/channels,
// history and sending through MCP read/send with a "desktop" session of this app (presence only,
// never woken; it advertises inbox_open_v2 like mm's own desktop session). Messages sent this way
// are signed by that session.
async function mcp(api, name, args) {
  const r = await api.hub("/mcp", "POST", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const res = r.result ?? {}, text = res.content?.[0]?.text ?? "{}";
  if (r.error || res.isError) throw Error(JSON.parse(text)?.error?.message || r.error?.message || "O hub recusou " + name + ".");
  return JSON.parse(text);
}

function legacySession(slug) {
  let id = localStorage.getItem("sid:" + slug);
  if (!id) { id = randomUUID(); localStorage.setItem("sid:" + slug, id); }
  return id;
}
const seenKey = "seen"; // channel -> last_message_at already shown (localStorage, per mod)

export class Hub {
  constructor() {
    this.companies = []; this.messages = []; this.open = null; this.reply = null;
    this.hint = "Carregando…";
    const raw = localStorage.getItem(seenKey);
    this.seen = raw ? JSON.parse(raw) : null; // null: first run, everything so far counts as read
  }

  refresh(cx, cat) {
    this.cat = cat;
    if (checking() || this.loading || appWindow()?.visible === false) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try { await this.load(cat); this.hint = ""; }
      catch (e) { this.s = null; this.companies = []; this.hint = e.message || "Não foi possível ler o Megamind."; }
      finally { this.loading = false; cx.notify(); }
    });
  }

  async load(cat) {
    const s = await session(cat?.email);
    if (!s) throw Error("O mm local não está disponível.");
    const chat = s.features.includes("chat_person_v1"), rooms = s.features.includes("spaces_v1");
    const companies = await Promise.all((cat?.companies ?? []).map(async (c) => {
      const api = s.company(c.slug);
      const d = { slug: c.slug, name: c.name || c.slug, me: c.user, people: [], convs: [], spaces: [], asks: [], unsupported: !chat, error: "" };
      const soft = (p) => p.then((r) => r, (e) => { if (e.message === unavailable) d.unsupported = true; else d.error = e.message; return null; });
      const [people, convs, sp, asks] = await Promise.all([
        chat ? soft(api.call("/people")) : null, chat ? soft(api.call("/conversations")) : null,
        rooms ? soft(api.call("/spaces")) : null, soft(api.hub("/me/requests?box=all&limit=100")),
      ]);
      d.people = people?.items ?? []; d.convs = convs?.items ?? []; d.spaces = sp?.items ?? []; d.asks = asks?.items ?? [];
      if (d.unsupported) await this.legacy(api, c, d).catch((e) => { d.error = e.message; });
      return d;
    }));
    this.s = s; this.companies = companies;
    if (!this.seen || !Object.keys(this.seen).length) {
      this.seen = {};
      for (const d of companies) for (const c of d.convs) if (c.last_message_at) this.seen[c.channel] = c.last_message_at;
      this.saveSeen();
    }
    if (this.open) await this.loadMessages();
  }

  async legacy(api, c, d) {
    d.legacy = true; d.unsupported = false;
    d.sid = legacySession(c.slug);
    const now = Date.now(), last = this.helloAt?.[c.slug];
    if (!last || now - last.at > HELLO_EVERY) {
      const r = await mcp(api, "hello", { session_id: d.sid, harness: "desktop", label: "app Megamind", features: ["inbox_open_v2"] });
      this.helloAt = { ...this.helloAt, [c.slug]: { at: now, handle: r.you?.handle ?? "" } };
    }
    d.handle = this.helloAt[c.slug].handle;
    const [who, channels] = await Promise.all([mcp(api, "who", {}), api.hub("/chat/channels")]);
    d.people = (who.people ?? []).filter((p) => p.handle && p.handle !== d.handle).map((p) => ({ id: p.handle, handle: p.handle, name: p.name || p.handle,
      online: p.app_online, agents: (p.sessions ?? []).map((a) => ({ session_id: a.session_id, label: a.label, note: a.note, project: a.project_id, state: a.status, last_seen: a.last_seen })) }));
    d.convs = channels.items ?? [];
  }

  // Requests ("asks") belong in the conversation with the other person, like messages.
  pending(d) { return (d?.asks ?? []).filter((a) => this.toMe(d, a) && ["sent", "accepted", "in_progress"].includes(a.status)); }
  // Requests to a person (to_kind actor); owners are hub user ids. Session-to-session work stays out.
  toMe(d, a) { return a.to_kind === "actor" && a.to_owner === d.me && a.from_owner !== d.me; }
  fromMe(d, a) { return a.to_kind === "actor" && a.from_owner === d.me && a.to_owner !== d.me; }
  same(p, ...keys) { return keys.some((k) => k && (k === p.id || k === p.handle || k === p.name)); }
  asksWith(d, p) {
    return (d?.asks ?? []).filter((a) => this.toMe(d, a) ? this.same(p, a.from_owner, a.from_owner_name)
      : this.fromMe(d, a) && this.same(p, a.to_owner, a.to_owner_name));
  }
  // My own agents asking me have no other person: a conversation of their own.
  selfAsks(d) { return (d?.asks ?? []).filter((a) => a.to_kind === "actor" && a.from_owner === d.me && a.to_owner === d.me); }

  saveSeen() { localStorage.setItem(seenKey, JSON.stringify(this.seen)); }
  company(slug) { return this.companies.find((d) => d.slug === slug); }
  conv(d, channel) { return d?.convs.find((c) => c.channel === channel); }
  unread(c) { return Boolean(c?.last_message_at) && c.last_message_at > (this.seen?.[c.channel] ?? ""); }

  // Live agents of a person, from every space of the company (the hub reports them per member).
  agentsOf(d, user) {
    if (d?.legacy) return d.people.find((p) => p.id === user)?.agents.filter((a) => a.state !== "closed") ?? [];
    const out = new Map();
    for (const sp of d?.spaces ?? []) for (const m of sp.members) if (m.id === user) for (const a of m.agents) out.set(a.session_id, a);
    return [...out.values()];
  }

  // o = { slug, channel, to, title, kind, user?, space? }
  show(cx, o) {
    this.open = o; this.messages = []; this.reply = null; this.error = "";
    this.markSeen();
    cx.spawn(async (cx) => { try { await this.loadMessages(); } catch (e) { this.error = e.message; } cx.notify(); });
  }

  markSeen() {
    const c = this.open && this.conv(this.company(this.open.slug), this.open.channel);
    if (c?.last_message_at) { this.seen[c.channel] = c.last_message_at; this.saveSeen(); }
  }

  async loadMessages() {
    const o = this.open;
    if (!o || !this.s || (o.kind === "space" && !o.joined)) return;
    const prior = this.messages, since = prior.length ? "?since=" + esc(prior[prior.length - 1].id) : "";
    const d = this.company(o.slug), api = this.s.company(o.slug);
    const r = d?.legacy ? await this.legacyRead(api, d, o, prior) : await api.call("/conversations/" + esc(o.channel) + "/messages" + since);
    if (this.open !== o) return;
    this.messages = prior.concat(r.items).slice(-300);
    if (r.items.length) this.fresh = true;
    this.markSeen();
  }

  async legacyRead(api, d, o, prior) {
    const args = { session_id: d.sid, with: o.with };
    if (prior.length) args.since = prior[prior.length - 1].id;
    const r = await mcp(api, "read", args);
    const names = new Map(d.people.map((p) => [p.handle, p.name]));
    const items = (r.items ?? []).filter((m) => m.kind === "message" || m.body).map((m) => {
      const mine = m.from?.session_id === d.sid;
      return { id: m.id, body: m.body_placeholder ? "📎 arquivo" : m.body, created_at: m.created_at, author_id: m.from_owner_id,
        author_kind: mine || m.from?.kind === "human" ? "human" : "agent",
        author_name: mine ? "Você" : (names.get(m.from?.handle) || m.from?.handle || "") + (m.from?.kind === "agent" && m.from.label ? " · " + m.from.label : "") };
    });
    return { items: items.filter((m) => !prior.some((x) => x.id === m.id)) };
  }

  action(cx, fn) {
    if (!this.s || this.busy) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async (cx) => {
      try { await fn(this.s); }
      catch (e) { this.error = e.message || "Não foi possível concluir."; }
      finally { this.busy = false; cx.notify(); }
    });
  }

  send(cx, text, done) {
    const o = this.open, reply = this.reply, body = text.trim();
    if (!body || (!reply && !o?.to)) return;
    this.action(cx, async (s) => {
      if (reply) await s.company(reply.slug).hub("/me/requests/" + esc(reply.ask.id) + "/reply", "POST",
        { status: reply.ask.status === "sent" ? "accepted" : "done", result: body });
      else if (this.company(o.slug)?.legacy) await mcp(s.company(o.slug), "send", { session_id: this.company(o.slug).sid, to: o.to, body });
      else await s.company(o.slug).call("/messages", "POST", { to: o.to, body });
      this.reply = null; done();
      if (o && this.open === o) await this.loadMessages();
      await this.load(this.cat);
    });
  }

  // POST /me/requests/{id}/reply: sent -> accepted | declined; accepted -> in_progress | done | failed.
  answer(cx, slug, ask, status, result) {
    this.action(cx, async (s) => {
      await s.company(slug).hub("/me/requests/" + esc(ask.id) + "/reply", "POST", { status, result });
      await this.load(this.cat);
    });
  }

  join(cx, slug, space) {
    this.action(cx, async (s) => {
      await s.company(slug).call("/spaces/" + esc(space.id) + "/join", "POST");
      await this.load(this.cat);
      if (this.open?.channel === "space:" + space.id) { this.open = { ...this.open, joined: true, to: this.open.channel }; await this.loadMessages(); }
    });
  }
}
