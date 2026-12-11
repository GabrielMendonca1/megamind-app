import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, VirtualListScrollHandle } from "gpui-base";
import { run, spaces, agents, theme, shared, openOverlay } from "herdr";
import { Chat } from "./chat.js";
import { norm, projectOf } from "./spaces.js";

// Right panel: the shown space, who is working in it, and its conversation.
const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
const ICON = (name) => "mods/workspace-chrome/" + name + ".svg";

function ago(ms) {
  if (!ms) return "";
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  return h < 24 ? h + "h" : Math.floor(h / 24) + "d";
}

export function newSpace(props) {
  openOverlay({ mod: "mm-new-space", kind: "dialog", width: 500, height: 540, props });
}

export default class MegamindSpace extends View {
  init(_props, cx) {
    this.input = InputState.new({ placeholder: "Escreva uma mensagem…" });
    this.input.on("submit", (_, cx) => this.chat?.send(cx));
    this.scroll = VirtualListScrollHandle.new();
    cx.timer.every(5000, cx => this.chat?.refresh(cx));
  }

  status(t, s) {
    if (s === "working") return svg(ICON("spinner")).size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (s === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(t[s] ?? t.dim);
  }

  icon(t, a) {
    const p = a.program;
    if (!p?.icon) return div().size(13).flex_none();
    return p.tint ? svg(p.icon).size(13).flex_none().text_color(t.foreground) : image(p.icon).w(13).h(13).flex_none();
  }

  label(a, cat) {
    const s = (cat?.sessions ?? []).find((x) => x.note && norm(x.cwd) && a.title && a.title.includes(x.note));
    return s?.note || a.pane_name || a.tab_name || a.title || "sessão";
  }

  choose(cx, selection) {
    const c = this.chat;
    c.dispose();
    this.input.set_value("");
    this.chat = new Chat(c.space, c.info, c.email, c.meta, selection, this.input, this.scroll);
    this.chat.refresh(cx); cx.notify();
  }

  button(t, id, title, action, primary = false) {
    return div().id(id).px(7).py(3).rounded(5).cursor_pointer().bg(primary ? t.selected : t.raised)
      .hover(s => s.bg(t.hover)).text_size(12).child(title).on_click((_, cx) => action(cx));
  }

  person(t, name, self) {
    const initials = name.trim().split(/\s+/).map(s => s[0]).slice(0, 2).join("").toUpperCase();
    return h_flex().mx(8).px(8).h(29).gap(10).items_center()
      .child(div().size(20).rounded(10).flex_none().bg(t.raised).flex().items_center().justify_center().text_size(9).font_semibold().child(initials))
      .child(div().flex_1().truncate().child(name)).when(self, el => el.child(div().text_color(t.dim).child("você")));
  }

  picker(t, c) {
    const pick = (id, name, selection) => this.button(t, id, name, cx => this.choose(cx, selection));
    return v_flex().id("mm-picker").max_h(190).mx(12).gap(3).overflow_y_scrollbar()
      .child(pick("here", "Neste space", {}))
      .children(c.rooms.filter(r => r.id !== c.meta?.hub?.id).map(r => pick("room-" + r.id, r.name + " · " + r.branch, { room: r.id })))
      .children(c.dms.map(d => pick("dm-" + d.channel, "@" + d.handle + " · " + d.name, { dm: "@" + d.handle })))
      .children(c.people.filter(p => p.handle && !c.dms.some(d => d.handle === p.handle)).map(p => pick("p-" + p.id, "@" + p.handle, { dm: "@" + p.handle })));
  }

  message(t, c, m) {
    const agent = m.author_kind === "agent", who = m.author_name || (agent ? "Agente" : "Pessoa");
    const time = new Date(m.created_at);
    return h_flex().gap(7).items_start().flex_none().py(4)
      .child(div().size(20).rounded(agent ? 5 : 10).bg(t.raised).flex_none().flex().justify_center().items_center().text_size(10).child(agent ? "π" : who.slice(0, 1).toUpperCase()))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().items_center().gap(6).child(div().truncate().font_semibold().child(who))
          .child(div().text_size(11).text_color(t.dim).child(isNaN(time.getTime()) ? "" : [time.getHours(), time.getMinutes()].map(n => String(n).padStart(2, "0")).join(":"))))
        .child(div().child(m.body)));
  }

  // An agent's open request to me in this project (GET /me/requests): the server's "ask".
  ask(t, c, q) {
    const fresh = q.status === "sent";
    return v_flex().mx(8).p(8).gap(4).rounded(8).bg(t.raised).flex_none()
      .child(h_flex().gap(6).items_center().child("π").child(div().flex_1().truncate().font_semibold().child(q.from_label || "Agente"))
        .child(div().text_size(11).text_color(t.dim).child((q.from_owner_name || "") + (fresh ? "" : " · aceito"))))
      .child(div().font_semibold().child(q.title))
      .when(Boolean(q.body), el => el.child(div().text_color(t.muted).child(q.body)))
      .child(h_flex().gap(6)
        .when(fresh, el => el.child(this.button(t, "approve-" + q.id, "Aprovar", cx => c.answer(cx, q, "accepted", "Aprovado."), true))
          .child(this.button(t, "decline-" + q.id, "Recusar", cx => c.answer(cx, q, "declined", "Recusado."))))
        .when(!fresh, el => el.child(this.button(t, "done-" + q.id, "Concluir", cx => c.answer(cx, q, "done", "Concluído."), true)))
        .child(this.button(t, "reply-" + q.id, "Responder", cx => { c.reply = q; c.input.focus(); cx.notify(); })));
  }


  section(t, title, count, action) {
    return h_flex().px(16).pt(12).pb(6).gap(6).items_center().text_size(12.5).text_color(t.muted)
      .child(title)
      .when(count !== undefined, (el) => el.child(div().text_color(t.dim).child(String(count))))
      .child(div().flex_1())
      .when(Boolean(action), (el) => el.child(div().id("sec-" + title).p(2).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(action).child(svg(ICON("plus")).size(14).text_color(t.muted))));
  }

  render(cx) {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const cat = shared("mm.catalog");
    const info = projectOf(space, cat, shared("mm.spaces"));
    const mine = agents().filter((a) => a.space === space?.id)
      .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4) || (b.since ?? 0) - (a.since ?? 0));
    const me = cat?.name || (cat?.email ?? "").split("@")[0] || "Você";
    const avatar = info && cat?.avatar?.[info.company.slug];
    const where = info ? (info.company.name || info.company.slug) + " · " + (info.project.title || info.project.id) : "Sem projeto";

    const meta = shared("mm.spaces")?.[norm(space?.folder)];
    const key = JSON.stringify([space?.id, space?.name, space?.branch, info?.company.slug, info?.company.user, info?.project.id, cat?.email, meta]);
    if (this.key !== key) {
      this.key = key;
      this.chat?.dispose();
      this.chat = new Chat(space, info, cat?.email, meta, null, this.input, this.scroll);
      try { this.chat.refresh(cx); } catch (e) { console.warn("mm-space refresh", e); } // the 5 s timer retries
    }
    const c = this.chat, room = c.room;
    const members = room?.members ?? [];
    const isOwner = room && room.owner === info.company.user;
    const localAgents = !c.selection.room && (!room || c.joined);
    const membership = room ? (c.joined ? isOwner ? "Compartilhado" : "Sair" : "Entrar") : c.hasSpaces ? "Publicar" : info?.shared ? "Compartilhado" : "Só eu";
    const toggle = cx => {
      if (room && isOwner) { c.confirm = !c.confirm; cx.notify(); }
      else if (room) c.membership(cx, c.joined ? "leave" : "join");
      else if (c.hasSpaces && !c.meta?.hub && !c.selection.room) c.publish(cx);
      else if (c.client && !c.meta?.hub) c.save({ shared: !info.shared });
    };
    return v_flex().id("mm-space").size_full().bg(t.chrome).text_color(t.foreground).text_size(13)
      // Header, level with the tab bar.
      .child(h_flex().h(46).flex_none().pl(12).pr(8).gap(9).items_center()
        .when(Boolean(avatar), (el) => el.child(image(avatar).size(16).rounded(4).flex_none()))
        .when(!avatar, (el) => el.child(svg(ICON("layers")).size(15).flex_none().text_color(t.muted)))
        .child(div().flex_none().max_w(140).truncate().font_semibold().child(room?.name ?? space?.name ?? "—"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(where))
        .child(div().id("mm-space-x").p(4).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("layout.hide", { id: "space-side" }))
          .child(svg(ICON("panel-right")).size(15).text_color(t.muted))))
      .child(h_flex().pl(37).pr(12).gap(6).items_center().text_size(12).text_color(t.muted)
        .when(Boolean(room?.branch || space?.branch), (el) => el.child(svg(ICON("git-branch")).size(12).text_color(t.muted)).child(div().truncate().child(room?.branch || space.branch)))
        .child(div().flex_1())
        .when(Boolean(info), el => el.child(this.button(t, "mm-vis", membership, toggle, Boolean(room)))))
      .when(c.confirm, el => el.child(h_flex().mx(12).gap(6).items_center().child("Excluir do hub?")
        .child(this.button(t, "yes", "Excluir", cx => c.membership(cx, "delete")))
        .child(this.button(t, "no", "Cancelar", cx => { c.confirm = false; cx.notify(); }))))
      .child(this.section(t, "No space", room ? members.length : 1, () => newSpace(info ? { company: info.company.slug, project: info.project.id } : {})))
      .child(v_flex().id("mm-roster").max_h(200).overflow_y_scrollbar()
      .children(members.filter(p => !localAgents || p.id !== info.company.user).map(p => v_flex()
        .child(this.person(t, c.people.find(x => x.id === p.id)?.name || p.handle || "Pessoa", p.id === info.company.user))
        .children(p.agents.map(a => h_flex().pl(50).pr(14).h(25).gap(6).items_center().child("π")
          .child(div().flex_1().truncate().child(a.note || a.label || "Agente"))
          .child(div().text_color(t.dim).text_size(11).child(ago(Date.parse(a.last_seen)))).child(this.status(t, a.state))))))
      .when(localAgents, el => el.child(this.person(t, me, true))
      .children(mine.map((a) => h_flex().id("ag-" + a.address).mx(8).pl(38).pr(8).h(26).gap(9).items_center().rounded(6).cursor_pointer()
        .bg(a.focused ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
        .on_click(() => run("agent.focus", { terminal: a.address }))
        .child(this.icon(t, a))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(a.status === "blocked" ? t.blocked : t.foreground).child(this.label(a, cat)))
        .child(div().text_size(12).text_color(t.muted).child(ago(a.since)))
        .child(this.status(t, a.status))))
      .when(mine.length === 0, (el) => el.child(div().pl(54).pr(12).py(2).text_size(12).text_color(t.dim).child("Nenhum agente neste space.")))
      ))
      .child(div().mt(10).h(1).flex_none().bg(t.border))
      .child(h_flex().pr(12).items_center().child(this.section(t, "Conversa")).child(div().flex_1())
        .when(c.rooms.length > 0 || c.people.length > 0, el => el.child(this.button(t, "mm-choose", c.selection.dm || "Conversas ▾", cx => { c.picking = !c.picking; cx.notify(); }))))
      .when(c.picking, el => el.child(this.picker(t, c)))
      .children(c.asks.map(q => this.ask(t, c, q)))
      .child(v_flex().id("mm-messages").flex_1().min_h(0).px(14).overflow_y_scrollbar().track_scroll(c.scroll)
        .children(c.messages.map(m => this.message(t, c, m)))
        .when(!c.messages.length, el => el.child(div().py(8).text_size(12.5).text_color(t.dim).child(info ? c.hint : "Este space não é de um projeto do Megamind."))))
      .when(Boolean(c.error), el => el.child(div().px(14).text_color(t.blocked).child(c.error)))
      .when(Boolean(c.reply), el => el.child(this.button(t, "cancel-reply", "Resposta a " + (c.reply.author_name || c.reply.from_label || "agente") + " · cancelar", cx => { c.reply = null; cx.notify(); })))
      .when(Boolean(c.target || c.reply?.status), el => el.child(h_flex().m(8).h(34).flex_none().px(9).gap(6).rounded(8).bg(t.raised).items_center()
        .child(Input.new(c.input).flex_1().min_w(0).text_color(t.foreground))
        .child(this.button(t, "mm-send", c.busy ? "…" : "Enviar ↵", cx => c.send(cx)))));
  }
}
