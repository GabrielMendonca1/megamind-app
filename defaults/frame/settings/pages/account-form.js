import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { exec, home, window, run, spaces, props, closeOverlay } from "herdr";
import { join } from "path";

// This is a local, interactive command, never a prompt for a running agent.
// mm starts Agent's browser sign-in in an isolated profile. The mod only
// handles a display name; no password, OAuth callback or token goes through it.
async function executable() {
  let path = join(home(), ".local", "bin", "mm");
  if (window()?.platform === "windows") {
    const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::Write($env:LOCALAPPDATA)"]);
    if (r.code !== 0 || !r.stdout.trim()) throw Error("Could not locate mm.");
    path = join(r.stdout.trim(), "Programs", "Megamind", "mm.exe");
  }
  const help = await exec(path, ["help"]).catch(() => null);
  if (!help?.stdout.includes("mm usage login")) throw Error("Update Megamind CLI in Settings → Updates first.");
  return path;
}

// What Agent and mm accept as a name. Returns why not, or null.
export function nameProblem(name, taken = []) {
  if (!/^[a-zA-Z0-9][\w.@+-]{0,63}$/.test(name) || ["constructor", "prototype"].includes(name)) {
    return "Start with a letter or number. Use up to 64 letters, numbers or . @ + - _.";
  }
  return taken.includes(name) ? "That name is already used." : null;
}

export class AccountForm {
  constructor() {
    this.input = InputState.new({ placeholder: "Name, e.g. work" });
    this.input.on("change", (_e, cx) => { this.error = null; cx.notify(); });
  }

  start(cx, meta, provider, refresh, current) {
    if (this.busy || provider.drift || !current()) return;
    const name = this.input.value().trim();
    this.error = nameProblem(name, provider?.accounts.map(a => a.name));
    if (!this.error) {
      this.busy = true;
      cx.spawn(async (cx) => {
        try {
          const mm = await executable();
          if (!current()) return;
          if (provider.unsaved) {
            const result = await exec(mm, ["usage", "save", meta.id, name]);
            if (result.code !== 0) throw Error("Could not save this login. Refresh accounts and try again.");
            this.input.set_value("");
            if (current()) refresh(cx);
          } else {
            const args = { name: `${meta.name} sign-in`, folder: home(), argv: [mm, "usage", "login", meta.id, name] };
            const local = spaces().find((s) => s.active && !s.machine);
            if (local) run("tab.new", { ...args, space: local.id });
            else run("space.new", { ...args, machine: "" });
            closeOverlay(props().overlay);
          }
        } catch (e) { this.error = e.message; }
        finally { this.busy = false; cx.notify(); }
      });
    }
    cx.notify();
  }

  render(t, meta, provider, refresh, current) {
    const save = provider.unsaved;
    return v_flex().px(14).py(12).gap(8)
      .child(div().text_size(12).text_color(t.muted).child(save
        ? "Give the current Agent login a name before switching accounts."
        : `Name it, then sign in to ${meta.name} in your browser. A terminal tab shows the progress.`))
      .child(h_flex().gap(8).items_center().flex_wrap()
        .child(h_flex().flex_grow(1).flex_basis(170).min_w(0).h(32).px(10).rounded(6).bg(t.canvas).border_1().border_color(t.border).items_center()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.input).flex_1().text_size(12).text_color(t.foreground)))
        .child(h_flex().id("account-add").role("button").gap(6).px(10).h(32).rounded(6).bg(t.solid).justify_center().items_center()
          .text_size(12).font_medium().text_color(t.solid_foreground)
          .when(this.busy, el => el.opacity(0.6))
          .when(!this.busy, el => el.cursor_pointer().hover(s => s.opacity(0.9)).on_click((_e, cx) => this.start(cx, meta, provider, refresh, current)))
          .child(svg(`mods/workspace-chrome/${save ? "check" : "plus"}.svg`).size(13))
          .child(save ? "Save current login" : "Sign in")))
      .when(Boolean(this.error), el => el.child(div().text_size(12).text_color(t.danger).child(this.error)));
  }
}
