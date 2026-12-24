// Every agent session open on this computer, as mm sees them (GET /v1/local/sessions, mm >= 0.4.0).
// The Desktop knows the ones in its own terminals; mm also knows the ones in another terminal app,
// in tmux or in the background. Without that mm the list is empty and Agents shows only the
// Desktop's own terminals.
import { exec, home, readTextFile, run, window as appWindow } from "herdr";
import { join } from "path";

let root;
async function endpoint() {
  if (!root) {
    const win = appWindow()?.platform === "windows";
    const env = await (win ? exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Write($env:MEGAMIND_HOME)"]) : exec("printenv", ["MEGAMIND_HOME"]));
    if (env.code !== 0 && (win || env.code !== 1)) return null;
    const dir = env.stdout.trim();
    if (dir && !(win ? /^(?:[a-z]:[\\/]|\\\\)/i : /^\//).test(dir)) return null;
    root = dir || join(home(), ".config", "megamind");
  }
  const ep = JSON.parse((await readTextFile(join(root, "mm", "api.json"))) || "null");
  return ep && /^http:\/\/127\.0\.0\.1:\d+$/.test(ep.url) && ep.token ? ep : null;
}

async function call(path, method = "GET") {
  const ep = await endpoint();
  if (!ep) throw Error("The local mm is not available.");
  const r = await fetch(ep.url + path, { method, headers: { Authorization: "Bearer " + ep.token } });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw Error(body?.message || body?.error || `mm answered ${r.status}`);
  return body;
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const POLL = 3000;
// mm resolves the terminal of a session just after it opens; until then it says "other".
const SETTLE = 2500;
const TIMEOUT = 8000;

// mm's answer as one list, each session once: `items`, or split by where they run. Null when it
// is not a list this code understands (an mm that does not say where a session runs, for one).
export function sessionsOf(answer) {
  const split = [answer?.local_desktop, answer?.local_outside_desktop].filter(Array.isArray).flat();
  const list = Array.isArray(answer?.items) ? answer.items : split.length || answer?.local_desktop ? split : null;
  if (!list) return null;
  const seen = new Map();
  for (const s of list) {
    if (!uuid.test(s?.session_id ?? "") || !["desktop", "background", "other"].includes(s.visibility)) continue;
    // Only what the list shows: last_seen changes at every heartbeat.
    const { session_id, harness, label, cwd, origin_session_id, open_command_id, opened_by, visibility, terminal, activity, idle_since, host } = s;
    seen.set(session_id, { session_id, harness, label, cwd, origin_session_id, open_command_id, opened_by, visibility, terminal, activity, idle_since, host });
  }
  return [...seen.values()].sort((a, b) => a.session_id < b.session_id ? -1 : 1);
}

// Only Pi reports when it works. Another client's session says "idle" during a turn too, so its
// state is not known (null).
export function sessionStatus(s) {
  if (s.harness !== "pi") return null;
  return s.activity === "working" ? "working" : s.activity === "done" ? "done" : "idle";
}

// For a session with a row of its own. "background": it has no window (mm runs it, or an agent
// started it from its shell).
// "outside": another terminal app, tmux, an editor.
export const placeOf = s => s.visibility !== "other" || s.opened_by === "session" ? "background" : "outside";

const folder = path => (path ?? "").replace(/^\/private(?=\/)/, "").replace(/[\\/]+$/, "");

// Which sessions the Desktop's terminals already show (`seats`: address -> session) and which
// need a row of their own (`apart`). terminals: the live ones of this computer; agentTerminals:
// those whose program reports a status.
export function placeSessions(sessions, terminals, agentTerminals) {
  const live = new Set(terminals.map(k => k.address));
  const seats = new Map();
  const apart = [];
  for (const s of sessions) {
    if (s.visibility !== "desktop") apart.push(s);
    // mm can be a moment behind: a terminal that ended here took its session with it.
    else if (!live.has(s.terminal)) continue;
    else if (seats.has(s.terminal)) apart.push(s); // an agent run by the agent in that terminal
    else seats.set(s.terminal, s);
  }
  // mm could not ask the core where a session runs: listing it beside its terminal would count it
  // twice. The terminal mm started for it carries its command; else it is an agent terminal nobody
  // claimed, with the same program and folder.
  const rest = apart.filter(s => {
    const own = s.visibility === "other" && s.open_command_id
      && terminals.find(k => k.labels?.["megamind.command"] === s.open_command_id && !seats.has(k.address));
    if (own) seats.set(own.address, s);
    return !own;
  });
  const free = agentTerminals.filter(k => !seats.has(k.address));
  return { seats, apart: rest.filter(s => {
    if (s.visibility !== "other") return true;
    const at = free.findIndex(k => k.program?.key === s.harness?.replace("-code", "") && folder(k.cwd) === folder(s.cwd));
    if (at < 0) return true;
    seats.set(free.splice(at, 1)[0].address, s);
    return false;
  }) };
}

// Moves a session mm runs in the background to a tab: mm stops that process and the tab resumes the
// same conversation, so there is never a second copy. Asks mm again first: stopping it during a turn
// would lose the turn. Returns why it did not, or null.
export async function moveToTab(id) {
  const s = sessionsOf(await call("/v1/local/sessions"))?.find(o => o.session_id === id);
  if (!s) return "This session already ended.";
  if (s.visibility !== "background") return "This session no longer runs in the background.";
  if (sessionStatus(s) === "working") return "It is working. Open it in a tab when it finishes.";
  const out = await call(`/v1/local/sessions/${id}/surface`, "POST");
  if (!Array.isArray(out?.argv) || !out.argv.length) return "mm did not say how to resume it.";
  run("tab.new", { name: s.label?.slice(0, 60), folder: out.cwd || s.cwd, argv: out.argv, focus: true });
  return null;
}

export class MmSessions {
  constructor(cx) {
    this.items = [];
    this.settled = new Set();
    this.since = new Map();
    this.busy = new Set();
    // Off the first render: the Desktop's own terminals need nothing from mm.
    cx.timer.after(1500, cx => this.refresh(cx));
    cx.timer.every(POLL, cx => { if (appWindow()?.visible) this.refresh(cx); });
  }

  refresh(cx) {
    const now = Date.now();
    if (this.loading && now - this.loading < TIMEOUT) return;
    // An mm that stopped answering says nothing about what is open now.
    if (this.loading) this.show([], cx);
    this.loading = now;
    cx.spawn(async cx => {
      let items = [];
      try { items = sessionsOf(await call("/v1/local/sessions")) ?? []; } catch {}
      if (this.loading !== now) return;
      this.loading = 0;
      this.show(items, cx);
    });
  }

  show(items, cx) {
    const now = Date.now();
    const first = !this.since.size && !this.shown && items.length;
    this.since = new Map(items.map(s => [s.session_id, this.since.get(s.session_id) ?? (first ? 0 : now)]));
    const settled = items.filter(s => now - this.since.get(s.session_id) >= SETTLE).map(s => s.session_id);
    this.settled = new Set(settled);
    this.items = items;
    const shown = JSON.stringify([items, settled]);
    if (shown === (this.shown ?? "[[],[]]")) return;
    this.shown = shown;
    cx.notify();
  }

  // Where each session goes, given the Desktop's terminals. A row of its own waits until mm had
  // time to find the session's terminal.
  place(terminals, agentTerminals) {
    const { seats, apart } = placeSessions(this.items, terminals, agentTerminals);
    return { seats, apart: apart.filter(s => this.settled.has(s.session_id)) };
  }

  // The Desktop terminal a session was opened from, through sessions that have none.
  openerTerminal(s, seats) {
    if (s.visibility === "desktop") return s.terminal;
    const at = new Map([...seats].map(([address, o]) => [o.session_id, address]));
    const tried = new Set();
    for (let id = s.origin_session_id; id && !tried.has(id);) {
      tried.add(id);
      if (at.has(id)) return at.get(id);
      const opener = this.items.find(o => o.session_id === id);
      if (opener?.terminal) return opener.terminal;
      id = opener?.origin_session_id;
    }
    return null;
  }

  // Close: mm ends the headless Agent; the history stays (pi --session <id>).
  close(s, cx) { this.act(s, cx, "close"); }

  act(s, cx, what) {
    if (this.busy.has(s.session_id)) return;
    this.busy.add(s.session_id);
    cx.notify();
    cx.spawn(async cx => {
      try { await call(`/v1/local/sessions/${s.session_id}/${what}`, "POST"); }
      catch (e) { console.warn(`mm session ${what}`, e); }
      finally {
        this.busy.delete(s.session_id);
        this.refresh(cx);
        cx.notify();
      }
    });
  }
}
