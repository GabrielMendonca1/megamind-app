import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { mmApi, mmCall } from "./mm.js";

// Project setup after sign-in. mm scans, clones and registers; this view only chooses.
const KIND = { found: "Registrar pasta existente", clone: "Clonar e registrar", manual: "Sem clone automático", conflict: "Resolva no mm", registered: "Já registrado" };
const RANK = Object.keys(KIND);
const STEP = {
  loading: ["Procurando projetos", "O mm está lendo as empresas e as pastas deste computador."],
  choose: ["Projetos neste computador", "Revise as pastas e marque o que deseja configurar."],
  confirm: ["Confirmar configuração", "Confira as ações. Nenhuma pasta será movida."],
  applying: ["Configurando projetos", "O mm está registrando as pastas e clonando o que você marcou."],
  done: ["Projetos configurados"],
  error: ["Não foi possível continuar"],
};

// A plan's rows, by company, what is left to do first. Apply compares rows of two plans.
function rows(plan) {
  return (plan?.companies ?? []).flatMap((c) => {
    const row = (key, title, path, kind) => ({ key, company: c.name || c.slug, title, path, kind });
    return [
      ...(c.matched ?? []).map((m) => row(c.slug + "/" + m.project_id, m.title || m.project_id, m.folder, m.by === "already_mapped" ? "registered" : "found")),
      ...(c.missing ?? []).map((m) => row(c.slug + "/" + m.project_id, m.title || m.project_id, m.target, m.clone_url && m.target ? "clone" : "manual")),
      ...(c.conflicts ?? []).map((x) => row("conflict:" + x.folder, "Pasta em conflito", x.folder, "conflict")),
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
        if (!api) throw Error("O mm não está rodando.");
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
      if (want.some((i) => fresh.get(i.key)?.kind !== i.kind || fresh.get(i.key)?.path !== i.path)) throw Error("Os projetos mudaram. Atualize a busca.");
      const keys = (kind) => want.filter((i) => i.kind === kind).map((i) => i.key);
      const r = await mm("POST", "/v1/onboard/apply", { plan_id: plan.plan_id, accept: keys("found"), clone: keys("clone") });
      this.summary = `${r?.applied?.length ?? 0} registrado(s), ${r?.failed?.length ?? 0} com falha.`;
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
      choose: [["setup-later", "Agora não", false, close], chosen.length && ["setup-review", "Revisar seleção", true, go("confirm")]],
      confirm: [["setup-back", "Voltar", false, go("choose")],
        ["setup-apply", chosen.some((i) => i.kind === "clone") ? "Confirmar clone e registro" : "Confirmar registro", true, (_e, cx) => this.apply(cx)]],
      error: [["setup-close", "Fechar", false, close], ["setup-retry", "Atualizar busca", true, (_e, cx) => this.load(cx)]],
      done: [["setup-done", "Concluir", true, close]],
    }[step] ?? [];
    return v_flex().id("root").size_full().bg(t.popover).p(20).gap(8)
      .child(h_flex().justify_between().child(div().text_size(12).font_semibold().text_color(t.foreground).child("Megamind"))
        .child(div().text_size(11).text_color(t.muted).child("● Conta conectada")))
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child(title))
      .child(owner.para(t, hint ?? ""))
      .child(v_flex().id("projects").flex_1().min_h(0).overflow_y_scrollbar()
        .when(step === "choose" && !list.length, (el) => el.child(owner.para(t, "Nenhum projeto encontrado nas empresas da conta.")))
        .children(list.flatMap((i, n) => [
          ...(list[n - 1]?.company !== i.company ? [div().pt(6).pb(4).text_size(11.5).font_semibold().text_color(t.ansi6).child(i.company)] : []),
          this.row(t, i, step === "choose"),
        ])))
      .child(h_flex().gap(8).pt(8).justify_end().border_t_1().border_color(t.border)
        .children(buttons.filter(Boolean).map((b) => owner.button(t, ...b))));
  }
}
