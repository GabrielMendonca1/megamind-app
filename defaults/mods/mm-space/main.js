import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, theme, shared, setShared, openOverlay } from "herdr";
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
    cx.timer.every(30000, (cx) => cx.notify()); // "há X min"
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

  toggleShared(space, info) {
    const meta = { ...(shared("mm.spaces") ?? {}) };
    meta[norm(space.folder)] = { company: info.company.slug, project: info.project.id, shared: !info.shared, name: space.name };
    setShared("mm.spaces", meta);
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

    return v_flex().id("mm-space").size_full().bg(t.chrome).text_color(t.foreground).text_size(13)
      // Header, level with the tab bar.
      .child(h_flex().h(46).flex_none().pl(12).pr(8).gap(9).items_center()
        .when(Boolean(avatar), (el) => el.child(image(avatar).size(16).rounded(4).flex_none()))
        .when(!avatar, (el) => el.child(svg(ICON("layers")).size(15).flex_none().text_color(t.muted)))
        .child(div().flex_none().max_w(140).truncate().font_semibold().child(space?.name ?? "—"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(where))
        .child(div().id("mm-space-x").p(4).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("layout.hide", { id: "space-side" }))
          .child(svg(ICON("panel-right")).size(15).text_color(t.muted))))
      .child(h_flex().pl(37).pr(12).gap(6).items_center().text_size(12).text_color(t.muted)
        .when(Boolean(space?.branch), (el) => el.child(svg(ICON("git-branch")).size(12).text_color(t.muted)).child(div().truncate().child(space.branch)))
        .child(div().flex_1())
        .when(Boolean(info), (el) => el.child(div().id("mm-vis").px(7).py(2).rounded(5).cursor_pointer()
          .bg(info.shared ? t.selected : t.chrome).border(1).border_color(t.border).hover((s) => s.bg(t.hover))
          .on_click(() => this.toggleShared(space, info))
          .child(info.shared ? "Compartilhado" : "Só eu"))))
      // Who is in the space.
      .child(this.section(t, "No space", 1, () => newSpace(info ? { company: info.company.slug, project: info.project.id } : {})))
      .child(h_flex().mx(8).px(8).h(29).gap(10).items_center()
        .child(div().size(20).rounded(10).flex_none().bg(t.raised).flex().items_center().justify_center().text_size(8.5).font_semibold()
          .child(me.slice(0, 2).toUpperCase()))
        .child(div().flex_1().truncate().child(me))
        .child(div().text_size(12).text_color(t.muted).child("você")))
      .children(mine.map((a) => h_flex().id("ag-" + a.address).mx(8).pl(38).pr(8).h(26).gap(9).items_center().rounded(6).cursor_pointer()
        .bg(a.focused ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
        .on_click(() => run("agent.focus", { terminal: a.address }))
        .child(this.icon(t, a))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(a.status === "blocked" ? t.blocked : t.foreground).child(this.label(a, cat)))
        .child(div().text_size(12).text_color(t.muted).child(ago(a.since)))
        .child(this.status(t, a.status))))
      .when(mine.length === 0, (el) => el.child(div().pl(54).pr(12).py(2).text_size(12).text_color(t.dim).child("Nenhum agente neste space.")))
      .when(Boolean(info?.shared), (el) => el.child(div().pl(54).pr(12).pt(6).text_size(12).text_color(t.dim)
        .child("Quem entrar neste space aparece aqui.")))
      // Conversation.
      .child(div().mt(10).h(1).flex_none().bg(t.border))
      .child(this.section(t, "Conversa"))
      .child(v_flex().flex_1().min_h(0).px(16).justify_end().pb(4)
        .child(div().text_size(12.5).text_color(t.dim).child(
          !info ? "Este space não é de um projeto do Megamind."
            : info.shared ? "A conversa do space aparece aqui assim que o chat do Megamind for ligado."
            : "Space só seu. Torne-o compartilhado para conversar com a equipe.")))
      .child(h_flex().m(8).h(34).flex_none().px(10).rounded(8).bg(t.raised).items_center().text_color(t.dim).text_size(12.5)
        .child(div().flex_1().truncate().child("Mensagem para " + (space?.name ?? "o space")))
        .child("⏎"));
  }
}
