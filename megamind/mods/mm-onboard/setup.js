import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { mmApi, mmCall } from "./mm.js";

// Project setup after sign-in. mm scans, clones and registers; this view only chooses.
export class ProjectSetup {
  constructor(account) {
    this.account = account;
    this.step = "loading"; // loading | choose | confirm | applying | done | error
    this.plan = null;
    this.pick = {};
    this.error = null;
    this.result = null;
  }

  load(cx) {
    this.step = "loading";
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) throw Error("O mm não está rodando.");
        await mmCall(api, "GET", "/v1/companies", null, this.account);
        this.plan = await mmCall(api, "GET", "/v1/onboard/plan?dry_run=true", null, this.account);
        this.pick = {};
        for (const item of this.items()) if (item.kind === "found") this.pick[item.key] = true;
        this.step = "choose";
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.step = "error";
      }
      cx.notify();
    });
  }

  items() {
    const out = [];
    for (const c of this.plan?.companies ?? []) {
      for (const m of c.matched ?? []) out.push({ key: c.slug + "/" + m.project_id, company: c.name || c.slug, title: m.title || m.project_id,
        path: m.folder, kind: m.by === "already_mapped" ? "registered" : "found" });
      for (const m of c.missing ?? []) out.push({ key: c.slug + "/" + m.project_id, company: c.name || c.slug, title: m.title || m.project_id,
        path: m.target, kind: m.clone_url && m.target ? "clone" : "manual" });
      for (const x of c.conflicts ?? []) out.push({ key: "conflict:" + x.folder, company: c.name || c.slug, title: "Pasta em conflito",
        path: x.folder, kind: "conflict" });
    }
    const rank = { found: 0, clone: 1, manual: 2, conflict: 3, registered: 4 };
    return out.sort((a, b) => a.company.localeCompare(b.company) || rank[a.kind] - rank[b.kind]);
  }

  selected() { return this.items().filter((i) => this.pick[i.key]); }

  apply(cx) {
    this.step = "applying";
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        const want = this.selected();
        // Only a non-dry plan can be applied. Accepting a match registers the folder; layout moves are never sent.
        const plan = await mmCall(api, "GET", "/v1/onboard/plan", null, this.account);
        const fresh = new Map();
        for (const c of plan.companies ?? []) {
          for (const m of c.matched ?? []) fresh.set(c.slug + "/" + m.project_id, { kind: "found", path: m.folder });
          for (const m of c.missing ?? []) fresh.set(c.slug + "/" + m.project_id, { kind: "clone", path: m.target });
        }
        if (want.some((i) => fresh.get(i.key)?.kind !== i.kind || fresh.get(i.key)?.path !== i.path)) throw Error("Os projetos mudaram. Atualize a busca.");
        this.result = await mmCall(api, "POST", "/v1/onboard/apply", {
          plan_id: plan.plan_id,
          accept: want.filter((i) => i.kind === "found").map((i) => i.key),
          clone: want.filter((i) => i.kind === "clone").map((i) => i.key),
        }, this.account);
        this.step = "done";
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.step = "error";
      }
      cx.notify();
    });
  }

  row(t, item, check) {
    const label = { registered: "Já registrado", found: "Registrar pasta existente", clone: "Clonar e registrar",
      manual: "Sem clone automático", conflict: "Resolva no mm" }[item.kind];
    const can = check && (item.kind === "found" || item.kind === "clone");
    return h_flex().id("p-" + item.key).gap(9).py(7).border_t_1().border_color(t.border).items_start()
      .when(can, (el) => el.cursor_pointer().on_click((_e, cx) => { this.pick[item.key] = !this.pick[item.key]; cx.notify(); }))
      .child(div().w(14).h(14).mt(2).rounded(4).border_1().border_color(can ? t.input : "#00000000")
        .bg(can && this.pick[item.key] ? t.solid : "#00000000"))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(12.5).text_color(t.foreground).child(`${item.title} · ${label}`))
        .when(Boolean(item.path), (el) => el.child(div().truncate().text_size(11).text_color(t.muted).child(item.path))));
  }

  render(t, owner) {
    const list = this.step === "confirm" ? this.selected() : this.items();
    const groups = [];
    for (const item of list) {
      if (groups.at(-1)?.name !== item.company) groups.push({ name: item.company, items: [] });
      groups.at(-1).items.push(item);
    }
    const title = { loading: "Procurando projetos", choose: "Projetos neste computador", confirm: "Confirmar configuração",
      applying: "Configurando projetos", done: "Projetos configurados", error: "Não foi possível continuar" }[this.step];
    const hint = { loading: "O mm está lendo as empresas e as pastas deste computador.",
      choose: "Revise as pastas e marque o que deseja configurar.", confirm: "Confira as ações. Nenhuma pasta será movida.",
      applying: "O mm está registrando as pastas e clonando o que você marcou.",
      done: `${this.result?.applied?.length ?? 0} registrado(s), ${this.result?.failed?.length ?? 0} com falha.`,
      error: this.error }[this.step];
    const any = this.selected().length > 0;
    const cloning = this.selected().some((i) => i.kind === "clone");
    return v_flex().id("root").size_full().bg(t.popover).p(20).gap(8)
      .child(h_flex().justify_between().child(div().text_size(12).font_semibold().text_color(t.foreground).child("Megamind"))
        .child(div().text_size(11).text_color(t.muted).child("● Conta conectada")))
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child(title))
      .child(owner.para(t, hint ?? ""))
      .child(v_flex().id("projects").flex_1().min_h(0).overflow_y_scrollbar()
        .when(this.step === "choose" && list.length === 0, (el) => el.child(owner.para(t, "Nenhum projeto encontrado nas empresas da conta.")))
        .when(["choose", "confirm", "done"].includes(this.step), (el) => el.children(groups.map((g) => v_flex()
          .child(div().pt(6).pb(4).text_size(11.5).font_semibold().text_color(t.ansi6).child(g.name))
          .children(g.items.map((i) => this.row(t, i, this.step === "choose")))))))
      .child(h_flex().gap(8).pt(8).justify_end().border_t_1().border_color(t.border)
        .when(this.step === "choose", (el) => el
          .child(owner.button(t, "setup-later", "Agora não", false, () => owner.close("signed_in")))
          .child(any ? owner.button(t, "setup-review", "Revisar seleção", true, (_e, cx) => { this.step = "confirm"; cx.notify(); }) : div()))
        .when(this.step === "confirm", (el) => el
          .child(owner.button(t, "setup-back", "Voltar", false, (_e, cx) => { this.step = "choose"; cx.notify(); }))
          .child(owner.button(t, "setup-apply", cloning ? "Confirmar clone e registro" : "Confirmar registro", true, (_e, cx) => this.apply(cx))))
        .when(this.step === "error", (el) => el
          .child(owner.button(t, "setup-close", "Fechar", false, () => owner.close("signed_in")))
          .child(owner.button(t, "setup-retry", "Atualizar busca", true, (_e, cx) => this.load(cx))))
        .when(this.step === "done", (el) => el.child(owner.button(t, "setup-done", "Concluir", true, () => owner.close("signed_in")))));
  }
}
