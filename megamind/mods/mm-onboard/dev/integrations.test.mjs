// The Integrations dialog against `mm integrations --json`, with no real mm.
import test from "node:test";
import assert from "node:assert/strict";
import { host } from "./herdr-shim.mjs";
import { makeCx } from "./harness.mjs";
const { default: Integrations } = await import("../../mm-integrations/main.js");

const row = (name, state = "connected") => ({ name, title: name, state, actions: ["connect"] });
async function open(report) {
  const cx = makeCx(), view = new Integrations();
  cx.timer.after = () => {}; // the test refreshes; the poll would spin on this clock
  host.overlays.length = host.execs.length = 0;
  host.exec = (_program, args) => ({ code: 0, stdout: args[0] === "integrations" ? JSON.stringify(args[1] === "connect" ? { state: "pending", message: "Copied." } : report()) : "", stderr: "" });
  view.init({}, cx);
  view.refresh(cx);
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(setImmediate); };
  await settle();
  return { cx, view, settle };
}
const logins = () => host.execs.filter((e) => e[1] === "login").length;

test("without a server Entrar asks for the address instead of failing in mm", async () => {
  const d = await open(() => ({ integrations: [], account: { state: "none", actions: ["login"] } }));
  d.view.login(d.cx); await d.settle();
  assert.equal(logins(), 0);
  assert.equal(host.overlays.at(-1).mod, "mm-onboard");
});

test("one server signed out: Entrar waits for that sign-in, not for the account that is still connected", async () => {
  const account = { state: "connected", site: "https://a.test", actions: ["login"] };
  const d = await open(() => ({ integrations: [], account }));
  let finish;
  const exec = host.exec;
  host.exec = (program, args) => args[0] === "login" ? new Promise((r) => { finish = r; }) : exec(program, args);
  d.view.login(d.cx); await d.settle();
  assert.equal(d.view.waiting, "account");
  finish({ code: 0, stdout: "", stderr: "" }); await d.settle();
  assert.equal(d.view.waiting, null);
});

test("connecting another personal agent waits for a new row", async () => {
  let items = [row("agents"), row("agent-1")];
  const d = await open(() => ({ integrations: items, account: { state: "connected", site: "https://a.test", actions: [] } }));
  d.view.action(items[0], "connect", d.cx); await d.settle();
  assert.equal(d.view.waiting, "agents");
  items = [...items, row("agent-2")];
  d.view.refresh(d.cx, true); await d.settle();
  assert.equal(d.view.waiting, null);
});
