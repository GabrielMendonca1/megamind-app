import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { checking, shared, setShared, window } from "herdr";
import { endpoint } from "../mm-api.js";
import { AccountForm, nameProblem } from "./account-form.js";

const supported = [
  { id: "anthropic", name: "Claude", title: "Anthropic · Claude", icon: "icons/claude.svg", cli: "Claude Code" },
  { id: "openai-codex", name: "Codex", title: "OpenAI · Codex", icon: "mods/mm-usage/codex.svg", cli: "The Codex CLI" },
];
const names = new Map([["openai", "OpenAI"], ["google", "Google"], ["openrouter", "OpenRouter"]]);
const changed = "Account changed. Refresh to see your accounts.";
const mismatch = "Agent’s login differs from the saved profile. Check /accounts in Agent, then refresh.";
// mm's refusals (POST /v1/agent/accounts), in words. Anything else: not confirmed.
const refusals = new Map([
  ["name_taken", "That name is already used."],
  ["not_found", "That account is no longer there. Refresh to see the current list."],
  ["in_use", "Use another account before removing this one."],
  ["login_not_saved", mismatch],
  ["not_confirmed", "Agent didn’t confirm the change. Update Agent in Settings → Updates, then try again."],
]);
const usageError = "Usage unavailable. Refresh to retry.";
// The host's toLocale… ignores its options, so times are put together here.
const two = n => String(n).padStart(2, "0");
const time = ms => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export function resetsAt(ms, now = Date.now()) {
  const minutes = Math.max(1, Math.round((ms - now) / 60000));
  if (minutes < 60) return `Resets in ${minutes} min`;
  if (minutes < 24 * 60) return `Resets in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `Resets ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(ms).getDay()]} ${time(ms)}`;
}

// The two with quotas and browser sign-in first, the rest as mm lists them.
function arrange(groups) {
  const order = ({ id }) => { const i = supported.findIndex(m => m.id === id); return i < 0 ? supported.length : i; };
  return [...groups].sort((a, b) => order(a) - order(b));
}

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
  return v_flex().flex_grow(1).flex_basis(155).gap(5)
    .child(h_flex().items_center().justify_between().gap(6).text_size(11)
      .child(div().text_color(t.muted).child(label))
      .child(div().font_medium().text_color(t.foreground).child(`${Math.round(used)}% used`)))
    .child(div().h(4).w_full().rounded(2).bg(t.control).overflow_hidden()
      .when(used > 0, el => el.child(div().h_full().w(`${used}%`).bg(fill).rounded(2))))
    .when(!!reset, el => el.child(div().text_color(t.dim).text_size(10.5).child(resetsAt(reset))));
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
      if (list.form || list.edit || list.message) return;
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
          if (different && this.providerList === list && !list.busy && !list.form && !list.edit) {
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
        list.manage = labels && features.includes("agent_accounts_v1");
        if (labels) {
          const response = await fetch(api.url + "/v1/agent/providers", { headers });
          if (response.status === 409) { list.message = changed; return; }
          if (!response.ok) throw Error();
          const { providers } = await response.json();
          if (!validGroups(providers, a => typeof a.default === "boolean")) throw Error();
          if (!live()) return;
          list.inventory = JSON.stringify(providers);
          list.groups = arrange(providers);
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
        list.groups = arrange(groups);
      } catch {
        if (list.groups) list.warning = usageError;
        else list.message = "Couldn’t read Agent accounts. Check that Megamind CLI (mm) is running.";
      } finally {
        if (list === this.providerList) { list.at = Date.now(); list.busy = false; cx.notify(); }
      }
    });
  },

  // One change of a saved login. mm asks Agent, which owns the files, and confirms the result.
  // Steps run in order and stop at the first refusal; on success the list is read again.
  changeAccount(list, steps, cx) {
    if (list !== this.providerList || !current(list) || list.busy || list.form?.busy) return;
    const edit = list.edit;
    list.busy = true;
    list.warning = null;
    if (edit) { edit.busy = true; edit.error = null; }
    cx.notify();
    cx.spawn(async (cx) => {
      let changedAny = false;
      try {
        const api = await endpoint();
        for (const step of steps) {
          if (list !== this.providerList || !current(list)) return;
          const legacy = !list.manage; // mm before agent_accounts_v1 only switches Claude and Codex
          const response = await fetch(api.url + (legacy ? "/v1/usage/switch" : "/v1/agent/accounts"), {
            method: "POST", headers: { Authorization: "Bearer " + api.token, "Megamind-Account": list.account, "Content-Type": "application/json" },
            body: JSON.stringify(legacy ? { provider: step.provider, name: step.name } : step),
          });
          if (!response.ok) {
            const code = (await response.json().catch(() => null))?.error;
            if (code === "account_changed" || (legacy && response.status === 409)) { list.message = changed; return; }
            throw Error(refusals.get(code) ?? "Couldn’t confirm the change. Check /accounts in Agent and refresh.");
          }
          changedAny = true;
        }
        list.edit = null;
      } catch (e) {
        const text = e instanceof TypeError ? "Couldn’t reach Megamind CLI (mm)." : e.message;
        if (edit && list.edit === edit) edit.error = text;
        else list.warning = text;
      } finally {
        list.busy = false;
        if (edit) edit.busy = false;
        if (changedAny) setShared("mm.usage.changed", Date.now());
        if (changedAny && !list.edit && !list.warning && list === this.providerList && current(list)) this.refreshProviders(cx);
        cx.notify();
      }
    });
  },

  editAccount(list, group, account, kind, cx) {
    if (list !== this.providerList || list.busy || list.form?.busy) return;
    const edit = list.edit = { id: group.id, name: account.name, kind };
    list.form = list.editing = null;
    if (kind === "rename") {
      edit.input = InputState.new({ placeholder: "Name, e.g. work" });
      edit.input.set_value(account.name);
      edit.input.on("change", (_e, cx) => { edit.error = null; cx.notify(); });
      edit.input.on("submit", (_e, cx) => { if (list.edit === edit && !edit.busy) this.saveName(list, group, cx); });
      edit.input.focus();
    }
    cx.notify();
  },

  saveName(list, group, cx) {
    const { name, input } = list.edit, to = input.value().trim();
    if (to === name) { list.edit = null; cx.notify(); return; }
    list.edit.error = nameProblem(to, group.accounts.map(a => a.name));
    if (list.edit.error) { cx.notify(); return; }
    this.changeAccount(list, [name ? { action: "rename", provider: group.id, name, to } : { action: "save", provider: group.id, name: to }], cx);
  },

  // The strip under a row being renamed or removed.
  accountEdit(t, list, group, account, title) {
    const edit = list.edit;
    const cancel = edit.busy ? null : (_e, cx) => { list.edit = null; cx.notify(); };
    const error = edit.error && this.notice(t, edit.error);
    if (edit.kind === "rename") return v_flex().gap(8)
      .child(h_flex().gap(8).items_center().flex_wrap()
        .child(h_flex().flex_grow(1).flex_basis(170).min_w(0).h(30).px(10).rounded(6).bg(t.canvas).border_1().border_color(t.border).items_center()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(edit.input).flex_1().text_size(12.5).text_color(t.foreground)))
        .child(this.button(t, "st-account-cancel", "Cancel", cancel))
        .child(this.button(t, "st-account-save", edit.busy ? "Saving…" : "Save", edit.busy ? null : (_e, cx) => this.saveName(list, group, cx), "primary")))
      .when(!!error, el => el.child(error));
    const others = group.accounts.filter(a => a.name && a.name !== account.name);
    // The current login of the profile, also when mm can't match it to the slot right now.
    const inUse = account.default || !account.name;
    const next = account.default && others.length ? others.find(a => !a.data?.error) ?? others[0] : null;
    const cli = supported.find(m => m.id === group.id)?.cli;
    const about = next ? `Agent switches to ${next.name}, then forgets this login.`
      : inUse ? `Agent signs out of ${title} on this computer.${cli ? ` ${cli} stays signed in.` : ""}`
      : "Agent forgets this login on this computer.";
    const step = { action: "remove", provider: group.id, name: account.name };
    return v_flex().gap(8)
      .child(h_flex().gap(12).items_center().flex_wrap()
        .child(div().flex_grow(1).flex_basis(185).min_w(0).text_size(12).line_height("17px").text_color(t.muted).child(about))
        .child(h_flex().flex_none().gap(8)
          .child(this.button(t, "st-account-cancel", "Cancel", cancel))
          .child(this.button(t, "st-account-remove", edit.busy ? "Removing…" : next ? "Switch and remove" : "Remove", edit.busy ? null
            : (_e, cx) => this.changeAccount(list, next ? [{ action: "use", provider: group.id, name: next.name }, step] : [step], cx), "confirm"))))
      .when(!!error, el => el.child(error));
  },

  accountIcon(t, id, icon, label, onClick) {
    return div().id(id).size(26).flex_none().rounded(6).flex().items_center().justify_center().tooltip(label).accessibility_label(label)
      .when(!!onClick, el => el.role("button").cursor_pointer().hover(s => s.bg(t.controlHover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(onClick))
      .when(!onClick, el => el.opacity(0.5))
      .child(svg(`frame/settings/${icon}.svg`).size(14).text_color(t.muted));
  },

  providerCard(t, list, group) {
    const { id, accounts, usage, warning } = group;
    const meta = supported.find(m => m.id === id);
    const editing = list.editing === id;
    const disabled = list.busy || list.form?.busy;
    const title = meta?.name ?? names.get(id) ?? id;
    const rows = accounts.map((a, i) => {
      const data = a.data;
      const unsaved = accounts.some(x => !x.name);
      const canUse = !!a.name && !a.default && !unsaved && !warning && (list.manage || (data?.switchable && !data.active));
      const error = data?.error === "expired" ? "Sign-in renews on the next use" : data?.error === "signed out" ? "Signed out" : "Usage unavailable";
      const edit = list.edit?.id === id && list.edit.name === a.name ? list.edit : null;
      const label = a.name || "Current login";
      const begin = kind => disabled ? null : (_e, cx) => this.editAccount(list, group, a, kind, cx);
      return v_flex().px(14).py(10).gap(9)
        .child(h_flex().min_h(26).items_center().gap(8)
          .child(h_flex().flex_1().min_w(0).gap(8).items_center()
            .child(div().min_w(0).truncate().tooltip(a.name || "This login has no name yet")
              .text_size(13).font_medium().text_color(t.foreground).child(label))
            .when((a.default || !a.name) && !warning, el => el.child(this.pill(t, "In use", "accent"))))
          .when(canUse && !edit, el => el.child(this.button(t, `st-switch-${id}-${i}`, "Use", disabled ? null : (_e, cx) => this.changeAccount(list, [{ action: "use", provider: id, name: a.name }], cx))))
          .when(!!list.manage && !edit, el => el
            .child(this.accountIcon(t, `st-rename-${id}-${i}`, "pencil", a.name ? `Rename ${label}` : "Name this login", begin("rename")))
            .child(this.accountIcon(t, `st-remove-${id}-${i}`, "trash", `Remove ${label}`, begin("remove")))))
        .when(!!edit, el => el.child(this.accountEdit(t, list, group, a, title)))
        .when(!!data && !data.error && !!(data.session || data.weekly), el => el.child(h_flex().gap(18).flex_wrap()
          .when(!!data.session, row => row.child(limit(t, "Session", data.session)))
          .when(!!data.weekly, row => row.child(limit(t, "Weekly", data.weekly)))))
        .when(!!data && (!!data.error || !(data.session || data.weekly)), el => el.child(div().text_size(11.5).text_color(t.muted).child(error)));
    });
    if (warning) rows.unshift(div().px(14).py(10).child(this.notice(t, warning)));
    if (!rows.length) rows.push(div().px(14).py(12).text_size(12.5).text_color(t.muted).child("No account yet"));
    if (editing) rows.push(list.form.render(t, meta, usage, cx => {
      setShared("mm.usage.changed", Date.now());
      this.refreshProviders(cx);
    }, () => list === this.providerList && current(list) && !list.busy));
    return v_flex().gap(7)
      .child(h_flex().items_center().gap(8).px(2)
        .when(!!meta, el => el.child(svg(meta.icon).size(15).text_color(t.foreground)))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12.5).text_color(t.foreground).child(meta?.title ?? names.get(id) ?? id))
        .when(!!usage && !(usage.unsaved && list.manage), el => el.child(this.button(t, `st-add-${id}`, editing ? "Cancel" : usage.unsaved ? "Name login" : "Add account", disabled ? null : (_e, cx) => {
          list.edit = null;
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
        .child(div().text_size(12).line_height("17px").text_color(t.muted).child("Agent’s logins on this computer. Sessions use the one marked In use.")))
      .when(!message && !!list.warning, el => el.child(this.notice(t, list.warning)))
      .when(!groups.length, el => el.child(this.card(t, [this.row(t, message ?? (list.busy ? "Checking usage…" : "No accounts linked yet."))])))
      .children(groups.map(group => this.providerCard(t, list, group)))
      .when(!!groups.length && !list.manage && !list.busy, el => el.child(this.caption(t, "To rename or remove accounts here, update Megamind CLI (mm) in Settings → Updates.")));
  },
};
