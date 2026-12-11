// Node stand-ins for the Herdr host modules, so dev/e2e.py runs the mod's own api/chat/events code.
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
const shim = { herdr: "herdr-shim.mjs", net: "net-shim.mjs" };
export async function resolve(spec, ctx, next) {
  if (shim[spec]) return { url: new URL(shim[spec], ${JSON.stringify(import.meta.url)}).href, shortCircuit: true };
  return next(spec, ctx);
}`));
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
