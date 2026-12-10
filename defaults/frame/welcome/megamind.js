// Megamind sign-in, the welcome's first page. Talks to the local mm daemon (mm/api.json).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { home, readTextFile, window } from "herdr";

const SITE = "https://megamind.ogtecnologia.com.br";

async function api() {
  const text = await readTextFile(home() + "/.config/megamind/mm/api.json").catch(() => null);
  return text ? JSON.parse(text) : null;
}

async function call(a, method, path, body) {
  const r = await fetch(a.url + path, {
    method,
    headers: { Authorization: "Bearer " + a.token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(path + ": " + r.status);
  return r.json();
}

// state: { mm: "loading" | "missing" | "ready", status, error }
export function megamindInit(view, cx) {
  view.mm = { mm: "loading", status: null, error: null };
  const load = (cx) =>
    cx.spawn(async (cx) => {
      try {
        const a = await api();
        if (!a) view.mm = { ...view.mm, mm: "missing" };
        else view.mm = { mm: "ready", status: await call(a, "GET", "/v1/status"), error: null };
      } catch {
        view.mm = { ...view.mm, mm: "missing" };
      }
      cx.notify();
    });
  load(cx);
  // Catches the browser login finishing, or mm being installed meanwhile.
  cx.timer.every(2000, (cx) => {
    if (view.page === 1 && !view.mm.status?.signed_in) load(cx);
  });
}

export function megamindSignedIn(view) {
  return Boolean(view.mm?.status?.signed_in);
}

function login(view, cx) {
  cx.spawn(async (cx) => {
    try {
      const a = await api();
      if (!a) throw new Error("mm não está rodando");
      await call(a, "POST", "/v1/account/login", { open_browser: true });
      view.mm = { ...view.mm, error: null, status: { ...view.mm.status, login: { state: "pending" } } };
    } catch (e) {
      view.mm = { ...view.mm, error: String(e?.message ?? e) };
    }
    cx.notify();
  });
}

export function megamindPage(view, t) {
  const s = view.mm ?? { mm: "loading" };
  const page = v_flex().gap(18).child(
    view.title(
      t,
      "Entrar no Megamind",
      "O Megamind conecta você aos sócios e aos agentes deles: conversas, pedidos e os projetos da empresa. Você pode entrar agora ou depois; os terminais funcionam sem conta.",
    ),
  );
  if (s.mm === "loading") return page.child(view.para(t, "Procurando o Megamind nesta máquina…"));
  if (s.mm === "missing") {
    const win = window()?.platform === "windows";
    const cmd = win ? `irm ${SITE}/install.ps1 | iex` : `curl -fsSL ${SITE}/install.sh | sh`;
    return page
      .child(view.para(t, "O cliente do Megamind (mm) ainda não está instalado. Rode esta linha num terminal; esta tela continua sozinha quando ele estiver pronto:"))
      .child(view.copyLine(t, cmd, "w-mm-install"));
  }
  if (megamindSignedIn(view)) {
    const acc = s.status.account ?? {};
    const raw = s.status.companies;
    const list = Array.isArray(raw) ? raw.map((c) => c?.name || c?.slug || String(c)) : raw && typeof raw === "object" ? Object.keys(raw) : [];
    const companies = list.join(", ");
    return page.child(
      v_flex().gap(6).p(14).rounded(10).border_1().border_color(t.border).bg(t.raised)
        .child(h_flex().gap(8).items_center()
          .child(div().w(8).h(8).rounded(4).bg(t.ansi2))
          .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(acc.email || acc.name || "Conectado")))
        .when(Boolean(companies), (el) => el.child(view.para(t, "Empresas: " + companies))),
    );
  }
  const pending = s.status?.login?.state === "pending";
  const failed = s.status?.login?.state === "failed";
  return page
    .child(h_flex().child(view.button(t, "w-mm-login", pending ? "Esperando o navegador…" : "Entrar com o navegador", true, (_e, cx) => login(view, cx))))
    .when(pending, (el) => el.child(view.para(t, "Termine o login na janela do navegador. Esta tela atualiza sozinha.")))
    .when(failed || Boolean(s.error), (el) => el.child(div().text_size(12.5).text_color(t.blocked).child(s.error || s.status?.login?.error || "O login falhou. Tente de novo.")));
}
