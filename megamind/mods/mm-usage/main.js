import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, home, theme, checking, window, layout, run, props, shared, setShared, openOverlay, closeOverlay } from "herdr";
import { join } from "path";
import { endpoint } from "./api.js";

// The local mm is the only credential boundary. Never persist or share the returned account list.
const EVERY = 5 * 60 * 1000;
const PROVIDERS = [
  { id: "anthropic", name: "Claude", icon: "icons/claude.svg", color: "#D97757" },
  { id: "openai-codex", name: "Codex", icon: "mods/mm-usage/codex.svg" },
];

export async function request(method, path, body, account) {
  const ep = await endpoint();
  if (!ep) throw Error("Start Megamind CLI (mm) to see usage.");
  const headers = { Authorization: "Bearer " + ep.token, "Content-Type": "application/json" };
  if (account) headers["Megamind-Account"] = account;
  const r = await fetch(ep.url + path, { method, headers, body: body && JSON.stringify(body) });
  if (!r.ok) throw Error(r.status === 409 ? "Account changed. Refresh usage." : "Usage unavailable. Check mm and try again.");
  return r.status === 204 ? null : r.json();
}

const pct = (w) => Math.round(Math.max(0, Math.min(100, w.used)));
const label = (a) => a.error ?? ([a.session && `${pct(a.session)}% 5h`, a.weekly && `${pct(a.weekly)}% wk`].filter(Boolean).join(" · ") || "Usage unavailable");
const tightest = (a) => [a.session, a.weekly].filter(Boolean).sort((x, y) => y.used - x.used)[0];
// The host's toLocale… ignores its options, so times are put together here.
const when = (ms) => {
  const d = new Date(ms), two = (n) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] + " " + time;
};
const resets = (a) => [a.session?.resets && `5h resets ${when(a.session.resets)}`, a.weekly?.resets && `week resets ${when(a.weekly.resets)}`].filter(Boolean).join(" · ");

function bar(a, t, width) {
  const b = tightest(a);
  const fill = b && pct(b) >= 90 ? t.blocked : b && pct(b) >= 75 ? t.working : t.muted;
  return div().w(width).h(4).flex_none().rounded(2).bg(t.hover).overflow_hidden()
    .when(Boolean(b && b.used > 0), (el) => el.child(div().h_full().w(Math.max(2, width * pct(b) / 100)).rounded(2).bg(fill)));
}

// Opt-in (MM_RESOURCE_GOVERNOR=1, macOS): local job counts from `mm top --json`. Only the visible
// bottom bar polls; both the window and a layout ancestor can hide it.
function showsBar(node) {
  if (!node || node.hidden) return false;
  if (node.content?.mod === "mm-usage") return true;
  return node.children?.some((child) => (node.type !== "stack" || child.id === node.active) && showsBar(child));
}
const barVisible = () => window()?.visible && showsBar(layout());

async function localCommand() {
  const flag = await exec("/usr/bin/printenv", ["MM_RESOURCE_GOVERNOR"], { timeout: 1500 });
  if (flag.code !== 0 || flag.stdout.replace(/\n$/, "") !== "1") return null;
  const path = await exec("/usr/bin/which", ["mm"], { timeout: 1500 });
  return path.code === 0 ? "mm" : join(home(), ".local", "bin", "mm");
}

// null means unsupported/unavailable; an empty line is a healthy idle snapshot.
async function localStatus(mm) {
  const r = await exec(mm, ["top", "--json"], { timeout: 2000 });
  if (r.code !== 0) return null;
  const { jobs, pressure } = JSON.parse(r.stdout);
  if (!Array.isArray(jobs) || !["normal", "warning", "critical", "unknown"].includes(pressure)) return null;
  let active = 0, waiting = 0;
  for (const job of jobs) {
    if (job?.state === "active") active++;
    else if (job?.state === "queued") waiting++;
    else return null;
  }
  const parts = [];
  if (active) parts.push(`${active} active`);
  if (waiting) parts.push(`${waiting} waiting`);
  if (pressure === "warning" || pressure === "critical") parts.push(`pressure ${pressure}`);
  return parts.length ? `Local: ${parts.join(" · ")}` : "";
}

export default class MegamindUsage extends View {
  init(_props, cx) {
    this.menu = PROVIDERS.some(p => p.id === props()?.menu) ? props().menu : null; // a provider: the account popup
    this.providers = [];
    this.localLine = "";
    if (checking()) return;
    this.canPollLocal = !this.menu && window()?.platform === "macos";
    if (shared("mm.usage")) setShared("mm.usage", null); // Remove the legacy, persisted list.
    cx.timer.after(0, (cx) => this.refresh(cx));
    cx.timer.every(5000, (cx) => {
      if (window()?.visible === false) return;
      if (!this.current() || this.at < Date.now() - EVERY) this.refresh(cx);
    });
  }

  refresh(cx) {
    if (this.busy) return;
    this.busy = true;
    const account = shared("mm.catalog")?.account;
    this.session = shared("mm.sessionChanged");
    this.account = account;
    this.changed = shared("mm.usage.changed");
    this.providers = [];
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const status = await request("GET", "/v1/status");
        if (!status.signed_in || !this.account || this.account !== status.account?.id) throw Error("Sign in to Megamind to see usage.");
        if (!status.features?.includes("usage_v1")) throw Error("Update Megamind CLI (mm) to see usage.");
        const { providers } = await request("GET", "/v1/usage", null, this.account);
        if (this.current()) this.providers = providers.filter(p => PROVIDERS.some(meta => meta.id === p.id) && Array.isArray(p.accounts));
      } catch (e) { this.error = e.message; }
      this.at = Date.now(); this.busy = false; cx.notify();
    });
  }

  current() {
    return this.account === shared("mm.catalog")?.account && this.session === shared("mm.sessionChanged") &&
      this.changed === shared("mm.usage.changed");
  }

  pollLocal(cx) {
    this.canPollLocal = false;
    cx.spawn(async (cx) => {
      this.mm ??= await localCommand().catch(() => null);
      if (!this.mm) return;
      while (barVisible()) {
        const line = await localStatus(this.mm).catch(() => null);
        if (!barVisible()) break;
        const text = line ?? "";
        if (text !== this.localLine) {
          this.localLine = text;
          cx.notify();
        }
        // An older or missing CLI shouldn't cost a process every few seconds.
        await cx.sleep(line === null ? 5 * 60_000 : line ? 5000 : 15000);
      }
      this.localLine = "";
      this.canPollLocal = true; // Restart on the next visible render.
    });
  }

  local(t) {
    return div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(this.localLine);
  }

  render(cx) {
    if (this.canPollLocal && barVisible()) this.pollLocal(cx);
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    const all = this.current() ? this.providers : [];
    if (this.error) return h_flex().size_full().items_center().justify_end().px(8).gap(8)
      .when(!!this.localLine, (el) => el.child(this.local(t)))
      .child(div().id("usage-retry").text_size(11).text_color(t.muted).cursor_pointer().tooltip(this.error)
        .on_click((_e, cx) => this.refresh(cx)).child("Usage unavailable · Retry"));
    return this.renderBar(t, all.filter((p) => p.accounts.length), all);
  }

  renderBar(t, providers) {
    const row = h_flex().size_full().px(8).gap(8).items_center().justify_end()
      .when(!!this.localLine, (el) => el.child(this.local(t)));
    if (!providers.length) return this.localLine ? row : div().size_full();
    const item = (p) => {
      const meta = PROVIDERS.find((x) => x.id === p.id);
      const a = p.drift ? { name: "Check /accounts in Agent", error: "Login changed" }
        : p.accounts.find(x => x.active) ?? { name: "No profile default", error: "Set default" };
      const summary = [label(a), resets(a)].filter(Boolean).join(" · ");
      return h_flex().id("usage-" + p.id).gap(6).items_center().px(6).py(3).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(`${meta.name}: ${a.name} · ${summary}`)
        .on_click(() => openOverlay({ mod: "mm-usage", kind: "popup", width: 320,
          props: { menu: p.id } }))
        .child(svg(meta.icon).size(12).flex_none().text_color(meta.color ?? t.foreground))
        .child(bar(a, t, 44))
        .child(div().text_size(11).text_color(t.muted).child(label(a)));
    };
    return row.children(providers.map(item))
      .child(div().id("usage-refresh").p(3).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Refresh usage")
        .on_click((_e, cx) => this.refresh(cx))
        .child(this.busy
          ? svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.muted).spin(900)
          : svg("mods/mm-usage/refresh.svg").size(11).text_color(t.muted)));
  }

  // The popup of the bar: the provider's accounts, one click to change, and the way to manage them.
  renderMenu(t) {
    const meta = PROVIDERS.find(p => p.id === this.menu);
    const p = this.current() ? this.providers.find(p => p.id === this.menu) : null;
    const free = p && !p.unsaved && !p.drift && !this.switching;
    const row = (a) => h_flex().id("acct-" + a.name).gap(8).items_center().px(8).py(6).rounded(6)
      .when(free && a.switchable && !a.active, (el) => el.role("button").cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.switchTo(a.name, cx)))
      .child(div().size(12).flex_none().child(this.switching === a.name
        ? svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.muted).spin(900)
        : a.active ? svg("mods/workspace-chrome/check.svg").size(12).text_color(t.foreground) : div()))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(a.name))
          .child(div().flex_none().text_size(11).text_color(t.muted).child(a.error === "expired" ? "renews on use" : label(a))))
        .when(Boolean(resets(a)), (el) => el.child(div().text_size(10.5).text_color(t.dim ?? t.muted).child(resets(a)))));
    const note = this.error ?? (!p ? "Checking accounts…" : p.drift ? "Agent’s login changed. Check it in Providers."
      : p.unsaved ? "Name this login in Providers to add or switch accounts." : p.accounts.length ? null : "No account yet.");
    return v_flex().id("usage-menu").w_full().rounded(8).p(8).gap(4).bg(t.popover)
      .child(h_flex().items_center().gap(7).px(8).pt(4).pb(2).text_size(12.5).font_semibold().text_color(t.foreground)
        .child(svg(meta.icon).size(13).text_color(meta.color ?? t.foreground)).child(`${meta.name} accounts`))
      .children((p?.accounts ?? []).map(row))
      .when(Boolean(note), (el) => el.child(div().px(8).py(3).text_size(11.5).line_height("16px").text_color(this.error ? t.blocked : t.muted).child(note)))
      .child(div().h(1).mx(8).my(2).bg(t.border))
      .child(this.manage(t, "Add, rename or remove…"));
  }

  switchTo(name, cx) {
    if (this.switching || this.busy || !this.current()) return;
    this.switching = name;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await request("POST", "/v1/usage/switch", { provider: this.menu, name }, this.account);
        setShared("mm.usage.changed", Date.now());
        closeOverlay(props().overlay);
      } catch { this.error = "Couldn’t confirm the switch. Try again, or check Providers."; }
      this.switching = null;
      cx.notify();
    });
  }

  manage(t, text) {
    return div().id("usage-manage").role("button").px(8).py(6).rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => {
        closeOverlay(props().overlay);
        run("app.settings", { section: "providers" });
      }).child(text);
  }
}
