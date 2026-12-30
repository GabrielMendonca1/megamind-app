import { View, div } from "gpui-kit";
import { checking, exec, focused, hc, nextCommand, notify, panes, pickFiles, run, settings, spaces, terminals, window } from "herdr";
import { doors, launch } from "./launch.js";

// A layout listener, including when the Megamind panel is folded away.
export default class Terminal extends View {
  init(_props, cx) {
    this.pending = new Set();
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        try { await this.open(command, cx); }
        catch { notify({ title: "Could not open the mm terminal — check herdr-core and try again.", level: "error" }); }
      }
    });
  }

  async open(command, cx) {
    const key = command === "network" ? "work" : command;
    if (!Object.hasOwn(doors, key)) return;
    const space = spaces().find(s => s.active);
    if (!space || space.machine) return notify({ title: "Open a space on this computer to use mm." });
    const live = terminals().find(t => !t.address.includes("/") && t.labels?.["herdr.space"] === space.id && t.labels["mm.terminal"] === key);
    const pane = live && panes().find(p => p.terminal === live.address);
    if (pane) return run("pane.focus", { pane: pane.pane });
    const id = `${space.id}:${key}`;
    if (this.pending.has(id)) return;
    const from = focused()?.pane;
    const win = window()?.platform === "windows" && !settings().wsl;
    let address = live?.address;
    if (!address) {
      const client = key === "gmail" && (await pickFiles({ prompt: "Choose the Gmail client JSON file" }))?.[0];
      if (key === "gmail" && !client) return;
      // hc doesn't inherit custom mm profiles. Forward only this path, never the Agent session.
      const env = win
        ? await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($env:MEGAMIND_HOME)"])
        : await exec("printenv", ["MEGAMIND_HOME"]);
      if (env.code && (win || env.code !== 1)) throw Error("profile");
      if (!spaces().some(s => s.active && s.id === space.id)) return;
      const root = win ? env.stdout : env.stdout.replace(/\n$/, "");
      const r = await hc(launch(space, key, { win, dark: settings().dark, root, client }));
      address = r.code === 0 && JSON.parse(r.stdout).address;
      if (!address) throw Error("terminal");
    }
    // Adoption is asynchronous. Check only while launching: zero-width
    // listeners need not get another render when core announces the pane.
    this.pending.add(id);
    const attach = (cx, delay) => {
      const pane = panes().find(p => p.terminal === address);
      if (!pane && delay <= 3200) return cx.timer.after(delay, cx => attach(cx, delay * 2));
      this.pending.delete(id);
      if (!pane) return notify({ title: "The mm terminal did not open — try again.", level: "error" });
      // After a restart core would bring it back as an empty shell with our label.
      hc(["keep", address, "--off"]).catch(() => {});
      run("tab.rename", { id: pane.tab, name: doors[key][0] });
      run("pane.rename", { pane: pane.pane, name: "mm " + doors[key].slice(1).join(" ") });
      if (focused()?.pane === from && spaces().some(s => s.active && s.id === space.id)) {
        run("pane.focus", { pane: pane.pane });
      }
    };
    attach(cx, 25);
  }

  render() { return div(); }
}
