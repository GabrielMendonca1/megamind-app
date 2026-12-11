import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, panes, theme, checking, shared, openOverlay } from "herdr";
import { mmApi, mmCall } from "./mm.js";

// Megamind sidebar: company icons on top, then projects with their sessions.
const get = (api, path) => mmCall(api, "GET", path);
const norm = (p) => (p || "").replace(/\/+$/, "");
const inside = (cwd, folder) => Boolean(folder) && (norm(cwd) === norm(folder) || norm(cwd).startsWith(norm(folder) + "/"));
const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
const PALETTE = ["#3b2f63:#c9b8ff", "#1f3b37:#8ee0cf", "#4a2a22:#ffb59c", "#2a3550:#a8c3ff", "#45391c:#f2d27a"];

function ago(ms) {
  if (!ms) return "";
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return "<1m";
  if (m < 60) return m + "m";
  const h = Math.round(m / 60);
  return h < 24 ? h + "h" : Math.round(h / 24) + "d";
}

export default class MegamindProjects extends View {
  init(_props, cx) {
    this.companies = [];
    this.projects = {}; // slug -> [project]
    this.company = localStorage.getItem("company");
    this.sessions = [];
    this.error = null;
    this.showOff = false;
    this.folded = {};
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, (cx) => this.refresh(cx));
    cx.timer.every(60000, (cx) => cx.notify()); // "há X min"
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) {
          this.onboard();
          throw new Error("O Megamind (mm) não está instalado.");
        }
        const status = await get(api, "/v1/status");
        if (!status.signed_in) {
          this.onboard();
          throw new Error("Você ainda não entrou no Megamind.");
        }
        this.companies = (await get(api, "/v1/companies")).filter((c) => c.enrolled);
        if (!this.companies.some((c) => c.slug === this.company)) this.company = this.companies[0]?.slug ?? null;
        for (const c of this.companies) this.projects[c.slug] = await get(api, "/v1/companies/" + c.slug + "/projects");
        this.sessions = (await get(api, "/v1/local/sessions")).items ?? [];
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  onboard() {
    if (this.asked || shared("mm.onboard")) return;
    this.asked = true;
    openOverlay({ mod: "mm-onboard", kind: "dialog", width: 480, height: 340 });
  }

  // Agents running inside a project's folder, most urgent first.
  agentsOf(project, cwdOf) {
    return agents()
      .filter((a) => inside(cwdOf[a.pane], project.folder))
      .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4) || (b.since ?? 0) - (a.since ?? 0));
  }

  view(slug, cwdOf) {
    const list = (this.projects[slug] ?? []).filter((p) => p.folder).map((p) => {
      const mine = this.agentsOf(p, cwdOf);
      const status = mine[0]?.status ?? (spaces().some((s) => inside(s.folder, p.folder)) ? "idle" : null);
      return { p, mine, status };
    });
    list.sort((a, b) => (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || (a.p.title || a.p.id).localeCompare(b.p.title || b.p.id));
    return list;
  }

  open(project) {
    const space = spaces().find((s) => norm(s.folder) === norm(project.folder));
    if (space) run("space.select", { id: space.id });
    else run("space.new", { name: project.title || project.id, folder: norm(project.folder), argv: ["pi"] });
  }

  label(a, cwd) {
    const s = this.sessions.find((x) => norm(x.cwd) === norm(cwd) && x.note);
    return s?.note || a.pane_name || a.title || a.tab_name || "sessão";
  }

  chip(c, t, urgent) {
    const [bg, fg] = PALETTE[this.companies.indexOf(c) % PALETTE.length].split(":");
    const on = c.slug === this.company;
    const name = c.name || c.slug;
    return div().id("c-" + c.slug).relative().w(28).h(28).rounded(8).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer()
      .bg(on ? bg : t.raised).text_color(on ? fg : t.muted)
      .hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => {
        this.company = c.slug;
        localStorage.setItem("company", c.slug);
        cx.notify();
      })
      .child(name.slice(0, 2).toUpperCase())
      .when(urgent, (el) => el.child(div().absolute().top(-2).right(-2).w(9).h(9).rounded(5).bg(t.blocked).border_2().border_color(t.chrome)));
  }

  section(t, title, right, color) {
    return h_flex().px(14).pt(10).pb(4).items_center().text_size(12.5).text_color(color ?? t.muted)
      .child(div().flex_1().child(title)).when(Boolean(right), (el) => el.child(div().text_size(12).text_color(t.dim).child(right)));
  }

  projectRow(t, item, cwdOf) {
    const { p, mine, status } = item;
    const space = spaces().find((s) => inside(s.folder, p.folder));
    const folded = this.folded[p.id];
    return v_flex()
      .child(h_flex().id("p-" + p.id).mx(6).px(8).py(5).gap(9).items_center().rounded(7)
        .bg(space?.active ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (mine.length) this.folded[p.id] = !folded;
          this.open(p);
          cx.notify();
        })
        .child(div().w(7).h(7).rounded(4).flex_none().bg(status ? t[status] : t.chrome).when(!status, (el) => el.border_1().border_color(t.dim)))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(p.title || p.id))
        .when(Boolean(space?.branch), (el) => el.child(div().text_size(12).text_color(t.dim).child(space.branch))))
      .when(!folded, (el) => el.children(mine.slice(0, 4).map((a) =>
        h_flex().id("a-" + a.address).ml(26).mr(6).pl(8).pr(8).py(3).gap(8).border_l_1().border_color(t.border)
          .hover((s) => s.bg(t.hover)).on_click(() => run("agent.focus", { terminal: a.address }))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(a.status === "blocked" ? t.foreground : t.muted).child(this.label(a, cwdOf[a.pane])))
          .child(div().text_size(11.5).text_color(t.dim).child(ago(a.since))))));
  }

  render(cx) {
    const t = theme();
    const cwdOf = Object.fromEntries((panes() ?? []).map((p) => [p.pane, p.cwd]));
    const views = Object.fromEntries(this.companies.map((c) => [c.slug, this.view(c.slug, cwdOf)]));
    const items = views[this.company] ?? [];
    const need = items.filter((i) => i.status === "blocked");
    const rest = items.filter((i) => i.status !== "blocked");
    const off = (this.projects[this.company] ?? []).filter((p) => !p.folder);
    const current = this.companies.find((c) => c.slug === this.company);
    return v_flex().id("root").size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().px(14).pt(8).pb(6).gap(6).items_center()
        .children(this.companies.map((c) => this.chip(c, t, (views[c.slug] ?? []).some((i) => i.status === "blocked")))))
      .when(Boolean(this.error), (el) => el.child(div().id("mm-err").mx(6).px(8).py(6).rounded(7).text_size(12.5).text_color(t.blocked)
        .hover((s) => s.bg(t.hover)).on_click(() => openOverlay({ mod: "mm-onboard", kind: "dialog", width: 480, height: 340 })).child(this.error)))
      .child(v_flex().id("list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .when(need.length > 0, (el) => el.child(this.section(t, "⚑ Precisa de você", null, t.blocked)).children(need.map((i) => this.projectRow(t, i, cwdOf))))
        .child(this.section(t, "Projetos" + (current ? " · " + (current.name || current.slug) : ""), String(rest.length)))
        .children(rest.map((i) => this.projectRow(t, i, cwdOf)))
        .when(off.length > 0, (el) => el
          .child(div().id("mm-off").px(14).py(6).text_size(12).text_color(t.dim).hover((s) => s.text_color(t.muted))
            .on_click((_e, cx) => { this.showOff = !this.showOff; cx.notify(); })
            .child((this.showOff ? "− " : "+ ") + off.length + " sem pasta nesta máquina"))
          .when(this.showOff, (el) => el.children(off.map((p) =>
            h_flex().mx(6).px(8).py(4).gap(9).items_center()
              .child(div().w(7).h(7).rounded(4).border_1().border_color(t.dim))
              .child(div().flex_1().truncate().text_size(12.5).text_color(t.dim).child(p.title || p.id)))))));
  }
}
