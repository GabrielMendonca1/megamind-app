import { exec, home, readTextFile, window } from "herdr";
import { join } from "path";

export const SITE = "https://megamind.ogtecnologia.com.br";
let root;
export async function mmApi() {
  if (!root) {
    // Same precedence as mm's paths.Resolve, including USERPROFILE via home() on Windows.
    const win = window()?.platform === "windows";
    const env = win ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Write($env:MEGAMIND_HOME)"])
      : await exec("printenv", ["MEGAMIND_HOME"]);
    if (env.code !== 0 && (win || env.code !== 1)) throw Error("Não foi possível localizar o mm.");
    const override = env.stdout.replace(/[\r\n]+$/, "");
    if (override && !(win ? /^(?:[a-z]:[\\/]|\\\\)/i : /^\//).test(override)) throw Error("MEGAMIND_HOME precisa ser absoluto.");
    root = override || join(home(), ".config", "megamind");
  }
  const text = await readTextFile(join(root, "mm", "api.json")).catch(() => null);
  if (!text) return null;
  const api = JSON.parse(text);
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(api.url) || !api.token) throw Error("Endereço local do mm inválido.");
  return api;
}

export async function mmCall(api, method, path, body, account) {
  const headers = { Authorization: "Bearer " + api.token, "Content-Type": "application/json" };
  if (account) headers["Megamind-Account"] = account;
  const r = await fetch(api.url + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw Error(r.status === 409 ? "A conta ou o plano mudou. Atualize a busca." : `O mm não concluiu ${path} (${r.status}).`);
  return r.status === 204 ? null : r.json();
}
