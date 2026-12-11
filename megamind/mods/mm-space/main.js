import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { run, theme, shared, setShared, checking, openOverlay } from "herdr";
import { Hub } from "./chat.js";
import { endpoint } from "./api.js";
import { openEvents } from "./events.js";
import { openInbox } from "./inbox.js";

// Right column: the Megamind chat (prototype: megamind/prototypes/megamind-chat.html).
const ICON = (name) => "mods/workspace-chrome/" + name + ".svg";
const FACES = ["#b9d6f5", "#f4cfa4", "#c4e5b7", "#dcc6f1", "#f3c1c1", "#c9e3e6"];
const hue = (s) => FACES[[...(s || "")].reduce((n, ch) => n + ch.charCodeAt(0), 0) % FACES.length];
const initials = (s) => (s || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

function when(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d.getTime())) return "";
  const now = new Date(), pad = (n) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return pad(d.getHours()) + ":" + pad(d.getMinutes());
  if (now - d < 2 * 86400000 && new Date(now - 86400000).toDateString() === d.toDateString()) return "ontem";
  return pad(d.getDate()) + "/" + pad(d.getMonth() + 1);
}

export function newSpace(props) {
  openOverlay({ mod: "mm-new-space", kind: "dialog", width: 500, height: 540, props });
}

export default class MegamindChat extends View {
  init(_props, cx) {
    this.hub = new Hub();
    this.filter = localStorage.getItem("filter") || "all";
    this.search = InputState.new({ placeholder: "Buscar pessoa ou conversa" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.compose = InputState.new({ placeholder: "Escreva uma mensagem…" });
    this.compose.on("submit", (_e, cx) => this.send(cx));
    this.scroll = ScrollHandle.new();
    if (checking()) return;
    this.hub.refresh(cx, shared("mm.catalog"));
    this.listen(cx);
    cx.timer.every(5000, (cx) => { this.hub.refresh(cx, shared("mm.catalog")); this.listen(cx); });
  }

  async close() { this.stream?.close(); }

  // Subscribes as the App that opens agents (inbox_open) and refreshes on chat hints.
  listen(cx) {
    if (this.stream || this.connecting) return;
    this.connecting = true;
    cx.spawn(async (cx) => {
      try {
        const api = await endpoint();
        if (!api) return;
        this.stream = await openEvents(api, "inbox_open", (kind, data) => {
          if (kind === "chat") this.hub.refresh(cx, shared("mm.catalog"));
          if (kind === "inbox_open") this.inbox(cx, api, data);
        });
        this.connecting = false;
        await this.stream.run();
      } catch (e) {
        console.warn("mm-space events", e);
      } finally { this.stream = null; this.connecting = false; }
    });
  }

  inbox(cx, api, ev) {
    // Several copies of this panel may listen; the first one claims the item.
    const done = shared("mm.inbox") ?? [];
    if (done.includes(ev.id)) return;
    setShared("mm.inbox", [ev.id, ...done].slice(0, 30));
    let result;
    try { result = { ok: true, terminal_handle: openInbox(ev) }; }
    catch (e) { console.warn("inbox_open", e); result = { ok: false, error_code: "app_failed" }; }
    cx.spawn(async () => {
      await fetch(api.url + "/v1/inbox-open/" + encodeURIComponent(ev.id) + "/result", { method: "POST",
        headers: { Authorization: "Bearer " + api.token, "Content-Type": "application/json" }, body: JSON.stringify(result) }).catch(() => null);
    });
    this.hub.refresh(cx, shared("mm.catalog"));
  }

  send(cx) {
    const text = this.compose.value();
    this.hub.send(cx, text, () => { if (this.compose.value() === text) this.compose.set_value(""); });
  }

  open(cx, o) {
    this.compose.set_value("");
    this.hub.show(cx, o);
    cx.notify();
  }

  // UI pieces
  button(t, id, title, action, primary = false) {
    return div().id(id).px(9).py(3).rounded(6).flex_none().cursor_pointer().text_size(12)
      .bg(primary ? t.solid ?? t.foreground : t.raised).text_color(primary ? t.solid_foreground ?? t.background : t.foreground)
      .hover((s) => s.opacity(0.85)).child(title)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation?.(); action(cx); });
  }

  face(t, name, size = 24, online = false) {
    return div().relative().size(size).rounded(size / 2).flex_none().bg(hue(name)).text_color("#1b1b1e")
      .flex().items_center().justify_center().text_size(size * 0.38).font_semibold().child(initials(name))
      .when(online, (el) => el.child(div().absolute().right(-1).bottom(-1).size(8).rounded(4).bg("#3aa76d").border(1.5).border_color(t.chrome)));
  }

  hash(t, size = 24) {
    return div().size(size).rounded(7).flex_none().bg(t.raised).text_color(t.muted).flex().items_center().justify_center().child("#");
  }

  org(slug, size = 14) {
    const a = shared("mm.catalog")?.avatar?.[slug];
    return a ? image(a).size(size).rounded(3).flex_none() : div().size(0);
  }

  status(t, s) {
    if (s === "working") return svg(ICON("spinner")).size(11).flex_none().text_color(t.working).spin(900);
    if (s === "idle") return div().size(7).mx(2).flex_none().rounded(4).border(1.3).border_color(t.idle ?? t.dim);
    return div().size(7).mx(2).flex_none().rounded(4).bg(t[s] ?? t.dim);
  }

  section(t, title, count) {
    return h_flex().px(16).pt(12).pb(5).gap(6).items_center().text_size(12.5).text_color(t.muted)
      .child(title).when(count !== undefined, (el) => el.child(div().text_color(t.dim).child(String(count))));
  }

  row(t, id, o) {
    return h_flex().id(id).mx(8).px(8).h(40).gap(10).items_center().rounded(7).cursor_pointer().flex_none()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => o.click(cx))
      .child(o.icon)
      .child(v_flex().flex_1().min_w(0)
        .child(h_flex().gap(6).items_center().text_size(13)
          .child(div().truncate().when(o.unread, (el) => el.font_semibold()).child(o.name))
          .when(Boolean(o.org), (el) => el.child(this.org(o.org, 12)))
          .child(div().flex_1())
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(o.time || "")))
        .child(div().truncate().text_size(12).text_color(o.unread ? t.foreground : t.muted).child(o.last || "")))
      .when(Boolean(o.right), (el) => el.child(o.right))
      .when(o.unread, (el) => el.child(div().size(7).rounded(4).flex_none().bg(t.done)));
  }

  preview(c) {
    const m = c?.last_message;
    if (!m) return "";
    return (m.author_name ? m.author_name + ": " : "") + (m.body_placeholder ? "📎 arquivo" : m.body);
  }

  // A request inside the conversation (prototype "Pedido ao agente"): title, body, progress, and
  // the answers when it is addressed to me. Collapsed to one line of body; click expands.
  ask(t, d, q) {
    const h = this.hub, mine = h.toMe(d, q) || h.selfAsks(d).includes(q), open = this.expanded?.has(q.id);
    const replying = h.reply?.ask.id === q.id, active = ["sent", "accepted", "in_progress"].includes(q.status);
    const lines = (q.body || "").replace(/\*\*/g, "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const steps = ["sent", "accepted", "in_progress", "done"], at = steps.indexOf(q.status);
    const label = { sent: "enviado", accepted: "aceito", in_progress: "em andamento", done: "feito" };
    const ended = { declined: "recusado", failed: "falhou", expired: "expirou" }[q.status];
    const who = mine ? (q.from_label || "agente") : "Pedido ao agente de " + (q.to_owner_name || q.to_label || "");
    return h_flex().gap(9).items_start().flex_none()
      .child(div().size(22).rounded(11).flex_none().bg(t.raised).flex().items_center().justify_center()
        .child(svg("icons/pi.svg").size(12).text_color(t.foreground)))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().text_size(12.5).font_semibold().truncate().child(who))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(when(q.created_at))))
        .child(v_flex().id("ask-" + q.id).p(9).gap(4).rounded(8).cursor_pointer().bg(t.surface ?? t.background).border(1)
          .border_color(replying ? t.accent : t.border)
          .on_click((_e, cx) => { this.expanded = this.expanded ?? new Set(); open ? this.expanded.delete(q.id) : this.expanded.add(q.id); cx.notify(); })
          .child(div().text_size(13).font_semibold().when(!open, (el) => el.truncate()).child(q.title))
          .when(!open && lines.length > 0, (el) => el.child(div().text_size(12.5).text_color(t.muted).truncate().child(lines[0])))
          .when(open, (el) => el.child(v_flex().id("ask-body-" + q.id).max_h(260).overflow_y_scrollbar().gap(4)
            .children(lines.map((l) => div().text_size(12.5).text_color(t.muted).child(l)))))
          .child(h_flex().gap(5).items_center().flex_wrap().text_size(11.5)
            .when(Boolean(ended), (el) => el.child(div().text_color(t.blocked).child(ended)))
            .when(!ended, (el) => el.children(steps.flatMap((k, i) => [
              ...(i ? [div().text_color(t.dim).child("›")] : []),
              div().text_color(i === at && k !== "done" ? t.working : i <= at ? t.foreground : t.dim).child(label[k])])))))
        .when(Boolean(q.result), (el) => el.child(div().text_size(12).text_color(t.muted).child("Resposta: " + q.result)))
        .when(mine && active, (el) => el.child(h_flex().gap(6).flex_wrap()
          .when(q.status === "sent", (el) => el.child(this.button(t, "ok-" + q.id, "Aprovar", (cx) => h.answer(cx, d.slug, q, "accepted", "Aprovado."), true))
            .child(this.button(t, "no-" + q.id, "Recusar", (cx) => h.answer(cx, d.slug, q, "declined", "Recusado."))))
          .when(q.status !== "sent", (el) => el.child(this.button(t, "done-" + q.id, "Concluir", (cx) => h.answer(cx, d.slug, q, "done", "Concluído."), true)))
          .child(this.button(t, "re-" + q.id, replying ? "Cancelar" : "Responder", (cx) => {
            h.reply = replying ? null : { slug: d.slug, ask: q };
            if (h.reply) this.compose.focus();
            cx.notify();
          })))));
  }

  composer(t, placeholderNote) {
    const h = this.hub;
    return v_flex().flex_none()
      .when(Boolean(h.error), (el) => el.child(div().px(14).pb(4).text_size(12).text_color(t.blocked).child(h.error)))
      .when(Boolean(h.reply), (el) => el.child(div().px(14).pb(2).text_size(12).text_color(t.muted).child("Resposta ao pedido: " + h.reply.ask.title)))
      .when(Boolean(placeholderNote), (el) => el.child(div().m(8).px(10).py(9).rounded(8).bg(t.raised).text_size(12.5).text_color(t.dim).child(placeholderNote)))
      .when(!placeholderNote, (el) => el.child(h_flex().m(8).h(36).px(10).gap(6).rounded(8).bg(t.raised).items_center()
        .child(Input.new(this.compose).flex_1().min_w(0).text_color(t.foreground))
        .child(div().text_size(11.5).text_color(t.dim).child(h.busy ? "…" : "⏎"))));
  }

  body(el) { return el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()); }

  header(t, title, sub, back) {
    return h_flex().h(46).flex_none().pl(back ? 8 : 14).pr(8).gap(8).items_center()
      .when(Boolean(back), (el) => el.child(div().id("mm-back").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).p(4).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(back).child(svg(ICON("chevron-left")).size(14).text_color(t.muted))))
      .when(!back, (el) => el.child(svg("mods/mm-space/chat.svg").size(15).text_color(t.muted)))
      .child(div().flex_none().max_w(170).truncate().font_semibold().child(title))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(sub || ""))
      .child(div().id("mm-space-x").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).p(4).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => run("layout.hide", { id: "space-side" }))
        .child(svg(ICON("panel-right")).size(15).text_color(t.muted)));
  }

  list(t) {
    const h = this.hub, q = this.search.value().trim().toLowerCase();
    const shown = h.companies.filter((d) => this.filter === "all" || d.slug === this.filter);
    const match = (s) => !q || (s || "").toLowerCase().includes(q);
    const badge = (d) => h.pending(d).length + d.convs.filter((c) => h.unread(c)).length;
    const chip = (key, label, slug, n) => h_flex().id("f-" + key).h(24).px(8).gap(6).items_center().rounded(6).cursor_pointer().text_size(12)
      .bg(this.filter === key ? t.selected : t.chrome).text_color(this.filter === key ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.filter = key; localStorage.setItem("filter", key); cx.notify(); })
      .when(Boolean(slug), (el) => el.child(this.org(slug, 14))).child(label)
      .when(n > 0, (el) => el.child(div().px(5).rounded(7).bg(t.blocked).text_color("#fff").text_size(10).child(String(n))));

    const body = v_flex().id("mm-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8);
    for (const d of shown) {
      const own = h.selfAsks(d).filter((a) => ["sent", "accepted", "in_progress"].includes(a.status));
      if (!own.length || !match("seus agentes")) continue;
      const waiting = own.filter((a) => a.status === "sent").length, last = own[0];
      body.child(this.row(t, "own-" + d.slug, { icon: div().size(24).rounded(12).flex_none().bg(t.raised).flex().items_center().justify_center()
        .child(svg("icons/pi.svg").size(12).text_color(t.foreground)), name: "Seus agentes", org: this.filter === "all" ? d.slug : null,
        time: when(last.created_at), unread: waiting > 0, last: (waiting ? waiting + " esperando você · " : "") + last.title,
        click: (cx) => this.open(cx, { slug: d.slug, kind: "own", title: "Seus agentes" }) }));
    }
    const spaces = shown.flatMap((d) => d.spaces.filter((s) => match(s.name)).map((s) => [d, s]));
    if (spaces.length) {
      body.child(this.section(t, "Spaces"));
      for (const [d, s] of spaces) {
        const channel = "space:" + s.id, c = h.conv(d, channel), joined = s.members.some((m) => m.id === d.me);
        const working = s.members.flatMap((m) => m.agents).filter((a) => a.state === "working").length;
        body.child(this.row(t, "s-" + s.id, {
          icon: this.hash(t), name: s.name, org: this.filter === "all" ? d.slug : null, time: when(c?.last_message_at), unread: h.unread(c),
          last: this.preview(c) || (s.members.length + (s.members.length === 1 ? " pessoa" : " pessoas") + (working ? " · " + working + " trabalhando" : "")),
          right: joined ? null : this.button(t, "join-" + s.id, "Entrar", (cx) => h.join(cx, d.slug, s)),
          click: (cx) => this.open(cx, { slug: d.slug, channel, kind: "space", title: s.name, joined, to: joined ? channel : null, space: s.id }),
        }));
      }
    }
    for (const d of shown) {
      const group = d.convs.find((c) => c.kind === "group");
      const dms = d.people.filter((p) => p.id !== d.me && match(p.name || p.handle)).map((p) => [p, d.convs.find((c) => c.kind === "dm" && c.handle && c.handle === p.handle)])
        .sort((a, b) => (b[1]?.last_message_at ?? "").localeCompare(a[1]?.last_message_at ?? "") || (a[0].name || a[0].handle).localeCompare(b[0].name || b[0].handle));
      body.child(h_flex().pr(12).items_center().child(this.section(t, d.name)).child(div().flex_1()).child(this.org(d.slug, 14)));
      if (d.unsupported) { body.child(div().px(16).py(4).text_size(12.5).text_color(t.dim).child("Ainda não disponível neste hub.")); continue; }
      if (d.error) body.child(div().px(16).py(4).text_size(12).text_color(t.blocked).child(d.error));
      if (group && match("geral")) body.child(this.row(t, "g-" + d.slug, { icon: this.hash(t), name: "geral", time: when(group.last_message_at), unread: h.unread(group),
        last: this.preview(group), click: (cx) => this.open(cx, { slug: d.slug, channel: group.channel, kind: "group", title: "geral", to: d.legacy ? "#" + group.channel : null, with: "#" + group.channel }) }));
      for (const [p, c] of dms) {
        const name = p.name || p.handle || "Pessoa", agents = h.agentsOf(d, p.id);
        const asks = h.asksWith(d, p), waiting = asks.filter((a) => h.toMe(d, a) && a.status === "sent");
        const newer = asks.find((a) => a.created_at > (c?.last_message_at ?? ""));
        body.child(this.row(t, "p-" + d.slug + p.id, { icon: this.face(t, name, 24, p.online ?? agents.length > 0), name,
          time: when(newer?.created_at ?? c?.last_message_at), unread: h.unread(c) || waiting.length > 0,
          last: (newer ? (h.toMe(d, newer) ? "pediu: " : "você pediu: ") + newer.title : "") || this.preview(c) || (agents.length ? agents.length + (agents.length === 1 ? " agente" : " agentes") : p.handle ? "@" + p.handle : ""),
          click: (cx) => p.handle && this.open(cx, { slug: d.slug, channel: c?.channel ?? "@" + p.handle, kind: "dm", title: name, to: "@" + p.handle, with: "@" + p.handle, user: p.id }) }));
      }
    }
    if (!h.companies.length) body.child(div().px(16).py(10).text_size(12.5).text_color(t.dim).child(h.hint || "Nenhuma empresa no Megamind."));

    return v_flex().size_full()
      .child(this.header(t, "Megamind"))
      .child(this.body(v_flex().flex_1().min_h(0)
      .when(h.companies.length > 1, (el) => el.child(h_flex().px(14).pb(6).gap(4).flex_wrap()
        .child(chip("all", "Tudo", null, 0)).children(h.companies.map((d) => chip(d.slug, d.name, d.slug, badge(d))))))
      .child(body)
      .when(Boolean(h.reply), (el) => el.child(this.composer(t)))
      .when(!h.reply, (el) => el.child(h_flex().m(8).h(34).px(10).gap(8).rounded(8).bg(t.raised).items_center().flex_none()
        .child(svg(ICON("search")).size(13).text_color(t.dim)).child(Input.new(this.search).flex_1().min_w(0).text_color(t.foreground))))));
  }

  // Messages and requests of this conversation, oldest first.
  thread(d, o) {
    const h = this.hub;
    const asks = o.kind === "own" ? h.selfAsks(d) : o.kind === "dm" ? h.asksWith(d, d.people.find((p) => p.id === o.user) ?? { id: o.user }) : [];
    return [...h.messages, ...asks].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
  }

  conversation(t) {
    const h = this.hub, o = h.open, d = h.company(o.slug);
    const space = o.kind === "space" ? d?.spaces.find((s) => s.id === o.space) : null;
    const agents = o.kind === "dm" ? h.agentsOf(d, o.user) : [];
    const names = new Map((d?.people ?? []).map((p) => [p.id, p.name || p.handle]));
    const sub = (d?.name ?? "") + (o.kind === "dm" && agents.length ? " · " + agents.length + (agents.length === 1 ? " agente" : " agentes") : "")
      + (space ? " · " + space.branch : "");
    if (h.fresh) { h.fresh = false; this.scroll.scroll_to_item(Math.max(0, h.messages.length - 1)); }
    const note = o.kind === "own" ? (h.reply ? null : "Responda pelos botões de cada pedido.") : o.kind === "group" && !o.to ? "O geral ainda não aceita mensagens pelo app." : o.kind === "space" && !o.joined ? "Entre no space para ler e escrever." : null;

    return v_flex().size_full()
      .child(this.header(t, o.title, sub, (_e, cx) => { h.open = null; h.reply = null; cx.notify(); }))
      .child(this.body(v_flex().flex_1().min_h(0)
      .children(agents.map((a) => h_flex().pl(44).pr(14).h(24).gap(7).items_center().text_size(12.5)
        .child(svg("icons/pi.svg").size(12).text_color(t.muted))
        .child(div().flex_1().truncate().child(a.note || a.label || "Agente"))
        .child(this.status(t, a.state))))
      .when(Boolean(space), (el) => el.child(h_flex().px(14).pb(6).gap(6).items_center().flex_wrap()
        .children(space.members.map((m) => h_flex().gap(5).items_center().text_size(12).text_color(t.muted)
          .child(this.face(t, names.get(m.id) || m.handle, 16)).child(names.get(m.id) || m.handle || "")))
        .when(!o.joined, (el) => el.child(this.button(t, "join-open", "Entrar", (cx) => h.join(cx, o.slug, space), true)))))
      .child(div().h(1).flex_none().bg(t.border))
      .child(v_flex().id("mm-messages").flex_1().min_h(0).px(14).pt(8).gap(10).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(this.thread(d, o).map((m) => m.title !== undefined ? this.ask(t, d, m) : (() => {
          const agent = m.author_kind === "agent", who = m.author_name || (agent ? "Agente" : "Pessoa");
          return h_flex().gap(9).items_start().flex_none()
            .child(agent ? div().size(22).rounded(11).flex_none().bg(t.raised).flex().items_center().justify_center()
              .child(svg("icons/pi.svg").size(12).text_color(t.foreground)) : this.face(t, who, 22))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(h_flex().gap(6).items_center().child(div().text_size(12.5).font_semibold().truncate().child(who))
                .child(div().text_size(11.5).text_color(t.dim).child(when(m.created_at))))
              .children((m.body || "").split(/\n+/).filter(Boolean).map((l) => div().text_size(13).child(l))));
        })()))
        .when(!this.thread(d, o).length, (el) => el.child(div().py(6).text_size(12.5).text_color(t.dim).child(note ? "" : "Nenhuma mensagem ainda."))))
      .child(this.composer(t, note))));
  }

  render(cx) {
    const t = theme();
    // The column is a window_drag block (main.json): only the header may move the window.
    return v_flex().id("mm-space").size_full().bg(t.chrome).text_color(t.foreground).text_size(13)
      .child(this.hub.open ? this.conversation(t) : this.list(t));
  }
}
