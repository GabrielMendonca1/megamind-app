import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, panes, theme, checking, shared, setShared, openOverlay, exec, appHome, readTextFile, pickFolder } from "herdr";
import { mmApi, mmCall } from "./mm.js";
import { PERSONAL, personalProjects, addPersonal } from "./personal.js";

// Megamind sidebar: company icons on top, then projects with their sessions.
const get = (api, path) => mmCall(api, "GET", path);
// Windows paths compare with / and ignoring case, as the file system does.
const norm = (p) => { const s = (p || "").replace(/\\/g, "/").replace(/\/+$/, ""); return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s; };
const inside = (cwd, folder) => Boolean(folder) && (norm(cwd) === norm(folder) || norm(cwd).startsWith(norm(folder) + "/"));
const ONBOARD = { mod: "mm-onboard", kind: "dialog", width: 520, height: 460 };
const BLOCK = "megamind"; // this mod's block in layouts/main.json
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
    this.collapsed = localStorage.getItem("collapsed") === "1";
    this.personal = [];
    if (checking()) return;
    if (this.collapsed) this.fold(true);
    this.refresh(cx);
    cx.timer.every(15000, (cx) => this.refresh(cx));
    cx.timer.every(60000, (cx) => cx.notify()); // "há X min"
    cx.timer.every(2000, () => this.publishPeople());
  }

  // Folding shrinks this block to its header so Spaces and Agents get the room.
  fold(on) {
    this.collapsed = on;
    localStorage.setItem("collapsed", on ? "1" : "0");
    run("layout.resize", on ? { id: BLOCK, px: 38 } : { id: BLOCK, weight: 1.2 });
  }

  // Local spaces whose folder belongs to no company or personal project: one click links them.
  unlinked() {
    const all = [...Object.values(this.projects).flat(), ...this.personal].filter((p) => p.folder);
    return spaces().filter((sp) => !sp.machine && sp.folder && !all.some((p) => inside(sp.folder, p.folder)));
  }

  link(sp, cx) {
    cx.spawn(async (cx) => {
      await addPersonal(sp.folder);
      this.personal = await personalProjects();
      cx.notify();
    });
  }

  addFolder(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Escolha a pasta do projeto" }).catch(() => null);
      if (!folder) return;
      const p = await addPersonal(folder);
      this.personal = await personalProjects();
      this.company = PERSONAL.slug;
      localStorage.setItem("company", PERSONAL.slug);
      cx.notify();
      this.open(p);
    });
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      this.personal = await personalProjects();
      cx.notify();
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
        if (this.company !== PERSONAL.slug && !this.companies.some((c) => c.slug === this.company)) this.company = this.companies[0]?.slug ?? null;
        for (const c of this.companies) this.projects[c.slug] = await get(api, "/v1/companies/" + c.slug + "/projects");
        this.sessions = (await get(api, "/v1/local/sessions")).items ?? [];
        await this.avatars();
        // mm-space and mm-new-space read the catalog from here instead of asking mm again.
        const who = status.account?.name || status.account?.email || "";
        const initials = who.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
        this.me = { initials, name: who, color: "#0f6f74", fg: "#ffffff" };
        this.publishPeople();
        const cat = { companies: this.companies, projects: this.projects, avatar: this.avatar, sessions: this.sessions, email: status.account?.email ?? "", name: status.account?.name ?? "" };
        const json = JSON.stringify(cat);
        if (json !== this.published) { this.published = json; setShared("mm.catalog", cat); }
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  // The Spaces list draws shared "space.people": for now only you, on spaces of company projects.
  // When the hub's space roster ships, the other people go in the same list.
  publishPeople() {
    if (!this.me) return;
    const meta = shared("mm.spaces") ?? {};
    const all = Object.values(this.projects).flat().filter((p) => p.folder);
    const out = {};
    for (const sp of spaces()) {
      if (sp.machine) continue;
      const m = meta[norm(sp.folder)] ?? meta[sp.folder];
      if (m?.company || all.some((p) => inside(sp.folder, p.folder)))
        out[sp.id] = [{ ...this.me, agents: agents().filter((a) => a.space === sp.id).length }];
    }
    const json = JSON.stringify(out);
    if (json !== this.peopleJson) { this.peopleJson = json; setShared("space.people", out); }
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
    openOverlay(ONBOARD);
  }

  // Agents running inside a project's folder, most urgent first.
  agentsOf(project, cwdOf) {
    return agents()
      .filter((a) => inside(cwdOf[a.pane], project.folder))
      .sort((a, b) => (RANK[a.status] ?? 4) - (RANK[b.status] ?? 4) || (b.since ?? 0) - (a.since ?? 0));
  }

  view(slug, cwdOf) {
    const list = (slug === PERSONAL.slug ? this.personal : this.projects[slug] ?? []).filter((p) => p.folder).map((p) => {
      const mine = this.agentsOf(p, cwdOf);
      const status = mine[0]?.status ?? (spaces().some((s) => inside(s.folder, p.folder)) ? "idle" : null);
      return { p, mine, status };
    });
    list.sort((a, b) => (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || (a.p.title || a.p.id).localeCompare(b.p.title || b.p.id));
    return list;
  }

  // Asks first: the dialog sets the name, branch and who sees the space.
  open(project) {
    const props = project.personal ? { folder: project.folder } : { company: this.company, project: project.id };
    openOverlay({ mod: "mm-new-space", kind: "dialog", width: 500, height: 540, props });
  }

  label(a, cwd) {
    const s = this.sessions.find((x) => norm(x.cwd) === norm(cwd) && x.note);
    return s?.note || a.pane_name || a.tab_name || a.title || "sessão";
  }

  chip(c, t, urgent) {
    const [bg, fg] = PALETTE[this.companies.indexOf(c) % PALETTE.length].split(":");
    const on = c.slug === this.company;
    const name = c.name || c.slug;
    return div().id("c-" + c.slug).relative().w(22).h(22).rounded(6).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer()
      .bg(this.avatar?.[c.slug] ? t.chrome : on ? bg : t.raised).text_color(on ? fg : t.muted)
      .hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => {
        this.company = c.slug;
        localStorage.setItem("company", c.slug);
        cx.notify();
      })
      .when(Boolean(this.avatar?.[c.slug]), (el) => el.child(image(this.avatar[c.slug]).size(20).rounded(5).opacity(on ? 1 : 0.4)))
      .when(!this.avatar?.[c.slug], (el) => el.child(name.slice(0, 2).toUpperCase()))
      .when(urgent, (el) => el.child(div().absolute().top(-2).right(-2).w(8).h(8).rounded(4).bg(t.blocked).border_2().border_color(t.chrome)));
  }

  personalChip(t) {
    const on = this.company === PERSONAL.slug;
    return div().id("c-pessoal").w(22).h(22).rounded(6).flex().items_center().justify_center().cursor_pointer()
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .tooltip("Pessoal: pastas fora das empresas")
      .on_click((_e, cx) => { this.company = PERSONAL.slug; localStorage.setItem("company", PERSONAL.slug); if (this.collapsed) this.fold(false); cx.notify(); })
      .child(svg("mods/workspace-chrome/folder.svg").size(13))
      .when(this.unlinked().length > 0 && !on, (el) => el.relative()
        .child(div().absolute().top(-2).right(-2).w(7).h(7).rounded(4).bg(t.working).border_1().border_color(t.chrome)));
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

  // One line per project, styled like the native Spaces rows; agents show as a count.
  row(t, item) {
    const { p, mine, status } = item;
    const space = spaces().find((s) => inside(s.folder, p.folder));
    const working = mine.filter((a) => a.status === "working").length;
    const blocked = mine.filter((a) => a.status === "blocked").length;
    const note = blocked ? blocked + " precisa" + (blocked > 1 ? "m" : "") + " de você" : working ? working + (working > 1 ? " agentes" : " agente") : space?.branch ?? "";
    return h_flex().id("p-" + p.id).mx(6).px(8).py(6).gap(9).items_center().rounded(7)
      .bg(space?.active ? t.selected : t.chrome).hover((s) => s.bg(t.hover)).on_click(() => this.open(p))
      .child(working && !blocked
        ? div().w(8).h(8).flex_none().child(div().size_full().rounded(4).bg(t.working).loop("opacity", { from: 0.35, to: 1, period: 1200 }))
        : div().w(8).h(8).rounded(4).flex_none().bg(blocked ? t.blocked : status === "done" ? t.done : space ? t.idle : t.chrome)
            .when(!space && !status, (el) => el.border_1().border_color(t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(space || status ? t.foreground : t.muted).child(p.title || p.id))
      .when(Boolean(note), (el) => el.child(div().max_w(120).truncate().text_size(12).text_color(blocked ? t.blocked : working ? t.working : t.dim).child(note)));
  }

  render(cx) {
    const t = theme();
    const cwdOf = Object.fromEntries((panes() ?? []).map((p) => [p.pane, p.cwd]));
    const views = Object.fromEntries(this.companies.map((c) => [c.slug, this.view(c.slug, cwdOf)]));
    const items = this.company === PERSONAL.slug ? this.view(PERSONAL.slug, cwdOf) : views[this.company] ?? [];
    const off = (this.projects[this.company] ?? []).filter((p) => !p.folder);
    return v_flex().id("root").size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().px(14).pt(10).pb(4).gap(6).items_center()
        .child(h_flex().id("mm-fold").flex_1().gap(4).items_center().cursor_pointer().text_size(12.5).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.fold(!this.collapsed); cx.notify(); })
          .child("Projetos")
          .when(this.collapsed, (el) => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(11))))
        .children(this.companies.map((c) => this.chip(c, t, (views[c.slug] ?? []).some((i) => i.status === "blocked"))))
        .child(this.personalChip(t)))
      .when(Boolean(this.error), (el) => el.child(div().id("mm-err").mx(6).px(8).py(6).rounded(7).text_size(12.5).text_color(t.blocked)
        .hover((s) => s.bg(t.hover)).on_click(() => openOverlay(ONBOARD)).child(this.error)))
      .when(!this.collapsed, (el) => el.child(v_flex().id("list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .children(items.map((i) => this.row(t, i)))
        .when(off.length > 0, (el) => el
          .child(div().id("mm-off").px(14).pt(8).pb(4).text_size(12).text_color(t.dim).hover((s) => s.text_color(t.muted))
            .on_click((_e, cx) => { this.showOff = !this.showOff; cx.notify(); })
            .child((this.showOff ? "▾ " : "▸ ") + off.length + " sem pasta nesta máquina"))
          .when(this.showOff, (el) => el.children(off.map((p) =>
            h_flex().mx(6).px(8).py(4).gap(9).items_center()
              .child(div().w(8).h(8).rounded(4).border_1().border_color(t.dim))
              .child(div().flex_1().truncate().text_size(12.5).text_color(t.dim).child(p.title || p.id))))))
        .when(this.company === PERSONAL.slug && this.unlinked().length > 0, (el) => el
          .child(div().px(14).pt(8).pb(4).text_size(12).text_color(t.dim).child("Spaces sem projeto"))
          .children(this.unlinked().map((sp) => h_flex().id("u-" + sp.id).mx(6).px(8).py(5).gap(9).items_center().rounded(7)
            .hover((s) => s.bg(t.hover))
            .child(div().w(8).h(8).rounded(4).flex_none().border_1().border_color(t.dim))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(sp.name))
            .child(h_flex().id("link-" + sp.id).gap(4).px(6).py(2).rounded(5).items_center().cursor_pointer().text_size(11.5)
              .text_color(t.muted).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(sp.folder)
              .on_click((_e, cx) => this.link(sp, cx))
              .child(svg("mods/workspace-chrome/plus.svg").size(11)).child("Projeto")))))
        .when(this.company === PERSONAL.slug, (el) => el.child(h_flex().id("mm-add").mx(6).px(8).py(6).gap(9).items_center().rounded(7)
          .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.addFolder(cx))
          .child(svg("mods/workspace-chrome/folder-plus.svg").size(13))
          .child("Adicionar pasta…")))));
  }
}
