import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { mmApi, mmCall } from "./mm.js";

// Project setup after sign-in. mm scans, clones and registers; this view only chooses.
const KIND = { found: "Register existing folder", clone: "Clone and register", manual: "No automatic clone", conflict: "Resolve in mm", registered: "Already registered" };
const RANK = Object.keys(KIND);
const STEP = {
  loading: ["Looking for projects", "mm is reading your companies and the folders on this computer."],
  choose: ["Projects on this computer", "Review the folders and check what you want to set up."],
  confirm: ["Confirm setup", "Check the actions. No folder will be moved."],
  applying: ["Setting up projects", "mm is registering the folders and cloning what you checked."],
  done: ["Projects set up"],
  error: ["Could not continue"],
};

// A plan's rows, by company, what is left to do first. Apply compares rows of two plans.
function rows(plan) {
  return (plan?.companies ?? []).flatMap((c) => {
    const row = (key, title, path, kind) => ({ key, company: c.name || c.slug, title, path, kind });
    return [
      ...(c.matched ?? []).map((m) => row(c.slug + "/" + m.project_id, m.title || m.project_id, m.folder, m.by === "already_mapped" ? "registered" : "found")),
      ...(c.missing ?? []).map((m) => row(c.slug + "/" + m.project_id, m.title || m.project_id, m.target, m.clone_url && m.target ? "clone" : "manual")),
      ...(c.conflicts ?? []).map((x) => row("conflict:" + x.folder, "Conflicting folder", x.folder, "conflict")),
    ];
  }).sort((a, b) => a.company.localeCompare(b.company) || RANK.indexOf(a.kind) - RANK.indexOf(b.kind));
}

export class ProjectSetup {
  constructor(account) {
    this.account = account;
    this.items = [];
    this.pick = new Set();
  }

  run(cx, step, work) {
    this.step = step;
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) throw Error("mm is not running.");
        this.step = await work((method, path, body) => mmCall(api, method, path, body, this.account));
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.step = "error";
      }
      cx.notify();
    });
  }

  load(cx) {
    this.run(cx, "loading", async (mm) => {
      await mm("GET", "/v1/companies"); // refreshes the account's companies before the scan
      this.items = rows(await mm("GET", "/v1/onboard/plan?dry_run=true"));
      this.pick = new Set(this.items.filter((i) => i.kind === "found").map((i) => i.key));
      return "choose";
    });
  }

  // Only a non-dry plan can be applied, and only if it still says what was confirmed. Layout moves are never sent.
  apply(cx) {
    this.run(cx, "applying", async (mm) => {
      const want = this.selected();
      const plan = await mm("GET", "/v1/onboard/plan");
      const fresh = new Map(rows(plan).map((i) => [i.key, i]));
      if (want.some((i) => fresh.get(i.key)?.kind !== i.kind || fresh.get(i.key)?.path !== i.path)) throw Error("The projects changed. Refresh the search.");
      const keys = (kind) => want.filter((i) => i.kind === kind).map((i) => i.key);
      const r = await mm("POST", "/v1/onboard/apply", { plan_id: plan.plan_id, accept: keys("found"), clone: keys("clone") });
      this.summary = `${r?.applied?.length ?? 0} registered, ${r?.failed?.length ?? 0} failed.`;
      return "done";
    });
  }

  selected() { return this.items.filter((i) => this.pick.has(i.key)); }

  row(t, item, choosing) {
    const can = choosing && (item.kind === "found" || item.kind === "clone");
    const on = this.pick.has(item.key);
    return h_flex().id("p-" + item.key).gap(9).py(7).border_t_1().border_color(t.border).items_start()
      .when(can, (el) => el.cursor_pointer().on_click((_e, cx) => { on ? this.pick.delete(item.key) : this.pick.add(item.key); cx.notify(); }))
      .child(div().w(14).h(14).mt(2).rounded(4).border_1().border_color(can ? t.input : "#00000000").bg(can && on ? t.solid : "#00000000"))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(12.5).text_color(t.foreground).child(`${item.title} · ${KIND[item.kind]}`))
        .when(Boolean(item.path), (el) => el.child(div().truncate().text_size(11).text_color(t.muted).child(item.path))));
  }

  render(t, owner) {
    const step = this.step;
    const chosen = this.selected();
    const list = step === "confirm" ? chosen : ["choose", "done"].includes(step) ? this.items : [];
    const [title, hint = step === "done" ? this.summary : this.error] = STEP[step];
    const go = (to) => (_e, cx) => { this.step = to; cx.notify(); };
    const close = () => owner.close("signed_in");
    const buttons = {
      choose: [["setup-later", "Not now", false, close], chosen.length && ["setup-review", "Review selection", true, go("confirm")]],
      confirm: [["setup-back", "Back", false, go("choose")],
        ["setup-apply", chosen.some((i) => i.kind === "clone") ? "Confirm clone and register" : "Confirm register", true, (_e, cx) => this.apply(cx)]],
      error: [["setup-close", "Close", false, close], ["setup-retry", "Refresh search", true, (_e, cx) => this.load(cx)]],
      done: [["setup-done", "Done", true, close]],
    }[step] ?? [];
    return v_flex().id("root").size_full().bg(t.popover).p(20).gap(8)
      .child(h_flex().justify_between().child(div().text_size(12).font_semibold().text_color(t.foreground).child("Megamind"))
        .child(div().text_size(11).text_color(t.muted).child("● Account connected")))
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child(title))
      .child(owner.para(t, hint ?? ""))
      .child(v_flex().id("projects").flex_1().min_h(0).overflow_y_scrollbar()
        .when(step === "choose" && !list.length, (el) => el.child(owner.para(t, "No projects found in this account's companies.")))
        .children(list.flatMap((i, n) => [
          ...(list[n - 1]?.company !== i.company ? [div().pt(6).pb(4).text_size(11.5).font_semibold().text_color(t.ansi6).child(i.company)] : []),
          this.row(t, i, step === "choose"),
        ])))
      .child(h_flex().gap(8).pt(8).justify_end().border_t_1().border_color(t.border)
        .children(buttons.filter(Boolean).map((b) => owner.button(t, ...b))));
  }
}
