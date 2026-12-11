import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, props, closeOverlay, setShared, window, checking } from "herdr";
import { ProjectSetup } from "./setup.js";
import { SITE, mmApi, mmCall } from "./mm.js";

// Sign in to Megamind or skip. Opened as a dialog by mm-projects, or from the palette.
export default class MegamindOnboard extends View {
  init(_props, cx) {
    this.state = "loading"; // loading | missing | ready
    this.status = null;
    this.error = null;
    this.copied = false;
    if (checking()) return;
    this.load(cx);
    cx.timer.every(2000, (cx) => {
      if (!this.status?.signed_in) this.load(cx);
    });
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) this.state = "missing";
        else {
          this.status = await mmCall(api, "GET", "/v1/status");
          if (this.status?.signed_in && !this.setup) {
            this.setup = new ProjectSetup(this.status.account?.id);
            this.setup.load(cx);
          }
          this.state = "ready";
        }
      } catch {
        this.state = "missing";
      }
      cx.notify();
    });
  }

  login(cx) {
    cx.spawn(async (cx) => {
      try {
        const api = await mmApi();
        if (!api) throw new Error("o mm não está rodando");
        await mmCall(api, "POST", "/v1/account/login", { open_browser: true });
        this.status = { ...this.status, login: { state: "pending" } };
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  close(outcome) {
    setShared("mm.onboard", outcome);
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  button(t, id, label, primary, onClick) {
    return div().id(id).px(14).py(7).rounded(8).cursor_pointer().text_size(13).font_semibold()
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .border_1().border_color(primary ? t.solid : t.border)
      .hover((s) => s.opacity(0.9)).on_click(onClick).child(label);
  }

  para(t, text) {
    return div().text_size(13).line_height("20px").text_color(t.muted).child(text);
  }

  body(t) {
    if (this.state === "loading") return this.para(t, "Procurando o Megamind nesta máquina…");
    if (this.state === "missing") {
      const cmd = window()?.platform === "windows" ? `irm ${SITE}/install.ps1 | iex` : `curl -fsSL ${SITE}/install.sh | sh`;
      return v_flex().gap(10)
        .child(this.para(t, "O cliente do Megamind (mm) ainda não está instalado. Rode esta linha num terminal; esta tela continua sozinha quando ele estiver pronto."))
        .child(h_flex().gap(8).p(10).rounded(8).bg(t.background).border_1().border_color(t.input).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(cmd))
          .child(this.button(t, "mm-copy", this.copied ? "Copiado" : "Copiar", false, (_e, cx) => {
            cx.write_to_clipboard(cmd);
            this.copied = true;
            cx.notify();
          })));
    }
    if (this.status?.signed_in) {
      const acc = this.status.account ?? {};
      return h_flex().gap(8).p(12).rounded(10).border_1().border_color(t.border).bg(t.raised).items_center()
        .child(div().w(8).h(8).rounded(4).bg(t.ansi2))
        .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(acc.email || acc.name || "Conectado"));
    }
    const login = this.status?.login?.state;
    return v_flex().gap(10)
      .when(login === "pending", (el) => el.child(this.para(t, "Termine o login no navegador. Esta tela atualiza sozinha.")))
      .when(login === "failed" || Boolean(this.error), (el) =>
        el.child(div().text_size(12.5).text_color(t.blocked).child(this.error || this.status?.login?.error || "O login falhou. Tente de novo.")));
  }

  render(cx) {
    const t = theme();
    const signed = Boolean(this.status?.signed_in);
    const pending = this.status?.login?.state === "pending";
    if (signed && this.setup) return this.setup.render(t, this);
    return v_flex().id("root").size_full().bg(t.popover).p(22).gap(16)
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child("Entrar no Megamind"))
      .child(this.para(t, "O Megamind conecta você aos sócios e aos agentes deles: conversas, pedidos e os projetos da empresa. Você pode entrar agora ou depois; os terminais funcionam sem conta."))
      .child(this.body(t))
      .child(h_flex().gap(8).pt(4).justify_end()
        .when(!signed, (el) => el.child(this.button(t, "mm-later", "Agora não", false, () => this.close("skipped"))))
        .child(signed
          ? this.button(t, "mm-done", "Continuar", true, () => this.close("signed_in"))
          : this.state === "ready"
            ? this.button(t, "mm-login", pending ? "Esperando o navegador…" : "Entrar com o navegador", true, (_e, cx) => this.login(cx))
            : div()));
  }
}
