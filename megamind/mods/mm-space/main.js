import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { run, theme, shared, setShared, checking } from "herdr";
import { Hub, ACTIVE } from "./chat.js";
import { endpoint } from "./api.js";
import { openEvents } from "./events.js";
import { openInbox } from "./inbox.js";

// Right column: the Megamind chat (prototype: megamind/prototypes/megamind-chat.html).
const ICON = (name) => "mods/workspace-chrome/" + name + ".svg";
const FACES = ["#b9d6f5", "#f4cfa4", "#c4e5b7", "#dcc6f1", "#f3c1c1", "#c9e3e6"];
const STEPS = { sent: "enviado", accepted: "aceito", in_progress: "em andamento", done: "feito" };
const ENDED = { declined: "recusado", failed: "falhou", expired: "expirou" };
const lines = (s) => (s || "").replace(/\*\*/g, "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
const stop = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()); // the column moves the window (main.json)

function when(iso) {
  const d = new Date(iso), now = new Date(), pad = (n) => String(n).padStart(2, "0");
  if (!iso || isNaN(d)) return "";
  if (d.toDateString() === now.toDateString()) return pad(d.getHours()) + ":" + pad(d.getMinutes());
  if (new Date(now - 864e5).toDateString() === d.toDateString()) return "ontem";
  return pad(d.getDate()) + "/" + pad(d.getMonth() + 1);
}

export default class MegamindChat extends View {
  init(_props, cx) {
    this.hub = new Hub(); this.filter = localStorage.getItem("filter") || "all"; this.expanded = new Set();
    this.search = InputState.new({ placeholder: "Buscar pessoa ou conversa" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.compose = InputState.new({ placeholder: "Escreva uma mensagem…" });
    this.compose.on("submit", (_e, cx) => this.send(cx));
    this.scroll = ScrollHandle.new();
    if (checking()) return;
    const tick = (cx, full) => { this.hub.cat = shared("mm.catalog"); this.hub.refresh(cx, this.hub.cat, full); this.listen(cx); };
    tick(cx, true);
    cx.timer.every(5000, (cx) => tick(cx));
  }

  async close() { this.stream?.close(); }

  // The App that opens agents (inbox_open); hub_inbox says something arrived.
  listen(cx) {
    if (this.stream) return;
    this.stream = true;
    cx.spawn(async (cx) => {
      try {
        const api = await endpoint();
        if (!api) return;
        this.stream = await openEvents(api, "inbox_open", (kind, ev) => {
          if (kind === "inbox_open") this.inbox(cx, api, ev);
          if (kind === "hub_inbox" || kind === "inbox_open") this.hub.refresh(cx, this.hub.cat, true);
        });
        await this.stream.run();
      } catch (e) { console.warn("mm-space events", e); }
      finally { this.stream = null; }
    });
  }

  inbox(cx, api, ev) {
    const done = shared("mm.inbox") ?? []; // several copies of this panel may listen; the first claims it
    if (done.includes(ev.id)) return;
    setShared("mm.inbox", [ev.id, ...done].slice(0, 30));
    let result;
    try { result = { ok: true, terminal_handle: openInbox(ev) }; }
    catch (e) { console.warn("inbox_open", e); result = { ok: false, error_code: "app_failed" }; }
    cx.spawn(() => fetch(api.url + "/v1/inbox-open/" + encodeURIComponent(ev.id) + "/result", { method: "POST",
      headers: { Authorization: "Bearer " + api.token, "Content-Type": "application/json" }, body: JSON.stringify(result) }).catch(() => null));
  }

  send(cx) {
    const text = this.compose.value();
    this.hub.send(cx, text, () => this.compose.value() === text && this.compose.set_value(""));
  }

  open(cx, o) { this.compose.set_value(""); this.hub.show(cx, o); cx.notify(); }

  // Pieces
  button(t, id, title, action, primary) {
    return stop(div().id(id).px(9).py(3).rounded(6).flex_none().cursor_pointer().text_size(12).hover((s) => s.opacity(0.85))
      .bg(primary ? t.solid ?? t.foreground : t.raised).text_color(primary ? t.solid_foreground ?? t.background : t.foreground))
      .on_click((_e, cx) => action(cx)).child(title);
  }

  face(t, name, size, online) {
    const hue = FACES[[...(name || "")].reduce((n, c) => n + c.charCodeAt(0), 0) % FACES.length];
    return div().relative().size(size).rounded(size / 2).flex_none().bg(hue).text_color("#1b1b1e").flex().items_center().justify_center()
      .text_size(size * 0.38).font_semibold().child((name || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase())
      .when(online, (el) => el.child(div().absolute().right(-1).bottom(-1).size(8).rounded(4).bg("#3aa76d").border(1.5).border_color(t.chrome)));
  }

  glyph(t, size, child) {
    return div().size(size).rounded(size / 2).flex_none().bg(t.raised).text_color(t.muted).flex().items_center().justify_center().child(child);
  }
  agent(t, size) { return this.glyph(t, size, svg("icons/pi.svg").size(size / 2).text_color(t.foreground)); }

  org(slug, size) {
    const a = shared("mm.catalog")?.avatar?.[slug];
    return a ? image(a).size(size).rounded(3).flex_none() : div();
  }

  section(t, title, slug) {
    return h_flex().px(16).pr(12).pt(12).pb(5).items_center().justify_between().text_size(12.5).text_color(t.muted).child(title).child(this.org(slug, 14));
  }

  row(t, id, o) {
    return h_flex().id(id).mx(8).px(8).h(40).gap(10).items_center().rounded(7).cursor_pointer().flex_none()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.open(cx, o.open)).child(o.icon)
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(6).items_center().text_size(13)
          .child(div().flex_1().truncate().when(o.unread, (el) => el.font_semibold()).child(o.name))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(when(o.time))))
        .child(div().truncate().text_size(12).text_color(o.unread ? t.foreground : t.muted).child(o.last || "")))
      .when(o.unread, (el) => el.child(div().size(7).rounded(4).flex_none().bg(t.done)));
  }

  preview(c) {
    const m = c?.last_message;
    return m ? (m.author_name ? m.author_name + ": " : "") + (m.body_placeholder ? "📎 arquivo" : m.body) : "";
  }

  header(t, title, sub, back) {
    const icon = (id, name, click) => stop(div().id(id).p(4).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click))
      .child(svg(ICON(name)).size(14).text_color(t.muted));
    return h_flex().h(46).flex_none().pl(back ? 8 : 14).pr(8).gap(8).items_center()
      .child(back ? icon("mm-back", "chevron-left", back) : svg("mods/mm-space/chat.svg").size(15).text_color(t.muted))
      .child(div().flex_none().max_w(170).truncate().font_semibold().child(title))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(sub || ""))
      .child(icon("mm-space-x", "panel-right", () => run("layout.hide", { id: "space-side" })));
  }

  field(t, state, lead, tail) {
    return h_flex().m(8).h(36).px(10).gap(8).rounded(8).bg(t.raised).items_center().flex_none()
      .child(lead ?? div()).child(Input.new(state).flex_1().min_w(0).text_color(t.foreground)).child(tail ?? div());
  }

  // A request in the conversation (prototype "Pedido ao agente"): progress, and answers when it is mine.
  ask(t, d, q) {
    const h = this.hub, mine = h.toMe(d, q), open = this.expanded.has(q.id), at = Object.keys(STEPS).indexOf(q.status);
    const replying = h.reply?.ask.id === q.id, body = lines(q.body);
    const b = (id, title, status, result, primary) => this.button(t, id + q.id, title, (cx) => h.answer(cx, d.slug, q, status, result), primary);
    return h_flex().gap(9).items_start().flex_none().child(this.agent(t, 22))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().text_size(12.5).font_semibold().truncate().child(mine ? q.from_label || "agente" : "Pedido ao agente de " + q.to_owner_name))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(when(q.created_at))))
        .child(v_flex().id("ask-" + q.id).p(9).gap(4).rounded(8).cursor_pointer().bg(t.background).border(1).border_color(replying ? t.accent : t.border)
          .on_click((_e, cx) => { open ? this.expanded.delete(q.id) : this.expanded.add(q.id); cx.notify(); })
          .child(div().text_size(13).font_semibold().when(!open, (el) => el.truncate()).child(q.title))
          .children((open ? body : body.slice(0, 1)).map((l) => div().text_size(12.5).text_color(t.muted).when(!open, (el) => el.truncate()).child(l)))
          .child(h_flex().gap(5).flex_wrap().text_size(11.5).children(ENDED[q.status] ? [div().text_color(t.blocked).child(ENDED[q.status])]
            : Object.values(STEPS).flatMap((l, i) => [i ? div().text_color(t.dim).child("›") : null,
              div().text_color(i === at && i < 3 ? t.working : i <= at ? t.foreground : t.dim).child(l)]).filter(Boolean))))
        .when(Boolean(q.result), (el) => el.child(div().text_size(12).text_color(t.muted).child("Resposta: " + q.result)))
        .when(mine && ACTIVE.includes(q.status), (el) => el.child(h_flex().gap(6).flex_wrap()
          .children(q.status === "sent" ? [b("ok-", "Aprovar", "accepted", "Aprovado.", true), b("no-", "Recusar", "declined", "Recusado.")]
            : [b("done-", "Concluir", "done", "Concluído.", true)])
          .child(this.button(t, "re-" + q.id, replying ? "Cancelar" : "Responder", (cx) => {
            h.reply = replying ? null : { slug: d.slug, ask: q };
            if (h.reply) this.compose.focus();
            cx.notify();
          })))));
  }

  message(t, m) {
    return h_flex().gap(9).items_start().flex_none().child(m.agent ? this.agent(t, 22) : this.face(t, m.who, 22))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().child(div().text_size(12.5).font_semibold().truncate().child(m.who))
          .child(div().text_size(11.5).text_color(t.dim).child(when(m.created_at))))
        .children(lines(m.body).map((l) => div().text_size(13).child(l))));
  }

  list(t) {
    const h = this.hub, q = this.search.value().trim().toLowerCase(), all = this.filter === "all";
    const match = (s) => !q || (s || "").toLowerCase().includes(q);
    const waiting = (d) => h.asks(d, null).concat(...d.people.map((p) => h.asks(d, p))).filter((a) => h.toMe(d, a) && a.status === "sent").length;
    const chip = (key, label, slug, n) => h_flex().id("f-" + key).h(24).px(8).gap(6).items_center().rounded(6).cursor_pointer().text_size(12)
      .bg(this.filter === key ? t.selected : t.chrome).text_color(this.filter === key ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.filter = key; localStorage.setItem("filter", key); cx.notify(); })
      .child(slug ? this.org(slug, 14) : div()).child(label)
      .when(n > 0, (el) => el.child(div().px(5).rounded(7).bg(t.blocked).text_color("#fff").text_size(10).child(String(n))));

    const body = v_flex().id("mm-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8);
    for (const d of h.companies.filter((d) => all || d.slug === this.filter)) {
      body.child(this.section(t, d.name, d.slug));
      if (d.error) body.child(div().px(16).py(4).text_size(12).text_color(t.blocked).child(d.error));
      const own = h.asks(d, null).filter((a) => ACTIVE.includes(a.status));
      if (own.length && match("seus agentes")) {
        const n = own.filter((a) => a.status === "sent").length;
        body.child(this.row(t, "own-" + d.slug, { icon: this.agent(t, 24), name: "Seus agentes", time: own[0].created_at, unread: n > 0,
          last: (n ? n + " esperando você · " : "") + own[0].title, open: { slug: d.slug, kind: "own", title: "Seus agentes" } }));
      }
      const group = d.convs.find((c) => c.kind === "group");
      if (group && match("geral")) body.child(this.row(t, "g-" + d.slug, { icon: this.glyph(t, 24, "#"), name: "geral", time: group.last_message_at,
        unread: h.unread(group), last: this.preview(group), open: { slug: d.slug, kind: "group", title: "geral", channel: group.channel, with: "#" + group.channel } }));
      const people = d.people.filter((p) => match(p.name)).map((p) => {
        const c = d.convs.find((c) => c.kind === "dm" && c.handle === p.handle), asks = h.asks(d, p);
        const newer = asks.find((a) => a.created_at > (c?.last_message_at ?? ""));
        return { p, c, newer, waiting: asks.some((a) => h.toMe(d, a) && a.status === "sent"), time: newer?.created_at ?? c?.last_message_at ?? "" };
      }).sort((a, b) => b.time.localeCompare(a.time) || a.p.name.localeCompare(b.p.name));
      for (const { p, c, newer, waiting, time } of people) body.child(this.row(t, "p-" + d.slug + p.handle, {
        icon: this.face(t, p.name, 24, p.online), name: p.name, time, unread: h.unread(c) || waiting,
        last: newer ? (h.toMe(d, newer) ? "pediu: " : "você pediu: ") + newer.title : this.preview(c) || (p.agents.length ? plural(p.agents.length, "agente", "agentes") : "@" + p.handle),
        open: { slug: d.slug, kind: "dm", title: p.name, with: "@" + p.handle, person: p.handle } }));
    }
    if (!h.companies.length) body.child(div().px(16).py(10).text_size(12.5).text_color(t.dim).child(h.hint || "Nenhuma empresa no Megamind."));

    return v_flex().size_full().child(this.header(t, "Megamind"))
      .child(stop(v_flex().flex_1().min_h(0))
        .when(h.companies.length > 1, (el) => el.child(h_flex().px(14).pb(6).gap(4).flex_wrap()
          .child(chip("all", "Tudo", null, 0)).children(h.companies.map((d) => chip(d.slug, d.name, d.slug, waiting(d) + d.convs.filter((c) => h.unread(c)).length)))))
        .child(body).child(this.field(t, this.search, svg(ICON("search")).size(13).text_color(t.dim))));
  }

  conversation(t) {
    const h = this.hub, o = h.open, d = h.company(o.slug), p = d?.people.find((x) => x.handle === o.person);
    const items = [...h.messages, ...(!d ? [] : o.kind === "own" ? h.asks(d, null) : p ? h.asks(d, p) : [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (h.fresh) { h.fresh = false; this.scroll.scroll_to_item(items.length - 1); }
    const note = o.kind === "own" && !h.reply && "Responda pelos botões de cada pedido.";
    return v_flex().size_full()
      .child(this.header(t, o.title, (d?.name ?? "") + (p?.agents.length ? " · " + plural(p.agents.length, "agente", "agentes") : ""),
        (_e, cx) => { h.open = h.reply = null; cx.notify(); }))
      .child(stop(v_flex().flex_1().min_h(0))
        .children((p?.agents ?? []).map((a) => h_flex().pl(44).pr(14).h(24).gap(7).items_center().text_size(12.5)
          .child(svg("icons/pi.svg").size(12).text_color(t.muted)).child(div().flex_1().truncate().child(a.label || "Agente"))
          .child(a.state === "working" ? svg(ICON("spinner")).size(11).text_color(t.working).spin(900)
            : div().size(7).mx(2).rounded(4).border(1.3).border_color(t[a.state] ?? t.dim))))
        .child(div().h(1).flex_none().bg(t.border))
        .child(v_flex().id("mm-messages").flex_1().min_h(0).px(14).pt(8).gap(10).overflow_y_scrollbar().track_scroll(this.scroll)
          .children(items.map((m) => m.title !== undefined ? this.ask(t, d, m) : this.message(t, m)))
          .when(!items.length, (el) => el.child(div().py(6).text_size(12.5).text_color(t.dim).child("Nenhuma mensagem ainda."))))
        .when(Boolean(h.error), (el) => el.child(div().px(14).text_size(12).text_color(t.blocked).child(h.error)))
        .when(Boolean(h.reply), (el) => el.child(div().px(14).text_size(12).text_color(t.muted).truncate().child("Resposta ao pedido: " + h.reply.ask.title)))
        .child(note ? div().m(8).px(10).py(9).rounded(8).bg(t.raised).text_size(12.5).text_color(t.dim).child(note)
          : this.field(t, this.compose, null, div().text_size(11.5).text_color(t.dim).child(h.busy ? "…" : "⏎"))));
  }

  render() {
    return v_flex().id("mm-space").size_full().bg(theme().chrome).text_color(theme().foreground).text_size(13)
      .child(this.hub.open ? this.conversation(theme()) : this.list(theme()));
  }
}
