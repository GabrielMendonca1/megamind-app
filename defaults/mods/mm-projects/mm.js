// The local mm daemon: its address and token live in mm/api.json.
import { home, readTextFile } from "herdr";

export const SITE = "https://megamind.ogtecnologia.com.br";

export async function mmApi() {
  const text = await readTextFile(home() + "/.config/megamind/mm/api.json").catch(() => null);
  return text ? JSON.parse(text) : null;
}

export async function mmCall(api, method, path, body) {
  const r = await fetch(api.url + path, {
    method,
    headers: { Authorization: "Bearer " + api.token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(path + ": " + r.status);
  return r.status === 204 ? null : r.json();
}
