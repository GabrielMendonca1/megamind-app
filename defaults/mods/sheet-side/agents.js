import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, run, shared, setAgentOrder, openOverlay, window, layoutOptions } from "herdr";
import { currentBar, onDesk, round, rowHeight } from "./desk.js";
import { MmSessions, placeOf, sessionStatus } from "./sessions.js";

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgency = status => rank[status] ?? 0;
const sections = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle", unknown: "No status" };
export const groupedBySpace = () => shared("agents.sort") === "grouped";

// The status of a terminal that is not in agents(). A helper's done is its parent's news: idle.
const terminalStatus = (k, done) => k.status === "error" ? "blocked" : k.status === "done" ? done : k.status;

// mm's client names -> the program table's icons (programs.json).
const harnessIcon = {
  pi: ["pi", true], "claude-code": ["claude", false], codex: ["codex", false],
  gemini: ["gemini", true], antigravity: ["antigravity", false], muse: ["muse", true],
};
const programOf = s => {
  const [name, tint] = harnessIcon[s.harness] ?? ["agent", true];
  return { icon: `icons/${name}.svg`, tint };
};
const baseName = path => (path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
// What mm calls a session nobody named: "pi · folder".
const sessionTitle = s => s.label && !s.label.startsWith(`${s.harness} · `) ? s.label : null;
const placeTooltip = s => placeOf(s) === "background" ? "Running in the background" : `Running outside this app${s.host ? `, in ${s.host}` : ""}`;

// Keep the same title rules as the shipped Agents list.
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function labelsFor(list) {
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  const labels = new Map();
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const lead = many ? a : leads.get(a.tab);
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (lead?.terminal ?? lead?.address) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

function mark(t, status, compact = false) {
  if (status === "blocked") return h_flex().h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(round(5))
    .bg(t.blocked + "26").text_color(t.blocked).text_size(10.5).font_semibold().child(compact ? "!" : "Needs you");
  const slot = h_flex().w(14).flex_none().items_center().justify_center();
  if (status === "working") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900));
  const dot = div().size(7).rounded(round(4));
  if (status === "idle") return slot.child(dot.border(1.5).border_color(t.idle ?? t.dim));
  return status === "done" ? slot.child(dot.bg(t.done)) : slot;
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

export class AgentList {
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    this.folded = new Set();
    this.pendingPins = new Map();
    this.writingPins = new Set();
    this.restoringPins = new Set();
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && (agents().length || this.mm?.items.length)) cx.notify(); });
    // Sessions open on this computer outside the Desktop's terminals.
    this.mm = persist ? new MmSessions(cx) : null;
  }

  // A close button shown on hover.
  closer(t, id, tooltip, action) {
    return div().id(id).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tooltip)
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(svg("mods/workspace-chrome/x.svg").size(12));
  }

  // Everything the list shows, each open session once: agents in panes, the helpers under them,
  // terminals with no row above them (`loose`) and mm's sessions that are in no terminal here,
  // under the agent that opened them (`kids`) or on their own (`apart`). `count` is all of them.
  census() {
    const all = terminals();
    const list = agents();
    const paned = new Map(list.map(a => [a.address, a.status]));
    const inPane = new Map(panes().filter(p => p.terminal).map(p => [p.terminal, p]));
    const here = all.filter(k => k.state === "live" && !k.address.includes("/"));
    const { seats, apart } = this.mm?.place(here, here.filter(k => k.status)) ?? { seats: new Map(), apart: [] };
    const started = k => k.labels?.["megamind.background"] || k.labels?.["megamind.command"];
    const isAgent = k => paned.has(k.address) || k.status || seats.has(k.address) || (started(k) && !inPane.has(k.address));

    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = paned.get(k.address) ?? terminalStatus(k, "idle");
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));

    // Terminal -> the agent row it is under.
    const under = new Map();
    for (const a of list) {
      if (nested.has(a.address) && !a.pinned) continue;
      for (const k of helpers.get(a.address)) if (!under.has(k.terminal.address)) under.set(k.terminal.address, a.address);
      under.set(a.address, a.address);
    }
    const loose = here.filter(k => !under.has(k.address) && isAgent(k)).map(k => {
      const seat = seats.get(k.address);
      return { terminal: k, seat, pane: inPane.get(k.address), state: terminalStatus(k, "done") ?? (seat ? sessionStatus(seat) : "idle") };
    });
    const kids = new Map();
    const alone = [];
    for (const s of apart) {
      const top = under.get(this.mm.openerTerminal(s, seats));
      if (top) kids.set(top, [...(kids.get(top) ?? []), s]);
      else alone.push(s);
    }
    const shown = new Set([...paned.keys(), ...loose.map(k => k.terminal.address)]);
    for (const ks of helpers.values()) for (const { terminal: k } of ks) if (isAgent(k)) shown.add(k.address);
    return { all, list, paned, helpers, nested, loose, kids, apart: alone, count: shown.size + apart.length };
  }

  // A row's place when it is not in a pane here, like the machine's name on a remote agent.
  tag(t, text) {
    return div().flex_none().text_size(10).text_color(t.dim).child(text);
  }

  // A click never touches the session: the menu says where it runs and what can be done.
  openSession(s) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: 270, height: placeOf(s) === "background" ? 196 : 180,
      props: { menu: "session", session: { ...s, title: sessionTitle(s) ?? baseName(s.cwd) } } });
  }

  // An open session with no terminal here (another terminal app, tmux, or mm's background).
  // x closes the ones mm runs; their history stays. Nothing here ends the others.
  mmRow(t, s, nested, byPriority) {
    const key = `mm-${s.session_id}`;
    const status = sessionStatus(s);
    const title = sessionTitle(s);
    const name = baseName(s.cwd) || s.session_id.slice(0, 8);
    const closes = s.visibility === "background" && this.hovered === key;
    const idle = Date.parse(s.idle_since ?? "");
    return h_flex().id(key).h(rowHeight(nested ? 26 : 30)).pl(nested ? 28 : 8).pr(8).gap(7).rounded(round(7)).flex_none().items_center()
      .role("button").accessibility_label([name, title, placeTooltip(s)].filter(Boolean).join(", "))
      .hover(st => st.bg(t.hover)).cursor_pointer().when(this.mm.busy.has(s.session_id), el => el.opacity(0.5))
      .tooltip([placeTooltip(s), title, s.cwd].filter(Boolean).join(" · "))
      .on_hover((over, cx) => { if (over) this.hovered = key; else if (this.hovered === key) this.hovered = null; cx.notify(); })
      .on_click(() => this.openSession(s))
      .when(nested, el => el.child(div().self_start().mt(-4).w(9).h(17).mr(-3).flex_none().border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input)))
      .child(appIcon(programOf(s), nested ? 14 : 15, t))
      .child(nested ? div().flex_1().min_w(0).truncate().text_color(t.muted).child(title ?? name)
        : h_flex().flex_1().min_w(0).items_center().gap(5)
          .child(div().min_w(0).max_w(title ? 112 : 200).truncate().text_color(status === "working" || status === "done" ? t.foreground : t.muted).child(name))
          .when(Boolean(title), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${title}`))))
      .child(this.tag(t, placeOf(s)))
      .when(closes, el => el.child(this.closer(t, `mm-close-${s.session_id}`, "Close (history stays)", cx => this.mm.close(s, cx))))
      .when(!closes && !nested && idle > 0, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(age(Date.now() - idle))))
      .child(mark(t, status, byPriority));
  }

  // mm names the session better than its terminal does.
  looseTitle({ terminal: k, seat }) {
    return (seat && (sessionTitle(seat) || baseName(seat.cwd))) || k.name || clean(k.title) || k.template || k.program?.name || k.address;
  }

  openLoose({ terminal: k, pane }) {
    if (pane) run("pane.focus", { pane: pane.pane });
    else run("terminal.peek", { terminal: k.address });
  }

  // An agent terminal with no row above it. In a pane (its program reports no status), click goes
  // there. Else mm or an agent started it in the background: click shows it over the tab (keep as
  // tab, close) and x ends it.
  looseRow(t, item, byPriority) {
    const { terminal: k, seat, pane, state } = item;
    const key = `bg-${k.address}`;
    const pic = appIcon(seat ? programOf(seat) : k.program, 15, t);
    const closes = !pane && this.hovered === key;
    return h_flex().id(key).h(rowHeight(30)).px(8).gap(7).rounded(round(7)).flex_none().items_center()
      .hover(st => st.bg(t.hover)).cursor_pointer()
      .tooltip([k.cwd, k.address].filter(Boolean).join(" · "))
      .on_hover((over, cx) => { if (over) this.hovered = key; else if (this.hovered === key) this.hovered = null; cx.notify(); })
      .on_click(() => this.openLoose(item))
      .when(Boolean(pic), el => el.child(pic))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.looseTitle(item)))
      .when(!pane, el => el.child(this.tag(t, "background")))
      .when(closes, el => el.child(this.closer(t, `bg-close-${k.address}`, "Close", () => run("terminal.kill", { terminal: k.address }))))
      .child(mark(t, state, byPriority));
  }

  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  row(t, a, { label, detail }, members, now, byPriority, folded, forced) {
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - this.changed[a.address].at);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const pic = appIcon(a.program, 15, t);
    const full = byPriority || a.pinned;
    const title = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label);
    const helperStatus = members.reduce((top, kid) => urgency(kid.status) > urgency(top) ? kid.status : top, null);
    const working = members.filter(kid => kid.status === "working").length;
    // An idle parent whose helpers work is not idle: it shows their spinner.
    const own = a.status === "idle" && working > 0 ? "working" : a.status;
    return h_flex().id(`agent-${a.address}`).h(rowHeight(30)).px(8).gap(7).rounded(round(7)).flex_none().items_center()
      .when(a.focused, el => el.bg(t.selected)).when(a.focused && onDesk(), el => el.relative().child(currentBar(t, div)))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip([a.space_name, detail, machine].filter(Boolean).join(" · "))
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), el => el.child(div().id(`agent-icon-${a.address}`).flex_none().child(pic)
        .when(members.length > 0 && !forced, icon => icon.on_click(toggle))))
      .child(h_flex().flex_1().min_w(0).items_center().gap(5)
        .child(div().min_w(0).max_w(full && detail ? 112 : 200).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(title))
        .when(full && Boolean(detail), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${detail}`))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(working > 0 ? `${working} working` : String(members.length)))))
      .when(this.hovered === a.address, el => el.child(
        div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))))
      .when(this.hovered !== a.address, el => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(duration)))
      .child(mark(t, own, byPriority && !a.pinned));
  }

  subRow(t, parent, { terminal: k, status, lines }, shown, listed, byPriority) {
    const pic = appIcon(k.program, 14, t);
    return h_flex().id(`helper-${parent}-${k.address}`).h(26).pl(28).pr(8).rounded(round(7)).flex_none().items_center()
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(() => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address }))
      .children(lines.map(line => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(mark(t, status, byPriority));
  }

  rows(t, rail, { all, list: agentList, paned: listed, helpers, nested, loose, kids: mmKids, apart }) {
    if (this.persist) this.restorePins(all);
    const list = agentList.map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const quietOf = a => (mmKids.get(a.address) ?? []).map(s => ({ session: s, status: sessionStatus(s) === "done" ? "idle" : sessionStatus(s) }));
    const status = a => [a.status, ...[...helpers.get(a.address), ...quietOf(a)].map(k => k.status === "done" ? "idle" : k.status)]
      .reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({ agent: a, state: status(a) }));
    const byPriority = !groupedBySpace();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);
    // The same groups hold what has no agent row: by state, or in its space, else by place.
    const others = [...loose.map(k => ({ loose: k, state: k.state })), ...apart.map(s => ({ session: s, state: sessionStatus(s) }))];

    const ordered = [...pinned, ...rest];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    const railCell = (id, tooltip, program, state, open) => h_flex().flex_none().justify_center().child(h_flex().id(id).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().hover(s => s.bg(t.hover)).tooltip(tooltip).on_click(open)
      .child(h_flex().flex_1().min_w(0).justify_end().children([appIcon(program, 15, t)].filter(Boolean))).child(mark(t, state, true)));
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(mark(t, a.status, true)))).concat(
      loose.map(k => railCell(`bg-${k.terminal.address}`, this.looseTitle(k), k.seat ? programOf(k.seat) : k.terminal.program, k.state, () => this.openLoose(k))),
      [...mmKids.values()].flat().concat(apart).map(s => railCell(`mm-${s.session_id}`,
        [baseName(s.cwd), sessionTitle(s), placeTooltip(s)].filter(Boolean).join(" · "), programOf(s), sessionStatus(s), () => this.openSession(s))));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    const add = (item, id, label, state) => {
      const group = groups.find(g => g.id === id);
      if (group) group.members.push(item);
      else groups.push({ id, label, members: [item], state });
    };
    for (const item of rest) {
      const section = item.state ?? "idle";
      if (byPriority) add(item, `status-${section}`, sections[section], section);
      else add(item, `space-${item.agent.space}`, item.agent.space_name, null);
    }
    const homes = byPriority || !loose.some(k => k.pane) ? new Map() : new Map(spaces().flatMap(s => s.tabs.map(tab => [tab.id, s])));
    for (const item of others) {
      const section = item.state ?? "unknown";
      const space = homes.get(item.loose?.pane?.tab);
      if (byPriority) add(item, `status-${section}`, sections[section], section);
      else if (space) add(item, `space-${space.id}`, space.name, null);
      else if (item.loose || placeOf(item.session) === "background") add(item, "background", "Background", null);
      else add(item, "outside", "Outside this app", null);
    }
    if (byPriority) groups.sort((a, b) => (urgency(b.state) || (b.state ? 0 : 9)) - (urgency(a.state) || (a.state ? 0 : 9)));
    return groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = members.map(m => m.agent?.status ?? m.state).reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t[state] ?? t.dim).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .rounded(round(7)).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(mark(t, top, true)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a, session, loose: k }) => {
        if (session) return [this.mmRow(t, session, false, byPriority)];
        if (k) return [this.looseRow(t, k, byPriority)];
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        const quiet = quietOf(a);
        return [this.row(t, a, titles.get(a.address), [...kids, ...quiet], now, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed, byPriority))),
          ...(folded ? [] : quiet.map(({ session: s }) => this.mmRow(t, s, true, byPriority)))];
      }) : [])];
    });
  }
}
