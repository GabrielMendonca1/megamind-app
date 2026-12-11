import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, panes, theme, checking, shared, setShared, openOverlay, exec, appHome, readTextFile, pickFolder } from "herdr";
import { PERSONAL, norm, mmApi, mmCall, personalProjects, addPersonal } from "./mm.js";

// Megamind sidebar: company icons on top, then the selected company's projects.
const ONBOARD = { mod: "mm-onboard", kind: "dialog", width: 520, height: 460 };
const BLOCK = "megamind"; // this mod's block in layouts/main.json
const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
const PALETTE = ["#3b2f63:#c9b8ff", "#1f3b37:#8ee0cf", "#4a2a22:#ffb59c", "#2a3550:#a8c3ff", "#45391c:#f2d27a"];
const under = (dir, folder) => Boolean(dir && folder) && (dir === folder || dir.startsWith(folder + "/")); // both norm()ed
const ICON = (name) => "mods/workspace-chrome/" + name + ".svg";

// The GitHub org of a company: the owner most of its project repos live under.
function orgOf(projects) {
  const count = {};
  for (const r of (projects ?? []).flatMap((p) => p.repos ?? [])) {
    const org = /github\.com\/([^/]+)\//.exec(r)?.[1];
    if (org) count[org] = (count[org] ?? 0) + 1;
  }
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export default class MegamindProjects extends View {
  init(_props, cx) {
    this.companies = [];
    this.projects = {}; // slug -> [project]
    this.personal = [];
    this.avatar = {};
    this.company = localStorage.getItem("company");
    this.collapsed = localStorage.getItem("collapsed") === "1";
    if (checking()) return;
    if (this.collapsed) this.fold(true);
    this.refresh(cx);
    cx.timer.every(15000, (cx) => this.refresh(cx));
  }

  // Folding shrinks this block to its header so Spaces and Agents get the room.
  fold(on) {
    this.collapsed = on;
    localStorage.setItem("collapsed", on ? "1" : "0");
    run("layout.resize", on ? { id: BLOCK, px: 38 } : { id: BLOCK, weight: 1.2 });
  }

  select(slug, cx) {
    this.company = slug;
    localStorage.setItem("company", slug);
    if (this.collapsed) this.fold(false);
    this.fetched = 0; // a click re-reads the projects
    this.refresh(cx);
  }

  // Saves a folder as a personal project: an open space's (linking it), or a picked one, then opened.
  addFolder(cx, linking) {
    cx.spawn(async (cx) => {
      const folder = linking ?? await pickFolder({ prompt: "Escolha a pasta do projeto" }).catch(() => null);
      if (!folder) return;
      const p = await addPersonal(folder);
      this.personal = await personalProjects();
      cx.notify();
      if (!linking) { this.select(PERSONAL.slug, cx); this.open(p); }
    });
  }

  // Status and sessions every 15 s. Projects (slow in mm: it checks each folder) every 2 min, at once,
  // and right away after a click, onboarding or a new company. The catalog is published only when it changes.
  refresh(cx) {
    cx.spawn(async (cx) => {
      this.personal = await personalProjects();
      try {
        const api = await mmApi();
        const status = api && await mmCall(api, "GET", "/v1/status");
        if (!status?.signed_in) {
          if (!this.asked && !shared("mm.onboard")) { this.asked = true; openOverlay(ONBOARD); }
          throw Error(api ? "Você ainda não entrou no Megamind." : "O Megamind (mm) não está instalado.");
        }
        const get = (path) => mmCall(api, "GET", path);
        const [companies, sessions] = await Promise.all([get("/v1/companies"), get("/v1/local/sessions")]);
        this.companies = companies.filter((c) => c.enrolled);
        const mark = JSON.stringify([this.companies.map((c) => c.slug), shared("mm.onboard")]);
        if (mark !== this.mark || Date.now() - (this.fetched ?? 0) > 120000) {
          const lists = await Promise.all(this.companies.map((c) => get("/v1/companies/" + c.slug + "/projects")));
          this.projects = Object.fromEntries(this.companies.map((c, i) => [c.slug, lists[i]]));
          this.mark = mark;
          this.fetched = Date.now();
        }
        if (this.company !== PERSONAL.slug && !this.projects[this.company]) this.company = this.companies[0]?.slug ?? null;
        await Promise.all(this.companies.map((c) => this.fetchAvatar(c)));
        const { email = "", name = "" } = status.account ?? {};
        const initials = (name || email).split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
        this.me = { initials: initials || "?", name: name || email, color: "#0f6f74", fg: "#ffffff" };
        // mm-space and mm-new-space read the catalog from here instead of asking mm again.
        this.publish("mm.catalog", { companies: this.companies, projects: this.projects, avatar: this.avatar, sessions: sessions.items ?? [], email, name });
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  publish(key, value) {
    const json = JSON.stringify(value);
    if (json !== this.sent?.[key]) { this.sent = { ...this.sent, [key]: json }; setShared(key, value); }
  }

  // The company's GitHub org avatar, downloaded once into data/mm-avatars.
  async fetchAvatar(c) {
    const org = orgOf(this.projects[c.slug]);
    if (!org || this.avatar[c.slug]) return;
    const rel = "data/mm-avatars/" + org + ".png";
    const file = appHome() + "/" + rel;
    const cached = await readTextFile(file).then((t) => t !== null, () => true); // a PNG is not UTF-8: it throws, so it exists
    const ok = cached || (await exec("curl", ["-fsSL", "--create-dirs", "--max-time", "15", "-o", file, `https://github.com/${org}.png?size=96`]).catch(() => null))?.code === 0;
    if (ok) this.avatar[c.slug] = rel;
  }

  // Asks first: the dialog sets the name, branch and who sees the space.
  open(project) {
    const props = project.personal ? { folder: project.folder } : { company: this.company, project: project.id };
    openOverlay({ mod: "mm-new-space", kind: "dialog", width: 500, height: 540, props });
  }

  // One pass over the window per render: each project's space and agents, the unlinked spaces,
  // and who is in each space (shared "space.people", drawn by the Spaces list).
  model() {
    const cwd = Object.fromEntries((panes() ?? []).map((p) => [p.pane, norm(p.cwd)]));
    const local = spaces().filter((s) => !s.machine && s.folder).map((s) => ({ ...s, dir: norm(s.folder) }));
    const live = agents().map((a) => ({ status: a.status, dir: cwd[a.pane] }));
    const dirs = (list) => list.filter((p) => p.folder).map((p) => ({ p, dir: norm(p.folder) }));
    const view = (list) => dirs(list).map(({ p, dir }) => {
      const mine = live.filter((a) => under(a.dir, dir));
      const count = (s) => mine.filter((a) => a.status === s).length;
      const space = local.find((s) => under(s.dir, dir));
      const status = mine.map((a) => a.status).sort((a, b) => (RANK[a] ?? 4) - (RANK[b] ?? 4))[0] ?? (space ? "idle" : null);
      return { p, space, status, working: count("working"), blocked: count("blocked") };
    }).sort((a, b) => (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5) || (a.p.title || a.p.id).localeCompare(b.p.title || b.p.id));
    const views = Object.fromEntries(Object.entries(this.projects).map(([slug, list]) => [slug, view(list)]));
    views[PERSONAL.slug] = view(this.personal);
    const meta = shared("mm.spaces") ?? {};
    const company = dirs(Object.values(this.projects).flat());
    const personal = dirs(this.personal);
    const inCompany = (sp) => (meta[sp.dir] ?? meta[sp.folder])?.company || company.some((p) => under(sp.dir, p.dir));
    if (this.me) this.publish("space.people", Object.fromEntries(local.filter(inCompany).map((sp) => [sp.id, [this.me]])));
    const unlinked = local.filter((sp) => !inCompany(sp) && !personal.some((p) => under(sp.dir, p.dir)));
    return { views, unlinked };
  }

  chip(c, t, urgent) {
    const [bg, fg] = PALETTE[this.companies.indexOf(c) % PALETTE.length].split(":");
    const on = c.slug === this.company;
    const avatar = this.avatar[c.slug];
    return div().id("c-" + c.slug).relative().w(22).h(22).rounded(6).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer().tooltip(c.name || c.slug)
      .bg(avatar ? t.chrome : on ? bg : t.raised).text_color(on ? fg : t.muted).hover((s) => s.opacity(0.85))
      .on_click((_e, cx) => this.select(c.slug, cx))
      .child(avatar ? image(avatar).size(20).rounded(5).opacity(on ? 1 : 0.4) : (c.name || c.slug).slice(0, 2).toUpperCase())
      .when(urgent, (el) => el.child(this.dot(t.blocked, t)));
  }

  personalChip(t, unlinked) {
    const on = this.company === PERSONAL.slug;
    return div().id("c-pessoal").relative().w(22).h(22).rounded(6).flex().items_center().justify_center().cursor_pointer()
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .tooltip("Pessoal: pastas fora das empresas")
      .on_click((_e, cx) => this.select(PERSONAL.slug, cx))
      .child(svg(ICON("folder")).size(13))
      .when(unlinked && !on, (el) => el.child(this.dot(t.working, t)));
  }

  dot(color, t) {
    return div().absolute().top(-2).right(-2).w(8).h(8).rounded(4).bg(color).border_2().border_color(t.chrome);
  }

  // One line per project, styled like the native Spaces rows; agents show as a count.
  row(t, { p, space, status, working, blocked }) {
    const note = blocked ? `${blocked} precisa${blocked > 1 ? "m" : ""} de você` : working ? `${working} agente${working > 1 ? "s" : ""}` : space?.branch ?? "";
    return h_flex().id("p-" + p.id).mx(6).px(8).py(6).gap(9).items_center().rounded(7)
      .bg(space?.active ? t.selected : t.chrome).when(Boolean(p.folder), (el) => el.hover((s) => s.bg(t.hover)).on_click(() => this.open(p)))
      .child(working && !blocked
        ? div().w(8).h(8).flex_none().child(div().size_full().rounded(4).bg(t.working).loop("opacity", { from: 0.35, to: 1, period: 1200 }))
        : div().w(8).h(8).rounded(4).flex_none().bg(blocked ? t.blocked : status === "done" ? t.done : space ? t.idle : t.chrome)
          .when(!status, (el) => el.border_1().border_color(t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(status ? t.foreground : t.muted).child(p.title || p.id))
      .when(Boolean(note), (el) => el.child(div().max_w(120).truncate().text_size(12).text_color(blocked ? t.blocked : working ? t.working : t.dim).child(note)));
  }

  muted(t, id, text, onClick) {
    return div().id(id).px(14).pt(8).pb(4).text_size(12).text_color(t.dim).when(Boolean(onClick), (el) => el.hover((s) => s.text_color(t.muted)).on_click(onClick)).child(text);
  }

  render() {
    const t = theme();
    const { views, unlinked } = this.model();
    const personal = this.company === PERSONAL.slug;
    const off = personal ? [] : (this.projects[this.company] ?? []).filter((p) => !p.folder);
    return v_flex().id("root").size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().px(14).pt(10).pb(4).gap(6).items_center()
        .child(h_flex().id("mm-fold").flex_1().gap(4).items_center().cursor_pointer().text_size(12.5).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { this.fold(!this.collapsed); cx.notify(); })
          .child("Projetos").when(this.collapsed, (el) => el.child(svg(ICON("chevron-right")).size(11))))
        .children(this.companies.map((c) => this.chip(c, t, views[c.slug].some((i) => i.blocked))))
        .child(this.personalChip(t, unlinked.length > 0)))
      .when(Boolean(this.error), (el) => el.child(div().id("mm-err").mx(6).px(8).py(6).rounded(7).text_size(12.5).text_color(t.blocked)
        .hover((s) => s.bg(t.hover)).on_click(() => openOverlay(ONBOARD)).child(this.error)))
      .when(!this.collapsed, (el) => el.child(v_flex().id("list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .children((views[this.company] ?? []).map((i) => this.row(t, i)))
        .when(off.length > 0, (el) => el
          .child(this.muted(t, "mm-off", `${this.showOff ? "▾" : "▸"} ${off.length} sem pasta nesta máquina`, (_e, cx) => { this.showOff = !this.showOff; cx.notify(); }))
          .when(Boolean(this.showOff), (el) => el.children(off.map((p) => this.row(t, { p })))))
        .when(personal && unlinked.length > 0, (el) => el
          .child(this.muted(t, "mm-unlinked", "Spaces sem projeto"))
          .children(unlinked.map((sp) => h_flex().id("u-" + sp.id).mx(6).px(8).py(5).gap(9).items_center().rounded(7).hover((s) => s.bg(t.hover))
            .child(div().w(8).h(8).rounded(4).flex_none().border_1().border_color(t.dim))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.muted).child(sp.name))
            .child(h_flex().id("link-" + sp.id).gap(4).px(6).py(2).rounded(5).items_center().cursor_pointer().text_size(11.5)
              .text_color(t.muted).hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(sp.folder)
              .on_click((_e, cx) => this.addFolder(cx, sp.folder))
              .child(svg(ICON("plus")).size(11)).child("Projeto")))))
        .when(personal, (el) => el.child(h_flex().id("mm-add").mx(6).px(8).py(6).gap(9).items_center().rounded(7)
          .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.addFolder(cx))
          .child(svg(ICON("folder-plus")).size(13)).child("Adicionar pasta…")))));
  }
}
