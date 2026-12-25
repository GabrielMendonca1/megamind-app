// The window of a company's board: Open, Taken, Done and Notes, and a page per post.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, props, shared } from "herdr";
import { Board, COLUMNS, ending } from "./board.js";

const EVERY = 30000; // without a "board" event (an older hub, or a stream that dropped)
const icon = (name) => svg("mods/workspace-chrome/" + name + ".svg");
const text = (size, color, s) => div().text_size(size).text_color(color).child(s ?? "");
const paragraphs = (s) => s.split(/\n+/).map((l) => l.trim()).filter(Boolean);
const EMPTY = { open: "No open tasks.", taken: "Nobody is on a task.", done: "Nothing finished yet.", note: "No notes yet." };

export function ago(iso, now = Date.now()) {
  const min = Math.floor((now - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return "";
  if (min < 1) return "now";
  return min < 60 ? min + "m" : min < 1440 ? Math.floor(min / 60) + "h" : Math.floor(min / 1440) + "d";
}

export class BoardView {
  constructor(want, cx) {
    this.board = new Board(want);
    const input = (placeholder, submit) => {
      const state = InputState.new({ placeholder });
      state.on("change", (_e, cx) => cx.notify());
      if (submit) state.on("submit", (_e, cx) => submit(cx));
      return state;
    };
    this.title = input("Title", (cx) => this.add(cx));
    this.body = input("Details (optional)", (cx) => this.add(cx));
    this.answer = input("Write a reply or a result…", (cx) => this.reply(cx));
    this.scroll = ScrollHandle.new();
    if (checking()) return;
    this.at = shared("mm.board")?.at;
    let last = Date.now();
    cx.timer.after(0, (cx) => this.board.refresh(cx));
    cx.timer.every(1000, (cx) => {
      const b = this.board, at = shared("mm.board")?.at, account = shared("mm.catalog")?.account || null;
      if (at === this.at && account === b.account && Date.now() - last < EVERY) return;
      this.at = at; last = Date.now();
      b.refresh(cx);
    });
  }

  close() { this.board.closed = true; this.board.reset(null); }

  // What is being written never moves to another company or post.
  clear() { for (const s of [this.title, this.body, this.answer]) s.set_value(""); this.adding = this.confirm = null; }
  pick(cx, slug, project) { this.clear(); this.board.pick(slug, project); this.board.refresh(cx); cx.notify(); }
  show(cx, p) { this.clear(); this.board.show(cx, p); }
  add(cx) {
    const a = this.adding; if (!a) return;
    this.board.add(cx, { title: this.title.value(), body: this.body.value(), task: a.task, project: this.board.project }, () => this.clear());
  }
  reply(cx) { const v = this.answer.value(); this.board.reply(cx, v, () => this.answer.value() === v && this.answer.set_value("")); }

  button(t, id, title, action, kind) {
    const busy = this.board.sending;
    return div().id(id).role("button").h(26).px(10).flex().items_center().rounded(6).flex_none().text_size(12.5)
      .bg(kind === "main" ? t.solid ?? t.foreground : t.raised).text_color(kind === "main" ? t.solid_foreground ?? t.background : kind === "danger" ? t.blocked : t.foreground)
      .when(busy, (el) => el.opacity(0.5)).when(!busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)))
      .on_click((_e, cx) => busy || action(cx)).child(title);
  }
  chip(t, id, label, on, action) {
    return div().id(id).role("button").h(24).px(9).flex().items_center().rounded(6).flex_none().max_w(180).cursor_pointer().text_size(12)
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => action(cx)).child(div().truncate().child(label));
  }
  field(t, state) {
    return h_flex().h(34).px(10).rounded(7).bg(t.raised).items_center().flex_1().min_w(0).child(Input.new(state).flex_1().min_w(0).text_color(t.foreground));
  }

  header(t) {
    const b = this.board, open = b.open;
    return h_flex().flex_none().h(48).pl(open ? 10 : 18).pr(12).gap(8).items_center()
      .when(!!open, (el) => el.child(div().id("board-back").role("button").accessibility_label("Back to the board").p(5).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.show(cx, null)).child(icon("chevron-left").size(15).text_color(t.muted))))
      .child(div().flex_none().text_size(15).font_semibold().child("Board"))
      .when(b.companies.length < 2, (el) => el.child(text(13, t.muted, b.company?.name || "")))
      .when(b.companies.length > 1, (el) => el.children(b.companies.map((c) => this.chip(t, "board-co-" + c.slug, c.name || c.slug, c.slug === b.slug, (cx) => this.pick(cx, c.slug, "")))))
      .child(div().flex_1())
      .when(!open && !!b.cols && !this.adding, (el) => el
        .child(this.button(t, "board-note", "New note", (cx) => { this.adding = { task: false }; this.title.focus(); cx.notify(); }))
        .child(this.button(t, "board-task", "New task", (cx) => { this.adding = { task: true }; this.title.focus(); cx.notify(); }, "main")))
      .child(div().id("board-close").role("button").accessibility_label("Close").tooltip("Close").p(5).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => closeOverlay(props().overlay)).child(icon("x").size(14).text_color(t.muted)));
  }

  // Projects with posts here, and the one being shown.
  projects(t) {
    const b = this.board, names = shared("mm.catalog")?.projects?.[b.slug] ?? [];
    const ids = new Set(Object.values(b.cols ?? {}).flatMap((c) => c.items.map((p) => p.project)).filter(Boolean));
    if (b.project) ids.add(b.project);
    if (!ids.size) return null;
    return h_flex().flex_none().px(16).pb(8).gap(4).flex_wrap().child(this.chip(t, "board-p-all", "All projects", !b.project, (cx) => this.pick(cx, b.slug, "")))
      .children([...ids].sort().slice(0, 12).map((id) => this.chip(t, "board-p-" + id, this.project(names, id), b.project === id, (cx) => this.pick(cx, b.slug, id))));
  }
  project(names, id) { const p = names.find((x) => x.id === id); return p?.title || p?.name || id; }

  form(t) {
    const task = this.adding.task, b = this.board, where = b.project ? this.project(shared("mm.catalog")?.projects?.[b.slug] ?? [], b.project) : null;
    return v_flex().flex_none().mx(16).mb(10).p(12).gap(8).rounded(9).border(1).border_color(t.border)
      .child(text(12.5, t.muted, (task ? "New task" : "New note") + (where ? " in " + where : "") + ". Everyone " + (where ? "who sees this project" : "in " + (b.company?.name || "the company")) + " can read it" + (task ? ", and an agent may take it." : ".")))
      .child(h_flex().child(this.field(t, this.title))).child(h_flex().child(this.field(t, this.body)))
      .child(h_flex().gap(6).items_center().child(text(12, t.blocked, b.error).flex_1().min_w(0))
        .child(this.button(t, "board-add-no", "Cancel", (cx) => { this.clear(); b.error = ""; cx.notify(); }))
        .child(this.button(t, "board-add", b.sending ? "Posting…" : task ? "Post task" : "Post note", (cx) => this.add(cx), "main")));
  }

  card(t, p) {
    const end = ending(p), names = shared("mm.catalog")?.projects?.[this.board.slug] ?? [];
    return v_flex().id("board-" + p.id).flex_none().p(10).gap(5).rounded(8).bg(t.raised).border(1).border_color(t.raised).cursor_pointer().hover((s) => s.border_color(t.muted))
      .on_click((_e, cx) => this.show(cx, p))
      .child(div().text_size(13).font_semibold().line_height("19px").max_h(57).overflow_hidden().child(p.title))
      .child(h_flex().gap(6).items_center().child(text(12, t.muted, p.taker && p.state !== "open" ? "Taken by " + p.taker.name : p.by?.name).flex_1().min_w(0).truncate())
        .child(text(11.5, t.dim, ago(p.moved)).flex_none()))
      .when(!!end && (end.warn || p.state !== "done"), (el) => el.child(text(12, end.warn ? t.blocked : t.muted, end.short ?? end.text).truncate()))
      .when(!!p.project && !this.board.project || p.replies > 0, (el) => el.child(h_flex().gap(8).items_center()
        .child(text(11.5, t.dim, this.board.project ? "" : p.project && this.project(names, p.project)).flex_1().min_w(0).truncate())
        .when(p.replies > 0, (el) => el.child(text(11.5, t.dim, p.replies + (p.replies === 1 ? " reply" : " replies")).flex_none()))));
  }

  column(t, [state, name]) {
    const col = this.board.cols[state];
    return v_flex().flex_1().min_w(0).min_h(0).h_full()
      .child(h_flex().flex_none().h(28).px(4).gap(6).items_center().child(text(12.5, t.muted, name).font_semibold())
        .child(text(12, t.dim, col.items.length ? col.items.length + (col.next ? "+" : "") : "")))
      .child(v_flex().id("board-col-" + state).flex_1().min_h(0).gap(8).pb(14).pr(4).overflow_y_scrollbar()
        .children(col.items.map((p) => this.card(t, p)))
        .when(!col.items.length, (el) => el.child(text(12.5, t.dim, EMPTY[state]).px(4)))
        .when(!!col.next, (el) => el.child(this.button(t, "board-more-" + state, col.loading ? "Loading…" : "Show older", (cx) => this.board.more(cx, state)))));
  }

  detail(t) {
    const b = this.board, o = b.open, p = o.post, end = p && ending(p), names = shared("mm.catalog")?.projects?.[b.slug] ?? [];
    if (!p) return text(13, t.muted, o.error).p(18);
    const state = COLUMNS.find(([s]) => s === p.state)?.[1] ?? null, task = !p.note, going = p.state === "open" || p.state === "taken";
    const block = (label, s, warn) => v_flex().flex_none().gap(4).child(text(12, warn ? t.blocked : t.muted, label)).children(paragraphs(s).map((l) => div().text_size(13).child(l)));
    return v_flex().flex_1().min_h(0)
      .child(v_flex().id("board-post").flex_1().min_h(0).px(18).pb(14).gap(14).overflow_y_scrollbar().track_scroll(this.scroll)
        .child(v_flex().flex_none().gap(4).child(div().text_size(17).font_semibold().child(p.title))
          .child(text(12.5, t.muted, [task ? state : "Note", p.by && "from " + p.by.name, p.project && this.project(names, p.project), ago(p.at)].filter(Boolean).join(" · ")))
          .when(!!p.taker && p.state !== "open", (el) => el.child(text(12.5, t.muted, "Taken by " + p.taker.name))))
        .when(!!p.body && p.body !== p.title, (el) => el.child(v_flex().flex_none().gap(6).children(paragraphs(p.body).map((l) => div().text_size(13).child(l)))))
        .when(!!end || !!p.result, (el) => el.child(v_flex().flex_none().p(12).rounded(8).border(1).border_color(end?.warn ? t.blocked : t.border).child(block(end?.text ?? "Last message", p.result, end?.warn))))
        .child(text(12.5, t.muted, "Replies").pt(4))
        .children((o.thread ?? []).map((r) => r.notice ? text(12.5, t.muted, [r.body, ago(r.at)].join(" · ")).flex_none() : v_flex().flex_none().gap(2)
          .child(h_flex().gap(6).child(div().text_size(12.5).font_semibold().truncate().child(r.by)).child(text(11.5, t.dim, ago(r.at))))
          .children(paragraphs(r.body).map((l) => div().text_size(13).child(l)))))
        .when(!o.thread?.length, (el) => el.child(text(12.5, t.dim, o.thread ? "No replies yet." : o.error ? "" : "Loading…"))))
      .child(v_flex().flex_none().px(18).pt(10).pb(16).gap(8).border_t(1).border_color(t.border)
        .when(!!(b.error || o.error), (el) => el.child(text(12, t.blocked, b.error || o.error)))
        .child(h_flex().gap(8).items_center().child(this.field(t, this.answer))
          .child(this.button(t, "board-reply", b.sending ? "Sending…" : "Reply", (cx) => this.reply(cx), task && b.canFinish(p) ? undefined : "main"))
          .when(task && b.canFinish(p), (el) => el.child(this.button(t, "board-done", "Mark done", (cx) => b.end(cx, "done", this.answer.value(), () => this.answer.set_value("")), "main"))))
        .when(task && b.canFinish(p), (el) => el.child(h_flex().items_center().child(text(12, t.dim, "Mark done sends the text above as the result.").flex_1())
          .when(going && b.mine(p), (el) => el.child(this.confirm === p.id
            ? h_flex().gap(6).child(this.button(t, "board-keep", "Keep it", (cx) => { this.confirm = null; cx.notify(); })).child(this.button(t, "board-cancel-yes", "Cancel for everyone", (cx) => b.end(cx, "cancelled", "", () => { this.confirm = null; }), "danger"))
            : this.button(t, "board-cancel", "Cancel task", (cx) => { this.confirm = p.id; cx.notify(); }))))));
  }

  render(t) {
    const b = this.board, account = shared("mm.catalog")?.account || null;
    const stale = !checking() && b.account && account !== b.account; // signed out or switched: show nothing of the old account
    const note = stale ? account ? "The account changed. Refreshing…" : "Checking your Megamind account…" : b.company ? b.cols ? "" : b.failed || "Loading the board…"
      : b.account ? "None of your companies has a board yet. It comes with an update of the company's Megamind." : "Sign in to Megamind to see your company's board.";
    const root = v_flex().id("mm-board").size_full().bg(t.popover).text_color(t.foreground).text_size(13);
    if (note) return root.child(stale ? h_flex().h(48).flex_none() : this.header(t)).child(text(13, b.failed && !stale ? t.blocked : t.muted, note).px(18).py(6));
    return root.child(this.header(t))
      .when(!!b.failed, (el) => el.child(text(12, t.blocked, b.failed + " Showing what was read last.").px(18).pb(8)))
      .child(b.open ? this.detail(t) : v_flex().flex_1().min_h(0)
        .when(!!this.adding, (el) => el.child(this.form(t))).child(this.projects(t) ?? div())
        .child(h_flex().flex_1().min_h(0).px(14).gap(12).items_start().children(COLUMNS.map((c) => this.column(t, c)))));
  }
}
