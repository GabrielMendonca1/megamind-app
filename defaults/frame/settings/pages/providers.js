import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { checking, shared, setShared, window } from "herdr";
import { endpoint } from "../mm-api.js";
import { AccountForm } from "./account-form.js";

const supported = [
  { id: "anthropic", name: "Claude", title: "Anthropic · Claude", icon: "icons/claude.svg" },
  { id: "openai-codex", name: "Codex", title: "OpenAI · Codex", icon: "mods/mm-usage/codex.svg" },
];
const names = new Map([["openai", "OpenAI"], ["google", "Google"], ["openrouter", "OpenRouter"]]);
const changed = "Account changed. Refresh to see your accounts.";
const mismatch = "Agent’s login differs from the saved profile. Check /accounts in Agent, then refresh.";
const usageError = "Usage unavailable. Refresh to retry.";
const time = ms => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function current(list) {
  return list.session === shared("mm.sessionChanged") && list.catalog === shared("mm.catalog")?.account;
}

function validGroups(groups, check) {
  return Array.isArray(groups) && new Set(groups.map(p => p?.id)).size === groups.length && groups.every(p =>
    typeof p?.id === "string" && p.id && Array.isArray(p.accounts) &&
    new Set(p.accounts.map(a => a?.name)).size === p.accounts.length &&
    p.accounts.every(a => typeof a?.name === "string" && check(a)));
}

// Usage also contains CLI-only fallbacks. Never turn those into Agent identities,
// or attach a quota from a different profile snapshot to a similarly named login.
function reconcile(group, usage) {
  if (usage.drift) return { ...group, warning: mismatch };
  const accounts = group.accounts.map(a => {
    const data = usage.accounts.find(u => a.name ? u.name === a.name : usage.unsaved && u.active && u.name === "Current login");
    return { ...a, data };
  });
  if (accounts.some(a => !a.data || a.data.active !== (a.default || !a.name)) ||
      usage.unsaved !== accounts.some(a => !a.name) ||
      usage.accounts.some(u => !accounts.some(a => a.data === u) && u.name !== "Current login")) {
    return { ...group, warning: "Agent accounts changed while loading. Refresh to check again." };
  }
  return { ...group, accounts, usage };
}

function limit(t, label, window) {
  const used = Math.max(0, Math.min(100, window.used));
  const fill = used >= 90 ? t.blocked : used >= 75 ? t.working : t.accent;
  const reset = window.resets;
  const day = reset && new Date(reset).toLocaleDateString([], { month: "short", day: "numeric" });
  return v_flex().flex_grow(1).flex_basis(155).gap(5)
    .child(h_flex().items_center().justify_between().gap(6).text_size(11)
      .child(div().text_color(t.muted).child(label))
      .child(div().font_medium().text_color(t.foreground).child(`${Math.round(used)}% used`)))
    .child(div().h(4).w_full().rounded(2).bg(t.control).overflow_hidden()
      .when(used > 0, el => el.child(div().h_full().w(`${used}%`).bg(fill).rounded(2))))
    .when(!!reset, el => el.child(div().text_color(t.dim).text_size(10.5).child(`Resets ${day} · ${time(reset)}`)));
}

export const providersPage = {
  // Agent can change the profile outside this window. Poll only mm's local labels;
  // recheck quotas on a change or after five minutes, not on every tick.
  watchProviders(cx) {
    if (checking()) return;
    this.providerPoll = cx.timer.every(15000, cx => {
      const list = this.providerList;
      if (!list || list.busy || list.polling || !window()?.visible) return;
      if (!current(list)) return this.refreshProviders(cx);
      if (list.form || list.message) return;
      if (list.at && Date.now() - list.at >= 300000) return this.refreshProviders(cx);
      if (!list.inventory) return;
      list.polling = true;
      cx.spawn(async cx => {
        try {
          const api = await endpoint();
          if (!api) return;
          const response = await fetch(api.url + "/v1/agent/providers", {
            headers: { Authorization: "Bearer " + api.token, "Megamind-Account": list.account },
          });
          const different = response.status === 409 || (response.ok && JSON.stringify((await response.json()).providers) !== list.inventory);
          if (different && this.providerList === list && !list.busy && !list.form) {
            setShared("mm.usage.changed", Date.now());
            this.refreshProviders(cx);
          }
        } catch { /* Keep the dated snapshot during a temporary outage. */ }
        finally { list.polling = false; }
      });
    });
  },

  leaveProviders() {
    this.providerPoll?.cancel();
    this.providerPoll = this.providerList = null;
  },

  refreshProviders(cx) {
    if (checking()) return;
    const list = this.providerList = { session: shared("mm.sessionChanged"), catalog: shared("mm.catalog")?.account, busy: true };
    const live = () => list === this.providerList && current(list);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const api = await endpoint();
        if (!api) { list.message = "Start Megamind CLI (mm) and refresh."; return; }
        const headers = { Authorization: "Bearer " + api.token };
        const status = await fetch(api.url + "/v1/status", { headers });
        if (!status.ok) throw Error();
        const { signed_in, account, features } = await status.json();
        if (!signed_in || !account?.id) { list.message = "Sign in to Megamind to see Agent accounts."; return; }
        if (!live()) return;
        if (list.catalog && list.catalog !== account.id) { list.message = changed; return; }
        list.account = account.id;
        headers["Megamind-Account"] = account.id;
        const labels = features?.includes("agent_providers_v1");
        if (labels) {
          const response = await fetch(api.url + "/v1/agent/providers", { headers });
          if (response.status === 409) { list.message = changed; return; }
          if (!response.ok) throw Error();
          const { providers } = await response.json();
          if (!validGroups(providers, a => typeof a.default === "boolean")) throw Error();
          if (!live()) return;
          list.inventory = JSON.stringify(providers);
          list.groups = providers;
          cx.notify(); // Labels shouldn't have to wait for quota checks.
        }
        if (!features?.includes("usage_v1")) {
          if (!labels) list.message = "Update Megamind CLI (mm) in Settings → Updates to see Agent accounts.";
          return;
        }
        const response = await fetch(api.url + "/v1/usage", { headers });
        if (response.status === 409) { list.message = changed; return; }
        if (!response.ok) throw Error();
        const { providers } = await response.json();
        if (!validGroups(providers, a => typeof a.active === "boolean" && typeof a.switchable === "boolean" &&
          [a.session, a.weekly].every(w => w == null || Number.isFinite(w.used) && (w.resets == null || Number.isFinite(w.resets)))) ||
          !providers.every(p => typeof p.unsaved === "boolean" && typeof p.drift === "boolean")) throw Error();
        if (!live()) return;
        const groups = list.groups ?? [];
        for (const meta of supported) {
          const usage = providers.find(p => p.id === meta.id);
          const index = groups.findIndex(g => g.id === meta.id);
          if (!usage) continue;
          // Older mm can still manage named logins even without the full inventory.
          const accounts = labels ? [] : usage.accounts.filter(a => a.name !== "Current login" || usage.unsaved)
            .map(a => ({ name: a.name === "Current login" ? "" : a.name, default: a.active && !usage.unsaved }));
          const group = reconcile(groups[index] ?? { id: meta.id, accounts }, usage);
          if (index < 0) groups.push(group);
          else groups[index] = group;
        }
        list.groups = groups;
      } catch {
        if (list.groups) list.warning = usageError;
        else list.message = "Couldn’t read Agent accounts. Check that Megamind CLI (mm) is running.";
      } finally {
        if (list === this.providerList) { list.at = Date.now(); list.busy = false; cx.notify(); }
      }
    });
  },

  switchProvider(list, group, account, cx) {
    if (list !== this.providerList || !current(list) || list.busy || list.form?.busy || !group.usage ||
        group.usage.unsaved || !account.data?.switchable || account.data.active) return;
    list.busy = true;
    list.warning = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const api = await endpoint();
        if (list !== this.providerList || !current(list)) return;
        const response = await fetch(api.url + "/v1/usage/switch", {
          method: "POST", headers: { Authorization: "Bearer " + api.token, "Megamind-Account": list.account, "Content-Type": "application/json" },
          body: JSON.stringify({ provider: group.id, name: account.name }),
        });
        if (response.status === 409) { list.message = changed; return; }
        if (!response.ok) throw Error();
        setShared("mm.usage.changed", Date.now());
        if (list === this.providerList && current(list)) this.refreshProviders(cx);
      } catch { list.warning = "Couldn’t confirm the switch. Check /accounts in Agent and refresh."; }
      finally { list.busy = false; cx.notify(); }
    });
  },

  providerCard(t, list, group) {
    const { id, accounts, usage, warning } = group;
    const meta = supported.find(m => m.id === id);
    const editing = list.editing === id;
    const disabled = list.busy || list.form?.busy;
    const rows = accounts.map((a, i) => {
      const data = a.data;
      const canSwitch = data?.switchable && !data.active && !usage.unsaved;
      const error = data?.error === "expired" ? "Sign-in expired" : data?.error === "signed out" ? "Signed out" : "Usage unavailable";
      return v_flex().px(14).py(12).gap(10)
        .child(h_flex().items_center().gap(8).flex_wrap()
          .child(div().flex_grow(1).min_w(0).truncate().tooltip(a.name || "No name saved in Agent")
            .text_size(13).font_medium().text_color(t.foreground).child(a.name || "Unnamed login"))
          .when(a.default && !warning, el => el.child(this.pill(t, "Profile default", "accent")))
          .when(!a.name, el => el.child(this.pill(t, "Not saved")))
          .when(canSwitch, el => el.child(this.button(t, `st-switch-${id}-${i}`, "Set default", disabled ? null : (_e, cx) => this.switchProvider(list, group, a, cx)))))
        .when(!!data && !data.error && !!(data.session || data.weekly), el => el.child(h_flex().gap(18).flex_wrap()
          .when(!!data.session, row => row.child(limit(t, "Session", data.session)))
          .when(!!data.weekly, row => row.child(limit(t, "Weekly", data.weekly)))))
        .when(!!data && (!!data.error || !(data.session || data.weekly)), el => el.child(div().text_size(11.5).text_color(t.muted).child(error)));
    });
    if (warning) rows.unshift(div().px(14).py(10).child(this.notice(t, warning)));
    if (!rows.length) rows.push(this.row(t, "No Agent accounts linked"));
    if (editing) rows.push(list.form.render(t, meta, usage, cx => {
      setShared("mm.usage.changed", Date.now());
      this.refreshProviders(cx);
    }, () => list === this.providerList && current(list) && !list.busy));
    return v_flex().gap(7)
      .child(h_flex().items_center().gap(8).px(2)
        .when(!!meta, el => el.child(svg(meta.icon).size(15).text_color(t.foreground)))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12.5).text_color(t.foreground).child(meta?.title ?? names.get(id) ?? id))
        .when(!!usage, el => el.child(this.button(t, `st-add-${id}`, editing ? "Cancel" : usage.unsaved ? "Name login" : "+ Add account", disabled ? null : (_e, cx) => {
          list.editing = editing ? null : id;
          list.form = editing ? null : new AccountForm();
          list.form?.input.focus();
          cx.notify();
        }))))
      .child(this.card(t, rows));
  },

  providers(t) {
    const list = this.providerList;
    const message = !list ? "Loading accounts…" : !current(list) ? changed : list.message ?? (!list.groups && list.busy ? "Loading accounts…" : null);
    const groups = message ? [] : list.groups ?? [];
    return v_flex().w_full().gap(18)
      .child(v_flex().gap(5)
        .child(h_flex().items_center().gap(10)
          .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Agent accounts"))
          .when(!message && !!list.at, el => el.child(div().text_size(11).text_color(t.dim).child(`Updated ${time(list.at)}`)))
          .child(this.button(t, "st-providers-refresh", list?.busy ? "Refreshing…" : "Refresh", list?.busy || list?.form?.busy ? null : (_e, cx) => this.refreshProviders(cx))))
        .child(div().text_size(12).line_height("17px").text_color(t.muted).child("Defaults apply to this computer. Sessions can override them in /accounts.")))
      .when(!message && !!list.warning, el => el.child(this.notice(t, list.warning)))
      .when(!groups.length, el => el.child(this.card(t, [this.row(t, message ?? (list.busy ? "Checking usage…" : "No accounts linked yet."))])))
      .children(groups.map(group => this.providerCard(t, list, group)));
  },
};
