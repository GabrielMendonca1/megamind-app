import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

// sheet-side/sessions.js: which sessions mm reports need a row beside the app's own terminals.
async function load(globals: Record<string, unknown> = {}) {
  const url = new URL("../defaults/mods/sheet-side/sessions.js", import.meta.url);
  const source = (await readFile(url, "utf8")).replace(/^import .*;\n/gm, "").replace(/^export /gm, "");
  return new Function(...Object.keys(globals), `${source}\nreturn { sessionsOf, sessionStatus, placeOf, placeSessions, MmSessions, moveToTab };`)(...Object.values(globals));
}

const id = (n: number) => `01a2a514-0000-7000-8000-${String(n).padStart(12, "0")}`;
const session = (n: number, over = {}) => ({
  session_id: id(n), harness: "pi", label: `pi · p${n}`, cwd: `/p${n}`, opened_by: "person",
  visibility: "other", activity: "idle", last_seen: String(Math.random()), ...over,
});
const terminal = (address: string, over = {}) => ({ address, state: "live", status: "idle", cwd: "/elsewhere", program: { key: "pi" }, ...over });
const ids = (list: { session_id: string }[]) => list.map(s => s.session_id);

test("reads the flat list, the split list and nothing else, each session once", async () => {
  const { sessionsOf } = await load();
  const inside = session(1, { visibility: "desktop", terminal: "t1" });
  expect(ids(sessionsOf({ items: [session(2), inside, inside] }))).toEqual([id(1), id(2)]);
  expect(ids(sessionsOf({ local_desktop: [inside], local_outside_desktop: [session(2), inside] }))).toEqual([id(1), id(2)]);
  expect(sessionsOf({ local_desktop: [], local_outside_desktop: [] })).toEqual([]);
  for (const answer of [null, {}, { items: null }, { error: "x" }]) expect(sessionsOf(answer)).toBeNull();
  // An mm that does not say where a session runs could make the app count it twice.
  expect(sessionsOf({ items: [{ ...session(1), visibility: undefined }, { ...session(2), session_id: "../x" }] })).toEqual([]);
});

test("a session in one of the app's terminals gets no second row", async () => {
  const { placeSessions, sessionsOf } = await load();
  const items = sessionsOf({ items: [
    session(1, { visibility: "desktop", terminal: "t1" }),
    session(2, { visibility: "desktop", terminal: "t9" }), // its terminal already ended here
    session(3, { visibility: "background" }),
    session(4),
  ] });
  const terminals = [terminal("t1"), terminal("t2")];
  const { seats, apart } = placeSessions(items, terminals, terminals);
  expect([...seats.keys()]).toEqual(["t1"]);
  expect(ids(apart)).toEqual([id(3), id(4)]);
});

test("an agent run inside another agent's terminal is a session of its own", async () => {
  const { placeSessions, placeOf, sessionsOf } = await load();
  const items = sessionsOf({ items: [1, 2].map(n => session(n, { visibility: "desktop", terminal: "t1" })) });
  const { seats, apart } = placeSessions(items, [terminal("t1")], [terminal("t1")]);
  expect(seats.get("t1").session_id).toBe(id(1));
  expect(ids(apart)).toEqual([id(2)]);
  expect(placeOf(apart[0])).toBe("background");
});

test("when mm could not find a session's terminal, the same agent is not counted twice", async () => {
  const { placeSessions, sessionsOf } = await load();
  const items = sessionsOf({ items: [
    session(1, { harness: "claude-code", cwd: "/private/tmp/a" }), session(2, { cwd: "/tmp/a" }), session(3, { cwd: "/tmp/a" }),
  ] });
  const terminals = [terminal("t1", { cwd: "/tmp/a/", program: { key: "claude" } }), terminal("t2", { cwd: "/tmp/a" })];
  const { seats, apart } = placeSessions(items, terminals, terminals);
  expect([seats.get("t1").session_id, seats.get("t2").session_id]).toEqual([id(1), id(2)]);
  expect(ids(apart)).toEqual([id(3)]);
});

test("a terminal mm started is matched by its command, whatever its program looks like", async () => {
  const { placeSessions, sessionsOf } = await load();
  const items = sessionsOf({ items: [
    session(1, { open_command_id: "local-a", opened_by: "session" }),
    session(2, { open_command_id: "local-a", opened_by: "session" }), // run by it, with its environment
    session(3, { open_command_id: "local-b", visibility: "background" }),
  ] });
  const terminals = [terminal("t3", { status: null, program: { key: "cursor" }, labels: { "megamind.command": "local-a" } })];
  const { seats, apart } = placeSessions(items, terminals, []);
  expect(seats.get("t3").session_id).toBe(id(1));
  expect(ids(apart)).toEqual([id(2), id(3)]);
});

test("a client that never reports its turns has no known state", async () => {
  const { sessionStatus } = await load();
  expect(["working", "done", "idle"].map(activity => sessionStatus(session(1, { activity })))).toEqual(["working", "done", "idle"]);
  expect(sessionStatus(session(1, { harness: "claude-code" }))).toBeNull();
});

test("the list calls only what MmSessions has", async () => {
  const { MmSessions } = await load();
  const list = await readFile(new URL("../defaults/mods/sheet-side/agents.js", import.meta.url), "utf8");
  const used = new Set([...list.matchAll(/this\.mm\??\.(\w+)\(/g)].map(m => m[1]));
  expect([...used].sort()).toEqual(["close", "openerTerminal", "place"]);
  for (const name of used) expect(typeof MmSessions.prototype[name]).toBe("function");
});

async function harness() {
  const world = { answer: { items: [] } as unknown, api: true, now: 1000, visible: true, calls: [] as string[], actions: [] as unknown[], notified: 0, hang: false };
  const every: ((cx: unknown) => void)[] = [];
  let tasks: Promise<void>[] = [];
  const mod = await load({
    exec: async () => ({ code: 0, stdout: "/mm" }), home: () => "/home", join: (...p: string[]) => p.join("/"),
    readTextFile: async () => world.api ? JSON.stringify({ url: "http://127.0.0.1:1", token: "x" }) : null,
    run: (...args: unknown[]) => world.actions.push(args), appWindow: () => ({ platform: "macos", visible: world.visible }),
    Date: { now: () => world.now, parse: Date.parse },
    fetch: async (url: string, { method }: { method: string }) => {
      world.calls.push(`${method} ${new URL(url).pathname}`);
      if (world.hang) return new Promise(() => {});
      return { ok: true, status: 200, json: async () => method === "POST" ? { argv: ["pi", "--session", id(1)], cwd: "/p1" } : structuredClone(world.answer) };
    },
  });
  const cx = {
    notify() { world.notified++; }, spawn(fn: (cx: unknown) => Promise<void>) { tasks.push(fn(cx)); },
    timer: { after() {}, every(_ms: number, fn: (cx: unknown) => void) { every.push(fn); } },
  };
  const mm = new mod.MmSessions(cx);
  return { world, mm, mod, async tick() {
    world.now += 3000;
    for (const fn of every) fn(cx);
    if (!world.hang) { await Promise.all(tasks); tasks = []; }
  } };
}

test("sessions come and go within two polls, and a new one waits for mm to find its terminal", async () => {
  const { world, mm, tick } = await harness();
  const apart = () => ids(mm.place([], []).apart);
  world.answer = { items: [session(1)] };
  await tick();
  expect(apart()).toEqual([id(1)]);
  world.answer = { items: [session(1), session(2)] };
  await tick();
  expect(apart()).toEqual([id(1)]);
  await tick();
  expect(apart()).toEqual([id(1), id(2)]);
  // Heartbeats alone redraw nothing.
  const drawn = world.notified;
  world.answer = { items: [session(1), session(2)] };
  await tick();
  expect(world.notified).toBe(drawn);
  world.answer = { items: [session(2)] };
  await tick();
  expect(apart()).toEqual([id(2)]);
});

test("when mm stops or hangs, its sessions leave the list and come back with it", async () => {
  const { world, mm, tick } = await harness();
  world.answer = { items: [session(1)] };
  await tick();
  world.api = false;
  await tick();
  expect(mm.items).toEqual([]);
  world.api = true;
  await tick();
  await tick();
  expect(ids(mm.place([], []).apart)).toEqual([id(1)]);
  world.hang = true;
  for (let i = 0; i < 4; i++) await tick();
  expect(mm.items).toEqual([]);
});

test("only an idle session mm runs moves to a tab", async () => {
  const { world, mod } = await harness();
  const posts = () => world.calls.filter(c => c.startsWith("POST"));
  for (const over of [{}, { visibility: "background", activity: "working" }, { visibility: "desktop", terminal: "t1" }]) {
    world.answer = { items: [session(1, over)] };
    expect(typeof await mod.moveToTab(id(1))).toBe("string");
  }
  world.answer = { items: [] };
  expect(await mod.moveToTab(id(1))).toBe("This session already ended.");
  expect(posts()).toEqual([]);
  expect(world.actions).toEqual([]);
  world.answer = { items: [session(1, { visibility: "background" })] };
  expect(await mod.moveToTab(id(1))).toBeNull();
  expect(posts()).toEqual([`POST /v1/local/sessions/${id(1)}/surface`]);
  expect(world.actions).toHaveLength(1);
});

test("a session is under the terminal its opener runs in, also through other sessions", async () => {
  const { mm, mod } = await harness();
  mm.items = mod.sessionsOf({ items: [
    session(1, { visibility: "desktop", terminal: "t1" }), session(2, { origin_session_id: id(1) }),
    session(3, { origin_session_id: id(2) }), session(4, { origin_session_id: id(9) }), session(5, { origin_session_id: id(5) }),
  ] });
  expect(mm.items.map((s: unknown) => mm.openerTerminal(s, new Map()))).toEqual(["t1", "t1", "t1", null, null]);
  // An opener matched to its terminal by the app, when mm could not.
  expect(mm.openerTerminal(mm.items[3], new Map([["t4", session(9)]]))).toBe("t4");
});
