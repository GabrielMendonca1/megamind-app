// Each Herdr mod is a standalone module root. Keep this client identical in mm-new-space.
import { exec, home, readTextFile, window as appWindow } from "herdr";
import { join } from "path";

export const unavailable = "Ainda não disponível neste hub.";
let root;
export async function endpoint() {
  if (!root) {
    const win = appWindow()?.platform === "windows";
    const env = win ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Write($env:MEGAMIND_HOME)"])
      : await exec("printenv", ["MEGAMIND_HOME"]);
    if (env.code !== 0 && (win || env.code !== 1)) throw Error("Não foi possível localizar o mm.");
    const override = env.stdout.replace(/[\r\n]+$/, "");
    if (override && !(win ? /^(?:[a-z]:[\\/]|\\\\)/i : /^\//).test(override)) throw Error("MEGAMIND_HOME precisa ser absoluto.");
    root = override || join(home(), ".config", "megamind");
  }
  const raw = await readTextFile(join(root, "mm", "api.json"));
  if (!raw) return null;
  const ep = JSON.parse(raw);
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(ep.url) || !ep.token) throw Error("Endereço do mm inválido.");
  return ep;
}

export async function connect(slug, email) {
  const api = await endpoint();
  if (!api) return null;
  async function request(path, method, data, account) {
    const headers = { Authorization: "Bearer " + api.token };
    if (account) headers["Megamind-Account"] = account;
    if (data) headers["Content-Type"] = "application/json";
    const r = await fetch(api.url + path, { method, headers, body: data ? JSON.stringify(data) : undefined });
    if (!r.ok) throw Error(r.status === 501 ? unavailable : r.status === 409 ? "Conflito no hub. Atualize e tente novamente." : `O mm não concluiu o pedido (${r.status}).`);
    return r.json();
  }
  const status = await request("/v1/status", "GET");
  if (!status.signed_in || !status.account?.id || status.account.email !== email) throw Error("A conta mudou. Aguarde o catálogo atualizar.");
  const prefix = "/v1/companies/" + encodeURIComponent(slug);
  return { account: status.account.id, features: status.features ?? [],
    raw: (path, method = "GET", data) => request(path, method, data, status.account.id),
    call: (path, method = "GET", data) => request(prefix + path, method, data, status.account.id),
    // mm's hub proxy (/hub/{slug}/...): asks addressed to this person live in /me/requests.
    hub: (path, method = "GET", data) => request("/hub/" + encodeURIComponent(slug) + path, method, data, status.account.id) };
}

// One status read for every company of the account (the chat panel lists them all).
export async function session(email) {
  const api = await endpoint();
  if (!api) return null;
  const c = await connect("_", email);
  const companyOf = (slug) => {
    const base = "/v1/companies/" + encodeURIComponent(slug), proxy = "/hub/" + encodeURIComponent(slug);
    return { call: (path, method, data) => c.raw(base + path, method, data), hub: (path, method, data) => c.raw(proxy + path, method, data) };
  };
  return { api, account: c.account, features: c.features, company: companyOf, raw: c.raw };
}
