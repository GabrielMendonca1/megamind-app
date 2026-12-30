import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { run, props, closeOverlay, theme, checking, spaces, shared, setShared, exec, home, appHome, readTextFile, pickFolder } from "herdr";
import * as native from "herdr";
import { TeamSpace } from "./team.js";
import { binding, pathKey, spaceKey } from "./binding.js";
import { PERSONAL, UNAVAILABLE, norm, mmApi, mmCall, personalProjects, addPersonal } from "./mm.js";

// "New space": pick a project on the left (type, arrows, Enter), check what opens on the right,
// Enter again to create. The branch is optional (a new one gets a git worktree), so is the name.
const ICON = (name) => "mods/workspace-chrome/" + name + ".svg";
const slug = (s) => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9._/-]+/g, "-").replace(/^-+|-+$/g, "");
const dash = (s) => s.replace(/\//g, "-");

async function git(cwd, args) {
  const r = await exec("git", ["-C", cwd, ...args], { timeout: 600000 });
  return { ok: r.code === 0, out: r.stdout.trim(), err: r.stderr.trim() };
}

// The catalog project of a space: as recorded in shared "mm.spaces" when made here, else by folder.
function projectOf(space, cat, meta) {
  const m = binding(space, cat, meta, spaces());
  if (m?.noCheckout) return null;
  for (const c of cat?.companies ?? []) for (const p of cat.projects?.[c.slug] ?? [])
    if (m?.company === c.slug && m.project === p.id) return { company: c, project: p };
  return null;
}

// The space's hub entry, when shared and the hub has spaces; null keeps it local.
async function hubSpace(company, account, body) {
  const api = await mmApi();
  const status = api && await mmCall(api, "GET", "/v1/status");
  if (!status) return null;
  if (!status.signed_in || !account || status.account?.id !== account) throw Error("The account changed. Wait for the catalog to refresh.");
  if (!status.features?.includes("spaces_v1")) return null;
  try {
    const { id } = await mmCall(api, "POST", `/v1/companies/${encodeURIComponent(company)}/spaces`, body, status.account.id);
    return id ? { id, account } : null;
  } catch (e) { if (e.message !== UNAVAILABLE) throw e; return null; }
}

async function worktreeRoot() {
  const text = await readTextFile(appHome() + "/settings.json").catch(() => null);
  let dir = "~/.herdr/worktrees";
  try { dir = JSON.parse(text ?? "{}")?.worktrees?.directory || dir; } catch {}
  return norm(dir.replace(/^~(?=\/|$)/, home()));
}

// The fork's private launcher returns the actual committed space ID. The
// destination is fixed before its shell starts, even for simultaneous opens.
async function launch(args, record, current) {
  if (!current()) return "Account changed. Reopen New space.";
  const id = await native.launchWorkspace(args, record);
  if (!id || !current()) return "Space or account changed. Check Spaces before retrying.";
  setShared("mm.spaces", { ...shared("mm.spaces"), [spaceKey(record.account, id)]: record });
  setShared("mm.teamChanged", Date.now());
  return "";
}

const RECENT = 4;
const keyOf = (o) => o.p.personal ? norm(o.p.folder) : o.c.slug + "/" + o.p.id;
const titleOf = (o) => o.p.title || o.p.id;
const short = (path) => { const h = norm(home()), p = norm(path); return p === h ? "~" : p.startsWith(h + "/") ? "~" + p.slice(h.length) : p; };

export default class MegamindNewSpace extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const cat = shared("mm.catalog");
    this.account = cat?.account;
    if (p.team) {
      this.team = new TeamSpace(p.team);
      if (!checking()) cx.spawn(async cx => {
        try { await this.team.prepare(); } catch (e) { this.error = e.message; }
        cx.notify();
      });
      return;
    }
    this.options = [{ c: null, p: null }, ...(cat?.companies ?? []).flatMap((c) => (cat.projects?.[c.slug] ?? []).filter((x) => x.folder).map((x) => ({ c, p: x })))];
    const here = projectOf(spaces().find((s) => s.active), cat, shared("mm.spaces"));
    // The last project and visibility picked here are the defaults next time.
    let last = null;
    try { last = JSON.parse(localStorage.getItem("last:" + this.account) ?? "null"); } catch {}
    this.want = p.folder ? { folder: p.folder } : p.project ? { c: p.company, p: p.project } : here ? { c: here.company.slug, p: here.project.id } : last;
    this.choose(this.want);
    if (this.pick === 0 && this.options.length > 1 && !this.want) this.pick = 1;
    this.shared = (localStorage.getItem("shared:" + this.account) ?? localStorage.getItem("shared")) !== "0";
    try { this.recent = JSON.parse(localStorage.getItem("recent:" + this.account) ?? "[]"); } catch {}
    if (!Array.isArray(this.recent)) this.recent = [];
    this.error = "";
    this.busy = false;
    this.scroll = ScrollHandle.new();
    this.query = InputState.new({ placeholder: "Find a project" });
    this.name = InputState.new({ placeholder: "" });
    this.branch = InputState.new({ value: "main", placeholder: "main" });
    // Opened from a project (Projects, a folder): it is chosen already, so start at the name.
    this.focus = p.folder || p.project ? "name" : "query";
    for (const [key, input] of [["query", this.query], ["name", this.name], ["branch", this.branch]]) {
      input.on("change", (_e, cx) => {
        this.error = "";
        if (key === "query") this.move(0);
        cx.notify();
      });
      input.on("submit", (_e, cx) => {
        if (key !== "query") this.go(cx);
        // Nothing matches: Enter must not carry on with a project that is out of sight.
        else if (this.sections().length) this.name.focus();
      });
      input.on("focus", (_e, cx) => { this.focus = key; cx.notify(); });
    }
    this.handle = cx.focus_handle();
    if (checking()) return;
    cx.timer.every(1000, () => {
      if (this.account !== shared("mm.catalog")?.account) this.close();
    });
    cx.timer.after(0, (cx) => {
      cx.spawn(async (cx) => {
        const mine = await personalProjects();
        this.options.push(...mine.map((x) => ({ c: PERSONAL, p: x })));
        if (this.want && this.pick === 0) this.choose(this.want);
        cx.notify();
      });
    });
    cx.timer.after(60, () => { this[this.focus].focus(); this.reveal(); });
  }

  close() { if (this.team) this.team.closed = true; closeOverlay(props().overlay); }

  choose(want) {
    const i = this.options.findIndex((o) => want && o.p && (want.folder ? o.p.personal && norm(o.p.folder) === norm(want.folder) : o.c?.slug === want.c && o.p?.id === want.p));
    if (i >= 0) this.pick = i;
    else if (this.pick === undefined) this.pick = 0;
  }

  // Any folder on this computer becomes a personal project, then the space's project.
  pickOther(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Choose the space folder" }).catch(() => null);
      if (folder) {
        let p;
        try { p = await addPersonal(folder); } catch (e) { this.error = e.message; cx.notify(); return; }
        if (!this.options.some((o) => o.p?.id === p.id)) this.options.push({ c: PERSONAL, p });
        this.query.set_value("");
        this.choose({ folder: p.folder });
        this.reveal();
        this.name.focus();
      }
      cx.notify();
    });
  }

  go(cx) {
    if (this.busy || checking()) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async (cx) => {
      try { this.error = this.team ? await this.team.open(launch) : await this.create(); } catch (e) { this.error = String(e?.message ?? e); }
      this.busy = false;
      if (!this.error) this.close();
      cx.notify();
    });
  }

  async create() {
    const name = this.name.value().trim() || this.suggested();
    if (!name) return "Give the space a name.";
    const o = this.options[this.pick], share = this.shared;
    if (o?.p && !o.p.personal && (!this.account || shared("mm.catalog")?.account !== this.account)) return "Account changed. Reopen New space.";
    const remember = () => {
      localStorage.setItem("last:" + this.account, JSON.stringify(!o?.p ? null : o.p.personal ? { folder: o.p.folder } : { c: o.c.slug, p: o.p.id }));
      localStorage.setItem("shared:" + this.account, share ? "1" : "0");
      if (o?.p) localStorage.setItem("recent:" + this.account, JSON.stringify([keyOf(o), ...this.recent.filter((k) => k !== keyOf(o))].slice(0, RECENT)));
      return "";
    };
    if (!o?.p) { run("space.new", { name }); return remember(); }
    const branch = slug(this.branch.value().trim()) || "main";
    let folder = norm(o.p.folder);
    const top = await git(folder, ["rev-parse", "--show-toplevel"]);
    // A personal folder does not need git: the space opens right there.
    if (!top.ok && o.p.personal) { run("space.new", { name, folder, argv: ["pi"] }); return remember(); }
    if (!top.ok) return "The project folder is not a git repository.";
    // A checkout already on that branch (the project folder, for main) is used as is.
    const list = await git(top.out, ["worktree", "list", "--porcelain"]);
    const there = list.out.split("\n\n").map((b) => ({ path: /^worktree (.+)$/m.exec(b)?.[1], branch: /^branch refs\/heads\/(.+)$/m.exec(b)?.[1] }))
      .find((w) => w.branch === branch);
    const exists = (await git(top.out, ["show-ref", "--verify", "--quiet", "refs/heads/" + branch])).ok;
    if (there?.path) folder = norm(there.path);
    else if (branch === "main" && !exists) folder = norm(top.out); // repo without main (master, trunk): its folder
    else {
      const path = (await worktreeRoot()) + "/" + top.out.split("/").pop() + "/" + dash(branch);
      const add = exists ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path, "HEAD"];
      const r = await git(top.out, add);
      if (!r.ok) return r.err || "git worktree add failed.";
      folder = path;
    }
    if (o.p.personal) { run("space.new", { name, folder, argv: ["pi"] }); return remember(); }
    const account = this.account, company = o.c.slug, project = o.p.id;
    const current = () => account && account === shared("mm.catalog")?.account;
    if (!current()) return "Account changed. Reopen New space.";
    const hub = share ? await hubSpace(company, account, { project, name, branch }) : null;
    if (share && !hub) return "Sharing is unavailable. Choose Only me for a local space, or retry.";
    if (!current()) return "Account changed. Reopen New space.";
    const record = { account, folder: pathKey(folder), company, project, shared: !!hub, name, branch, hub };
    return await launch({ name, folder, argv: ["pi"] }, record, current) || remember();
  }

  // What the name field offers: the branch when it is a new one, else the project. A name
  // already open gets a number.
  suggested() {
    const o = this.options[this.pick];
    if (!o?.p) return "";
    const branch = slug(this.branch.value().trim()) || "main";
    const base = branch === "main" ? titleOf(o) : branch.split("/").pop();
    const taken = new Set(spaces().map((s) => s.name));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    return name;
  }

  // The list as shown: [heading, rows] sections; a row is its index in `options`.
  sections() {
    const q = this.query.value().trim().toLowerCase();
    const all = this.options.map((o, i) => ({ o, i })).filter(({ o }) => o.p);
    const words = q.split(/\s+/);
    const hit = ({ o }) => {
      o.text ??= [titleOf(o), o.c.name, o.c.slug, short(o.p.folder)].join("\n").toLowerCase();
      return words.every((w) => o.text.includes(w));
    };
    const recent = q ? [] : this.recent.map((k) => all.find(({ o }) => keyOf(o) === k)).filter(Boolean);
    const rest = all.filter((r) => !recent.includes(r) && hit(r));
    const out = recent.length ? [["Recent", recent]] : [];
    for (const r of rest) {
      const last = out.at(-1);
      if (last && last[2] === r.o.c.slug) last[1].push(r);
      else out.push([r.o.c.name || r.o.c.slug, [r], r.o.c.slug]);
    }
    return out;
  }

  // Up and down walk the rows shown; 0 keeps the choice, or takes the first match.
  move(step) {
    const rows = this.sections().flatMap(([, rows]) => rows.map((r) => r.i));
    if (!rows.length) return;
    const at = rows.indexOf(this.pick);
    this.pick = at < 0 ? rows[step < 0 ? rows.length - 1 : 0] : rows[(at + step + rows.length) % rows.length];
    this.reveal();
  }

  reveal() {
    let child = 0;
    for (const [, rows] of this.sections()) {
      const at = rows.findIndex((r) => r.i === this.pick);
      if (at >= 0) return this.scroll.scroll_to_item(at === 0 ? child : child + 1 + at);
      child += rows.length + 1;
    }
  }

  // Spaces already open on a project, so nobody makes the same one twice.
  // One pass over the window per render: every row asks.
  readOpen() {
    const cat = this.cat, meta = shared("mm.spaces"), local = spaces();
    this.open = new Map();
    const add = (key, s) => this.open.set(key, [...this.open.get(key) ?? [], s]);
    for (const s of local) {
      if (s.machine) continue;
      if (s.folder) add("folder:" + norm(s.folder), s);
      const on = binding(s, cat, meta, local);
      if (on && !on.noCheckout) add("project:" + on.company + "/" + on.project, s);
    }
  }
  openSpaces(o) {
    return this.open.get(o.p.personal ? "folder:" + norm(o.p.folder) : "project:" + keyOf(o)) ?? [];
  }

  field(t, label, body) {
    return v_flex().gap(5).child(div().text_size(11).text_color(t.dim).child(label)).child(body);
  }

  // `ghost`: the value used when the field is left empty.
  input(t, key, input, glyph, ghost) {
    return h_flex().relative().h(30).px(9).gap(8).items_center().bg(t.background).border(1).border_color(this.focus === key ? t.accent : t.border)
      .when(Boolean(glyph), (el) => el.child(svg(ICON(glyph)).size(13).flex_none().text_color(t.dim)))
      .when(Boolean(ghost) && !input.value(), (el) => el.child(div().absolute().left(10).right(9).truncate().text_color(t.dim).opacity(0.65).child(ghost)))
      .child(Input.new(input).flex_1().text_color(t.foreground));
  }

  orgIcon(t, c, title) {
    if (c?.slug === PERSONAL.slug) return svg(ICON("folder")).size(15).flex_none().text_color(t.muted);
    const a = this.cat?.avatar?.[c.slug];
    return a ? image(a).size(16).flex_none() : div().size(16).flex_none().flex().items_center().justify_center()
      .border(1).border_color(t.border).text_size(10).font_bold().text_color(t.muted).child([...(title || "?")][0].toUpperCase());
  }

  row(t, fill, id, on, click, icon, label, note) {
    return h_flex().id(id).role("button").accessibility_label(note ? `${label}, ${note}` : label).aria_selected(on)
      .relative().h(28).flex_none().px(10).gap(9).items_center().cursor_pointer()
      .when(on, (el) => el.bg(fill.on).child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)))
      .when(!on, (el) => el.hover((s) => s.bg(fill.hover)))
      .on_click(click).child(icon)
      .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(label))
      .when(Boolean(note), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(note)));
  }

  list(t, fill) {
    const sections = this.sections(), q = this.query.value().trim();
    const choose = (i) => (_e, cx) => { this.pick = i; this.error = ""; this.name.focus(); cx.notify(); };
    const rows = sections.flatMap(([title, rows, slug]) => [
      div().id("sec-" + (slug ?? "recent")).h(26).flex_none().px(10).pt(8).text_size(11).text_color(t.dim).child(title),
      ...rows.map(({ o, i }) => {
        const open = this.openSpaces(o).length;
        return this.row(t, fill, "o-" + i, i === this.pick, choose(i), this.orgIcon(t, o.c, titleOf(o)), titleOf(o),
          open ? `${open} open` : slug ? "" : o.c.name || o.c.slug);
      }),
    ]);
    return v_flex().w(286).h_full().min_h(0).flex_none().border_r(1).border_color(t.border)
      .child(h_flex().h(44).flex_none().px(12).gap(9).items_center().border_b(1).border_color(t.border)
        .child(svg(ICON("search")).size(14).flex_none().text_color(this.focus === "query" ? t.foreground : t.dim))
        .child(Input.new(this.query).flex_1().text_color(t.foreground)))
      .child(v_flex().id("mm-proj-list").flex_1().min_h(0).px(6).pb(6).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .children(rows)
        .when(!rows.length, (el) => el.child(div().px(10).py(12).text_color(t.dim).child(q ? `No project matches “${q}”.` : "No projects linked here yet."))))
      .child(v_flex().flex_none().p(6).border_t(1).border_color(t.border)
        .child(this.row(t, fill, "o-other", false, (_e, cx) => this.pickOther(cx), svg(ICON("folder-plus")).size(15).flex_none().text_color(t.muted), "Another folder…"))
        .child(this.row(t, fill, "o-0", this.pick === 0, choose(0), svg(ICON("terminal")).size(15).flex_none().text_color(t.muted), "No project, just a terminal")));
  }

  details(t, fill, o) {
    const local = !o?.p, company = !local && !o.p.personal;
    const branch = slug(this.branch.value().trim()) || "main";
    const open = local ? [] : this.openSpaces(o);
    const org = company ? o.c.name || o.c.slug : "";
    const choice = (label, value) => div().id("vis-" + value).role("button").aria_selected(this.shared === value).h(28).flex_1().flex().items_center().justify_center().cursor_pointer()
      .when(this.shared === value, (el) => el.bg(fill.on).text_color(t.foreground))
      .when(this.shared !== value, (el) => el.text_color(t.dim).hover((s) => s.bg(fill.hover)))
      .on_click((_e, cx) => { this.shared = value; cx.notify(); }).child(label);
    const note = (text) => div().text_size(11).text_color(t.dim).child(text);
    const button = (id, label, primary, click) => h_flex().id(id).role("button").h(30).px(14).gap(8).items_center().cursor_pointer()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).font_medium())
      .when(!primary, (el) => el.text_color(t.muted).border(1).border_color(t.border).hover((s) => s.bg(fill.hover)))
      .on_click(click).child(label);
    const fields = v_flex().px(20).pt(16).pb(4).gap(14)
      .child(v_flex().gap(3).flex_none()
        .child(div().truncate().text_size(16).font_medium().child(local ? "No project" : titleOf(o)))
        .child(div().truncate().text_size(11).text_color(t.dim).when(!local, (el) => el.tooltip(o.p.folder))
          .child(local ? "A terminal in your home folder, only on this computer" : short(o.p.folder))))
      .when(open.length > 0, (el) => el.child(this.field(t, open.length > 2 ? `Already open (${open.length})` : "Already open", v_flex().border(1).border_color(t.border)
        .children(open.slice(0, 2).map((s) => this.row(t, fill, "open-" + s.id, false, () => { run("space.select", { id: s.id }); this.close(); },
          svg(ICON("terminal")).size(13).flex_none().text_color(t.dim), s.name, "Go to it"))))))
      .child(this.field(t, "Name", this.input(t, "name", this.name, null, this.suggested() || "Name it")))
      .when(!local, (el) => el.child(this.field(t, "Branch", v_flex().gap(5).child(this.input(t, "branch", this.branch, "git-branch"))
        .child(note(branch === "main" ? "Opens the project folder." : `Opens ${branch} in its own worktree.`)))))
      .when(company, (el) => el.child(this.field(t, "Who sees it", v_flex().gap(5)
        .child(h_flex().border(1).border_color(t.border).child(choice("Shared", true)).child(div().w(1).h(28).bg(t.border)).child(choice("Only me", false)))
        .child(note(this.shared ? `${org} sees who is in it and can join.` : "Stays on this computer.")))));
    return v_flex().flex_1().min_w(0).h_full().min_h(0)
      .child(div().id("mm-fields").flex_1().min_h(0).overflow_y_scroll().child(fields))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(20).pt(8).text_size(12).text_color(t.blocked).child(this.error)))
      .child(h_flex().flex_none().px(20).pt(12).pb(16).gap(8).justify_end()
        .child(button("mm-cancel", "Cancel", false, () => this.close()))
        .child(button("mm-create", this.busy ? "Creating…" : "Create space", true, (_e, cx) => this.go(cx))
          .when(this.busy, (el) => el.child(svg(ICON("spinner")).size(12).text_color(t.solid_foreground).spin(900)))));
  }

  render(cx) {
    this.cat = shared("mm.catalog"); // a copy each time it is read, so once per render
    if (!checking() && this.account !== this.cat?.account) return div().size_full();
    const t = theme();
    if (this.team) return this.team.render(t, this);
    this.readOpen();
    const o = this.options[this.pick], ink = t.foreground.slice(0, 7);
    const fill = { on: ink + "2e", hover: ink + "14" };
    return h_flex().id("mm-new-space").track_focus(this.handle).size_full().rounded(8).overflow_hidden().bg(t.popover).text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key !== "up" && e.key !== "down") return;
        this.move(e.key === "down" ? 1 : -1);
        cx.stop_propagation();
        cx.notify();
      })
      .child(this.list(t, fill))
      .child(this.details(t, fill, o));
  }
}
