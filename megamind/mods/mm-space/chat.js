// The Megamind chat of every company of the account: people, conversations, spaces and the
// asks agents sent to this person. Contract: megamind/wiki/contrato-hub.md.
import { checking, window as appWindow } from "herdr";
import { session, unavailable } from "./api.js";

const esc = encodeURIComponent;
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
        rooms ? soft(api.call("/spaces")) : null, soft(api.hub("/me/requests?box=inbox&status=open&limit=50")),
      ]);
      d.people = people?.items ?? []; d.convs = convs?.items ?? []; d.spaces = sp?.items ?? []; d.asks = asks?.items ?? [];
      return d;
    }));
    this.s = s; this.companies = companies;
    if (!this.seen) {
      this.seen = {};
      for (const d of companies) for (const c of d.convs) if (c.last_message_at) this.seen[c.channel] = c.last_message_at;
      this.saveSeen();
    }
    if (this.open) await this.loadMessages();
  }

  saveSeen() { localStorage.setItem(seenKey, JSON.stringify(this.seen)); }
  company(slug) { return this.companies.find((d) => d.slug === slug); }
  conv(d, channel) { return d?.convs.find((c) => c.channel === channel); }
  unread(c) { return Boolean(c?.last_message_at) && c.last_message_at > (this.seen?.[c.channel] ?? ""); }

  // Live agents of a person, from every space of the company (the hub reports them per member).
  agentsOf(d, user) {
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
    const r = await this.s.company(o.slug).call("/conversations/" + esc(o.channel) + "/messages" + since);
    if (this.open !== o) return;
    this.messages = prior.concat(r.items).slice(-300);
    if (r.items.length) this.fresh = true;
    this.markSeen();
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
