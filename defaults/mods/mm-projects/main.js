import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, spaces, agents, theme, checking, shared, openOverlay } from "herdr";
import { mmApi, mmCall } from "./mm.js";

// Megamind projects of the chosen company, from the local mm daemon.
const get = (api, path) => mmCall(api, "GET", path);

const norm = (p) => (p || "").replace(/\/+$/, "");

export default class MegamindProjects extends View {
  init(_props, cx) {
    this.companies = [];
    this.company = localStorage.getItem("company");
    this.projects = [];
    this.sessions = [];
    this.error = null;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, (cx) => this.refresh(cx));
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) {
          this.onboard();
          throw new Error("O Megamind (mm) não está instalado nesta máquina.");
        }
        const status = await get(api, "/v1/status");
        if (!status.signed_in) {
          this.onboard();
          throw new Error("Você ainda não entrou no Megamind.");
        }
        this.companies = (await get(api, "/v1/companies")).filter((c) => c.enrolled);
        if (!this.companies.some((c) => c.slug === this.company)) this.company = this.companies[0]?.slug ?? null;
        this.projects = this.company ? await get(api, "/v1/companies/" + this.company + "/projects") : [];
        this.sessions = (await get(api, "/v1/local/sessions")).items ?? [];
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  // Once per run, unless the person already skipped or finished it.
  onboard() {
    if (this.asked || shared("mm.onboard")) return;
    this.asked = true;
    openOverlay({ mod: "mm-onboard", kind: "dialog", width: 480, height: 340 });
  }

  pick(slug, cx) {
    this.company = slug;
    localStorage.setItem("company", slug);
    this.projects = [];
    this.refresh(cx);
  }

  open(project) {
    const folder = norm(project.folder);
    const space = spaces().find((s) => norm(s.folder) === folder);
    if (space) run("space.select", { id: space.id });
    else run("space.new", { name: project.title || project.id, folder, argv: ["pi"] });
  }

  status(folder) {
    const f = norm(folder);
    const space = spaces().find((s) => norm(s.folder) === f);
    const mine = space ? agents().filter((a) => a.space === space.id) : [];
    if (mine.some((a) => a.status === "blocked")) return "blocked";
    if (mine.some((a) => a.status === "working")) return "working";
    if (this.sessions.some((s) => norm(s.cwd) === f && s.busy)) return "working";
    if (mine.some((a) => a.status === "done")) return "done";
    if (space || this.sessions.some((s) => norm(s.cwd) === f)) return "idle";
    return null;
  }

  row(p, t) {
    const st = p.folder ? this.status(p.folder) : null;
    const dot = st ? t[st] : t.border;
    const lastPrompt = this.sessions.find((s) => norm(s.cwd) === norm(p.folder))?.note;
    return v_flex().id("p-" + p.id).px(10).py(6).rounded(6).gap(2)
      .when(!!p.folder, (el) => el.hover((s) => s.bg(t.hover)).on_click(() => this.open(p)))
      .child(h_flex().gap(8).items_center()
        .child(div().w(8).h(8).rounded(4).bg(dot))
        .child(div().flex_1().truncate().text_color(p.folder ? t.foreground : t.dim).child(p.title || p.id)))
      .when(!!lastPrompt, (el) => el.child(div().pl(16).truncate().text_size(12).text_color(t.muted).child(lastPrompt)));
  }

  render(cx) {
    const t = theme();
    const order = { blocked: 0, working: 1, done: 2, idle: 3 };
    const rank = (p) => (p.folder ? order[this.status(p.folder)] ?? 4 : 5);
    const list = [...this.projects].sort((a, b) => rank(a) - rank(b) || (a.title || a.id).localeCompare(b.title || b.id));
    const need = list.filter((p) => p.folder && this.status(p.folder) === "blocked");
    const rest = list.filter((p) => !need.includes(p));
    const section = (title) => div().px(10).pt(12).pb(4).text_size(11).font_semibold().text_color(t.muted).child(title);
    return v_flex().id("root").size_full().bg(t.chrome).text_size(13).text_color(t.foreground)
      .child(h_flex().px(10).pt(10).gap(6).items_center()
        .child(div().flex_1().font_semibold().text_size(15).child("Megamind"))
        .children(this.companies.map((c) => div().id("c-" + c.slug).px(8).py(2).rounded(6)
          .bg(c.slug === this.company ? t.selected : t.chrome).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.pick(c.slug, cx)).child(c.name || c.slug))))
      .when(!!this.error, (el) => el.child(div().id("mm-err").p(10).text_color(t.blocked).hover((s) => s.bg(t.hover))
        .on_click(() => openOverlay({ mod: "mm-onboard", kind: "dialog", width: 480, height: 340 })).child(this.error)))
      .child(v_flex().id("list").flex_1().overflow_y_scrollbar().px(4).pb(10)
        .when(need.length > 0, (el) => el.child(section("PRECISA DE VOCÊ")).children(need.map((p) => this.row(p, t))))
        .child(section("PROJETOS"))
        .children(rest.map((p) => this.row(p, t))));
  }
}
