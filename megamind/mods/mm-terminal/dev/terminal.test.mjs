// node --import ./megamind/mods/mm-onboard/dev/shims.mjs --test megamind/mods/mm-terminal/dev/*.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { host, theme } from "herdr";
import { find, textOf } from "gpui-kit";
import Chat from "../../mm-space/main.js";
import Terminal from "../main.js";
import { doors, launch } from "../launch.js";

const space = { id: "s1", folder: "/project with spaces", active: true };
const client = "/tmp/it's a $(false) client.json";
const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));

test("all palette commands, layouts and collision-free Work shortcuts", () => {
  const header = new Chat().header(theme(), "Megamind");
  const button = find(header, "mm-terminal-work");
  assert.equal(textOf(button), "Work");
  button.click();
  assert.equal(host.runs.pop()[0], "mm-terminal.work");
  assert.deepEqual(read("../mod.json").palette.map(p => p.command).sort(),
    [...Object.keys(doors), "network"].map(k => `mm-terminal.${k}`).sort());
  for (const name of ["main", "megamind"]) {
    const layout = read(`../../../../defaults/layouts/${name}.json`);
    assert.match(JSON.stringify(layout), /"mod":"mm-terminal"/);
  }
  for (const [ext, key] of [[".macos", "cmd-shift-j"], ["", "ctrl-shift-j"]]) {
    const original = read(`../../../../src/keys/shipped/mm-0.6.1-keys${ext}.json`);
    assert.ok(Object.values(original).every(section => !(key in section)));
    original.global[key] = "mm-terminal.work";
    assert.deepEqual(read(`../../../../defaults/keys${ext}.json`), original);
  }
});

test("adoption is asynchronous; refocus by terminal label, not tab name, without sending keys", async () => {
  const launches = [], kept = [], timers = [];
  const cx = { spawn() {}, timer: { after: (_, fn) => timers.push(fn) } };
  const mod = new Terminal();
  mod.init({}, cx);
  host.spaces = [space];
  host.hc = args => { (args[0] === "keep" ? kept : launches).push(args); return { code: 0, stdout: '{"address":"t3"}' }; };
  host.terminals = [{ address: "t1", labels: { "herdr.space": "other", "mm.terminal": "work" } }];
  host.panes = [{ terminal: "t1", pane: "a", name: "Work" }];
  await mod.open("work", cx);
  await mod.open("network", cx);
  assert.equal(launches.length, 1);
  const args = launches[0];
  assert.ok(args.includes("--no-parent") && args.includes("herdr.space=s1") && args.includes("mm.terminal=work"));
  assert.ok(!args.some(arg => arg.startsWith("herdr.tab=")));
  assert.equal(args[args.indexOf("--cwd") + 1], space.folder);
  host.terminals.push({ address: "t3", labels: { "herdr.space": "s1", "mm.terminal": "work" } });
  host.panes.push({ terminal: "t3", pane: "b", tab: "tab" });
  timers.shift()(cx);
  assert.deepEqual(kept, [["keep", "t3", "--off"]]);
  assert.deepEqual(host.runs.at(-1), ["pane.focus", { pane: "b" }]);
  host.runs = [];
  await mod.open("network", cx);
  assert.deepEqual(host.runs, [["pane.focus", { pane: "b" }]]);
  await mod.open("gmail", cx); // cancelled picker
  host.spaces = [{ ...space, machine: "remote" }];
  await mod.open("channels", cx);
  assert.equal(launches.length, 1);
});

test("real Unix launcher: clean environment, literal paths, exit and held errors", { skip: process.platform === "win32" }, t => {
  const root = mkdtempSync(join(tmpdir(), "mm-door-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, ".local/bin");
  mkdirSync(bin, { recursive: true });
  function run(key, env = {}) {
    const args = launch(space, key, { root, client, dark: false });
    const [cmd, ...argv] = args.slice(args.indexOf("--") + 1);
    const r = spawnSync(cmd, argv, { input: "\n", encoding: "utf8", timeout: 4000, cwd: root, env: {
      HOME: root, PATH: "/usr/bin:/bin", SHELL: "/usr/bin/true", PI_SESSION_ID: "x", CLAUDECODE: "1",
      GEMINI_CLI: "x", CODEX_THREAD_ID: "x", MEGAMIND_ORIGIN_SESSION: "x", ...env,
    } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  assert.match(run("work", { PATH: bin }), /missing.*install.*\s+Press Enter/);
  writeFileSync(join(bin, "mm"), `#!/bin/sh
[ -z "$PI_SESSION_ID$CLAUDECODE$GEMINI_CLI$CODEX_THREAD_ID$MEGAMIND_ORIGIN_SESSION" ] || exit 2
[ "$MEGAMIND_HOME" = "$HOME" ] && [ "$COLORFGBG" = '0;15' ] || exit 3
case $1 in
version) echo "\${VERSION:-0.12.0}" ;;
status) echo "Account:    \${ACCOUNT:-demo}" ;;
*) printf '<%s>' "$@"; exit "\${FAIL:-0}" ;;
esac\n`, { mode: 0o755 });
  assert.equal(run("work"), "<work>");
  assert.equal(run("approve"), "<approve>");
  assert.equal(run("setup"), "<approve><setup>");
  assert.equal(run("channels"), "<channels><channels><--help>");
  assert.equal(run("whatsapp"), "<channels><connect><whatsapp>");
  assert.equal(run("gmail"), `<channels><connect><gmail><--client><${client}>`);
  assert.equal(run("work", { VERSION: "v1.0.0" }), "<work>");
  for (const VERSION of ["0.9.9", "0.11.99", "0.12.0-rc.1"]) assert.match(run("work", { VERSION }), /mm update.*\s+Press Enter/);
  assert.match(run("work", { ACCOUNT: "not signed in" }), /mm login.*\s+Press Enter/);
  assert.match(run("work", { FAIL: "1" }), /<work>\s+Press Enter/);
});
