import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, panes, theme, checking, shared, openOverlay, exec, appHome, readTextFile } from "herdr";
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

// The GitHub org of a company: the owner most of its project repos live under.
function orgOf(projects) {
  const count = {};
  for (const p of projects ?? []) for (const r of p.repos ?? []) {
    const m = /github\.com\/([^/]+)\//.exec(r);
    if (m) count[m[1]] = (count[m[1]] ?? 0) + 1;
  }
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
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
        await this.avatars();
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  // Downloads each company's GitHub org avatar once into data/mm-avatars.
  async avatars() {
    this.avatar = this.avatar ?? {};
    for (const c of this.companies) {
      const org = orgOf(this.projects[c.slug]);
      if (!org || this.avatar[c.slug]) continue;
      const rel = "data/mm-avatars/" + org + ".png";
      const file = appHome() + "/" + rel;
      if ((await readTextFile(file).catch(() => null)) === null) {
        await exec("mkdir", ["-p", appHome() + "/data/mm-avatars"]).catch(() => null);
        const r = await exec("curl", ["-fsSL", "--max-time", "15", "-o", file, "https://github.com/" + org + ".png?size=96"]).catch(() => null);
        if (!r || r.code !== 0) continue;
      }
      this.avatar[c.slug] = rel;
    }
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
    return s?.note || a.pane_name || a.tab_name || a.title || "sessão";
  }

  chip(c, t, urgent) {
    const [bg, fg] = PALETTE[this.companies.indexOf(c) % PALETTE.length].split(":");
    const on = c.slug === this.company;
    const name = c.name || c.slug;
    return div().id("c-" + c.slug).relative().w(28).h(28).rounded(8).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer()
      .bg(this.avatar?.[c.slug] ? t.chrome : on ? bg : t.raised).text_color(on ? fg : t.muted)
      .hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => {
        this.company = c.slug;
        localStorage.setItem("company", c.slug);
        cx.notify();
      })
      .when(Boolean(this.avatar?.[c.slug]), (el) => el.child(image(this.avatar[c.slug]).size(on ? 28 : 24).rounded(7).opacity(on ? 1 : 0.55)))
      .when(!this.avatar?.[c.slug], (el) => el.child(name.slice(0, 2).toUpperCase()))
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
        .when(Boolean(space?.branch), (el) => el.child(div().max_w(110).truncate().text_size(12).text_color(t.dim).child(space.branch))))
      .when(!folded, (el) => el.children(mine.slice(0, 4).map((a) => this.sessionRow(t, a, cwdOf[a.pane]))));
  }

  // Spaces that belong to no catalog project here, with their agents.
  others(cwdOf) {
    const all = Object.values(this.projects).flat().filter((p) => p.folder);
    return spaces()
      .filter((sp) => !all.some((p) => inside(sp.folder, p.folder)))
      .map((sp) => ({
        sp,
        mine: agents().filter((a) => a.space === sp.id && !all.some((p) => inside(cwdOf[a.pane], p.folder)))
          .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4)),
      }));
  }

  sessionRow(t, a, cwd) {
    return h_flex().id("a-" + a.address).ml(25).mr(6).pl(10).pr(8).py(3).gap(8).items_center().border_l_1().border_color(t.border)
      .rounded_r(6).hover((s) => s.bg(t.hover)).on_click(() => run("agent.focus", { terminal: a.address }))
      .child(div().w(6).h(6).rounded(3).flex_none().bg(t[a.status] ?? t.idle))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(a.status === "blocked" ? t.foreground : t.muted).child(this.label(a, cwd)))
      .child(div().text_size(11.5).text_color(t.dim).child(ago(a.since)));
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
    const others = this.others(cwdOf);
    return v_flex().id("root").size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().id("mm-search").mx(8).mt(4).mb(6).px(10).py(6).rounded(8).bg(t.raised).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover)).on_click(() => run("app.palette"))
        .child(div().flex_1().text_size(13).text_color(t.muted).child("Buscar ou rodar"))
        .child(div().text_size(12).text_color(t.dim).child("⇧⌘P")))
      .child(h_flex().px(12).pt(2).pb(8).gap(6).items_center()
        .children(this.companies.map((c) => this.chip(c, t, (views[c.slug] ?? []).some((i) => i.status === "blocked"))))
        .child(div().flex_1().pl(4).truncate().text_size(13).font_semibold().child(current ? current.name || current.slug : ""))
        .child(div().id("mm-new").w(22).h(22).rounded(6).flex().items_center().justify_center().text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => run("space.new")).child("+")))
      .when(Boolean(this.error), (el) => el.child(div().id("mm-err").mx(6).px(8).py(6).rounded(7).text_size(12.5).text_color(t.blocked)
        .hover((s) => s.bg(t.hover)).on_click(() => openOverlay({ mod: "mm-onboard", kind: "dialog", width: 480, height: 340 })).child(this.error)))
      .child(v_flex().id("list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .when(need.length > 0, (el) => el.child(this.section(t, "Precisa de você", String(need.length), t.blocked)).children(need.map((i) => this.projectRow(t, i, cwdOf))))
        .child(this.section(t, "Projetos", String(rest.length)))
        .children(rest.map((i) => this.projectRow(t, i, cwdOf)))
        .when(others.length > 0, (el) => el
          .child(this.section(t, "Outros", String(others.length)))
          .children(others.map(({ sp, mine }) => v_flex()
            .child(h_flex().id("s-" + sp.id).mx(6).px(8).py(5).gap(9).items_center().rounded(7)
              .bg(sp.active ? t.selected : t.chrome).hover((s) => s.bg(t.hover)).on_click(() => run("space.select", { id: sp.id }))
              .child(div().w(7).h(7).rounded(4).flex_none().bg(t[mine[0]?.status] ?? t.idle))
              .child(div().flex_1().min_w(0).truncate().text_size(13).child(sp.name))
              .when(Boolean(sp.branch), (el) => el.child(div().max_w(110).truncate().text_size(12).text_color(t.dim).child(sp.branch))))
            .children(mine.slice(0, 6).map((a) => this.sessionRow(t, a, cwdOf[a.pane]))))))
        .when(off.length > 0, (el) => el
          .child(div().id("mm-off").px(14).pt(10).pb(4).text_size(12).text_color(t.dim).hover((s) => s.text_color(t.muted))
            .on_click((_e, cx) => { this.showOff = !this.showOff; cx.notify(); })
            .child((this.showOff ? "▾ " : "▸ ") + off.length + " sem pasta nesta máquina"))
          .when(this.showOff, (el) => el.children(off.map((p) =>
            h_flex().mx(6).px(8).py(4).gap(9).items_center()
              .child(div().w(7).h(7).rounded(4).border_1().border_color(t.dim))
              .child(div().flex_1().truncate().text_size(12.5).text_color(t.dim).child(p.title || p.id)))))));
  }
}
