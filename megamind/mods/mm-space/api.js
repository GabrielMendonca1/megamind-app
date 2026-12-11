// mm's local API (api.json under MEGAMIND_HOME, else ~/.config/megamind) and its hub proxy.
import { exec, home, readTextFile, window as appWindow } from "herdr";
import { join } from "path";

let root;
export async function endpoint() {
  if (!root) {
    const win = appWindow()?.platform === "windows";
    const env = await (win ? exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Write($env:MEGAMIND_HOME)"]) : exec("printenv", ["MEGAMIND_HOME"]));
    if (env.code !== 0 && (win || env.code !== 1)) throw Error("Não foi possível localizar o mm.");
    const dir = env.stdout.trim();
    if (dir && !(win ? /^(?:[a-z]:[\\/]|\\\\)/i : /^\//).test(dir)) throw Error("MEGAMIND_HOME precisa ser absoluto.");
    root = dir || join(home(), ".config", "megamind");
  }
  const ep = JSON.parse((await readTextFile(join(root, "mm", "api.json"))) || "null");
  if (ep && (!/^http:\/\/127\.0\.0\.1:\d+$/.test(ep.url) || !ep.token)) throw Error("Endereço do mm inválido.");
  return ep;
}

// hub(slug, path, method?, data?) calls /hub/{slug}{path} as the signed-in account of `email`.
export async function connect(email) {
  const ep = await endpoint();
  if (!ep) throw Error("O mm local não está disponível.");
  const request = async (path, method = "GET", data, account) => {
    const r = await fetch(ep.url + path, { method, body: data && JSON.stringify(data), headers: { Authorization: "Bearer " + ep.token,
      ...(account && { "Megamind-Account": account }), ...(data && { "Content-Type": "application/json" }) } });
    if (!r.ok) throw Error(r.status === 409 ? "Conflito no hub. Atualize e tente novamente." : `O mm não concluiu o pedido (${r.status}).`);
    return r.json();
  };
  const st = await request("/v1/status");
  if (!st.signed_in || !st.account?.id || st.account.email !== email) throw Error("A conta mudou. Aguarde o catálogo atualizar.");
  return (slug, path, method, data) => request("/hub/" + encodeURIComponent(slug) + path, method, data, st.account.id);
}
