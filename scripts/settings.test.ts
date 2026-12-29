import { test, expect, mock, afterEach } from "bun:test";

// What a click in the Settings window writes to settings.json, without a window or a core.
// settings.json as the mod sees it through readTextFile / writeTextFile.
const disk: {
  raw: string | null;
  writes: number;
  fail?: string;
  readFail?: string;
  race?: string;
  beforeWrite?: () => Promise<void>;
  toasts: any[];
} = { raw: null, writes: 0, toasts: [] };

function resetDisk(raw: string | null, { fail, readFail, race }: Pick<typeof disk, "fail" | "readFail" | "race"> = {}) {
  Object.assign(disk, { raw, writes: 0, fail, readFail, race, beforeWrite: undefined, toasts: [] });
  shown.name = "example";
}

function delayNextWrite() {
  let signalStarted!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  disk.beforeWrite = () => {
    disk.beforeWrite = undefined;
    signalStarted();
    return released;
  };
  return { started, release };
}
const shown = {
  name: "example",
  options: {
    zebra: { kind: "switch", label: "Zebra", default: false },
    apple: { kind: "switch", label: "Apple", default: true },
    mode: { kind: "choice", label: "Sidebar button", default: "rail", choices: [
      { value: "rail", label: "Rail" }, { value: "hide", label: "Hide" },
    ] },
  },
};
const element: any = new Proxy({}, {
  get: () => () => element,
});
type Rendered = {
  items: (Rendered | string)[];
  id?: string;
  click?: (event: unknown, cx: unknown) => void;
};

function recordElement() {
  const node: Rendered = { items: [] };
  const proxy: any = new Proxy(node, {
    get(target, method) {
      if (method in target || method === "id" || method === "click") {
        if (method === "id" && !target.id) return (id: string) => { target.id = id; return proxy; };
        return Reflect.get(target, method);
      }
      if (method === "child") return (item: Rendered | string) => { node.items.push(item); return proxy; };
      if (method === "children") return (items: Rendered[]) => { node.items.push(...items); return proxy; };
      if (method === "when") return (yes: boolean, build: (el: Rendered) => void) => { if (yes) build(proxy); return proxy; };
      if (method === "on_click") return (action: Rendered["click"]) => { node.click = action; return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}

function* renderedItems(node: Rendered | string): Iterable<Rendered | string> {
  yield node;
  if (typeof node !== "string") for (const child of node.items) yield* renderedItems(child);
}

function control(tree: Rendered | string, id: string) {
  return Array.from(renderedItems(tree)).find((item): item is Rendered => typeof item !== "string" && item.id === id);
}

function activeLayout(tree: Rendered, name: string) {
  const tile = `st-l-${name}`;
  const section = tree.items.find((item) => control(item, tile));
  expect(section).toBeDefined();
  return section!;
}

let updateHost: any;
afterEach(() => { if (updateHost) { updateHost = undefined; record = false; } });
let record = false;
let platform = "linux";
let herdEnabled = true;
const overlayChanges: unknown[][] = [];
let wslList: { code: number; stdout: string; stderr: string } | Error;
const commands: string[] = [];
let otherLayouts: Record<string, { title?: string }> = {};
const makeElement = () => record ? recordElement() : element;
let unavailable: Record<string, unknown> = {};
let herdHc: ((args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>) | undefined;
mock.module("gpui-kit", () => ({ View: class {}, div: makeElement, svg: makeElement, image: makeElement, PathBuilder: {} }));
mock.module("gpui-base", () => ({
  h_flex: makeElement, v_flex: makeElement, TextView: {}, Popup: { new: makeElement },
  Scrollbar: { new: makeElement, vertical: makeElement },
  ScrollHandle: { new: () => ({ release() {} }) }, InputState: { new: makeElement }, Input: { new: makeElement },
}));
let chosenLayout: any;
let deskMode: string | undefined;
let terminalStyle: string | undefined;
let look: Record<string, unknown> = {};
let library: any[] = [];
let layoutReads = 0, themeReads = 0;
let pickedTheme: { path: string; contents: string; destination?: string } | undefined;
afterEach(() => { pickedTheme = undefined; });
mock.module("herdr", () => ({
  spaces: () => [],
  pickFiles: async () => pickedTheme ? [pickedTheme.path] : null,
  theme: () => ({ background: "#17191d", foreground: "#eeeeef", border: "#ffffff18", blocked: "#f0705f" }), themes: () => { themeReads++; return library; }, fonts: () => [], settings: () => ({ zoom: 1, theme_dark: "graphite", theme_light: "paper", ...look }),
  telemetry: () => ({}), playSound: () => {}, props: () => ({ overlay: "settings" }),
  closeOverlay: (id: string) => overlayChanges.push(["close", id]),
  openOverlay: (spec: unknown) => overlayChanges.push(["open", spec]),
  nextCommand: () => new Promise(() => {}),
  window: () => updateHost?.window() ?? ({ platform }), checking: () => false,
  updates: () => updateHost?.updates() ?? ({ app: {}, core: { version: "0.1.22" } }),
  hc: async (args: string[]) => herdHc ? herdHc(args) : ({ code: 0, stdout: '{"machines":[]}', stderr: "" }),
  exec: async (...args: any[]) => {
    if (updateHost) return updateHost.exec(...args);
    if (wslList instanceof Error) throw wslList;
    return wslList;
  },
  layout: () => otherLayouts[shown.name] ?? shown,
  layouts: () => { layoutReads++; return ["example", ...Object.keys(otherLayouts)]; },
  run: (cmd: string, args: { name: string }) => {
    if (updateHost) return updateHost.run(cmd);
    commands.push(cmd);
    if (cmd === "layout.set") chosenLayout = structuredClone((args as any).layout);
    if (cmd === "layout.switch") shown.name = args.name;
  },
  layoutOptions: () => ({ ...(deskMode && { desk_background: deskMode }), ...(terminalStyle && { terminal_style: terminalStyle }) }),
  unavailableLayoutOptions: () => unavailable,
  shared: (key: string) => key === "herd.enabled" ? herdEnabled : updateHost?.shared?.(key) ?? shown.name,
  home: () => updateHost?.home() ?? "/home", appHome: () => "/home", setShared: () => {},
  notify: (n: any) => { disk.toasts.push(n); },
  readTextFile: async (path: string) => {
    if (pickedTheme && path === pickedTheme.path) return pickedTheme.contents;
    if (updateHost) return updateHost.readTextFile();
    if (disk.readFail) throw new Error(disk.readFail);
    return disk.raw;
  },
  writeTextFile: async (_path: string, text: string, expected: string | null) => {
    if (pickedTheme) pickedTheme.destination = _path;
    disk.writes++;
    if (disk.beforeWrite) await disk.beforeWrite();
    if (disk.fail) throw new Error(disk.fail);
    if (disk.race !== undefined) {
      disk.raw = disk.race;
      disk.race = undefined;
    }
    if (expected !== disk.raw) throw new Error("changed since read");
    disk.raw = text;
  },
}));
const { default: Settings } = await import("../defaults/frame/settings/main.js");
const { palette } = await import("../defaults/frame/settings/ui.js");
const { surfaces } = await import("../defaults/mods/machine-add/main.js");

function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const offset = 1 + i * 2;
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

for (const name of ["dune"]) {
  test(`MM ${name}: the mark and text stay legible`, async () => {
    const { colors: c, foreground } = await Bun.file(new URL(`../defaults/themes/mm-${name}.json`, import.meta.url)).json();
    for (const surface of [c.hover, c.selected]) expect(contrastRatio(c.megamind, surface)).toBeGreaterThanOrEqual(4.5);
    for (const text of [foreground, c.muted, c.accent]) expect(contrastRatio(text, c.canvas)).toBeGreaterThanOrEqual(4.5);
  });
}

// Check translucent surfaces after compositing, including over a personal photo.
function over(color: string, base: string) {
  if (color.length === 7) return color;
  const alpha = parseInt(color.slice(7), 16) / 255;
  return "#" + [1, 3, 5].map(i => {
    const channel = (hex: string) => parseInt(hex.slice(i, i + 2), 16);
    return Math.round(channel(color) * alpha + channel(base) * (1 - alpha)).toString(16).padStart(2, "0");
  }).join("");
}

for (const name of ["megamind-light", "mm-dune", "megamind-dark", "mm-carbon"]) {
  test(`${name}: readable terminal, sidebar, selection and action colors`, async () => {
    const { colors: c, ansi, background, foreground, selection, cursor } =
      await Bun.file(new URL(`../defaults/themes/${name}.json`, import.meta.url)).json();
    if (name === "megamind-dark") expect(background).toBe("#0a0a0a");
    if (name === "megamind-light") expect(background).toBe("#f7f7f5");
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(foreground, selection)).toBeGreaterThanOrEqual(4.5);
    // ANSI 0 is black, also used as a background on dark terminals.
    // Bright black is for secondary text: Megamind Dark keeps its Ghostty original's #737373 (4.2).
    for (const ink of [cursor, ...ansi.slice(1)]) expect(contrastRatio(ink, background)).toBeGreaterThanOrEqual(ink === ansi[8] ? 4 : 4.5);
    const chrome = over(c.chrome, name === "megamind-dark" ? "#ffffff" : "#000000");
    for (const surface of [chrome, c.canvas, over(c.hover, chrome), over(c.selected, chrome), c.raised, c.popover]) {
      for (const ink of [c.foreground, c.muted, c.dim, c.megamind, c.accent, c.done, c.working, c.blocked]) {
        expect(contrastRatio(ink, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrastRatio(c.solid, c.solid_foreground)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.accent, c.accent_foreground)).toBeGreaterThanOrEqual(4.5);
  });
}

test("theme shortlist keeps the active and newly imported choices; library expands per appearance", () => {
  record = true;
  library = ["graphite", "mm-carbon", "megamind-dark", "ink", "mine", "paper", "mm-dune", "other-light"]
    .map((name, i) => ({ name, light: i >= 5, colors: {} }));
  try {
    const view = new Settings();
    view.person = {};
    view.initLook();
    view.importedTheme = "mine";
    const render = () => view.look({}, { spawn() {}, notify() {} });
    layoutReads = themeReads = 0;
    let page = render();
    expect([layoutReads, themeReads]).toEqual([1, 1]);
    for (const name of ["graphite", "mm-carbon", "megamind-dark", "mine"]) expect(control(page, `st-t-${name}`)).toBeDefined();
    expect(control(page, "st-t-ink")).toBeUndefined();
    control(page, "st-themes-dark")!.click!({}, { notify() {} });
    page = render();
    expect(control(page, "st-t-ink")).toBeDefined();
    expect(control(page, "st-t-paper")).toBeDefined();
    expect(control(page, "st-t-other-light")).toBeUndefined();
    control(page, "st-themes-dark")!.click!({}, { notify() {} });
    page = render();
    expect(control(page, "st-t-ink")).toBeUndefined();
  } finally { library = []; record = false; }
});

test("Import JSON creates a theme without changing the layout or replacing an existing file", async () => {
  resetDisk(null);
  const contents = await Bun.file(new URL("../defaults/themes/mm-carbon.json", import.meta.url)).text();
  pickedTheme = { path: "/downloads/Night Sky.json", contents };
  const view = new Settings();
  const before = commands.length;
  await settled(cx => view.importTheme(cx));
  expect(pickedTheme.destination).toBe("/home/themes/night-sky.json");
  expect(disk.raw).toBe(contents);
  expect(view.importNote).toContain("Imported night-sky");
  disk.raw = "another theme";
  await settled(cx => view.importTheme(cx));
  expect(disk.raw).toBe("another theme");
  expect(commands.length).toBe(before);
});

const win98 = (await Bun.file(new URL("../defaults/themes/win98.json", import.meta.url)).json()).colors;
test.each([
  ["Graphite", { background: "#17191d", popover: "#25272b", foreground: "#eeeeef", muted: "#98999b", border: "#ffffff18", blocked: "#f0705f" }],
  ["Paper", { background: "#ffffff", popover: "#ffffff", foreground: "#1b1b1e", muted: "#69696b", border: "#00000017", blocked: "#c93c2c" }],
  ["Win98", win98],
])("%s keeps Settings and Add a machine readable", (name, theme) => {
  const settingsColors = palette(theme);
  const addColors = surfaces(theme);
  for (const colors of [settingsColors, addColors]) {
    for (const surface of [colors.canvas, colors.card]) {
      for (const text of [colors.foreground, colors.muted, colors.dim, colors.danger]) {
        expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
  expect(settingsColors).toMatchObject(addColors);
  if (name === "Win98") {
    expect(settingsColors.card).toBe(theme.popover);
    expect(settingsColors.canvas).not.toBe(settingsColors.card);
  }
});

function settled(invoke: (cx: unknown) => void) {
  return new Promise<void>((done) => {
    invoke({ spawn: (task: (cx: unknown) => Promise<void>) => task({ notify: done }) });
  });
}

async function change(raw: string | null, edit: (q: Record<string, any>) => void, fail?: string, readFail?: string) {
  resetDisk(raw, { fail, readFail });
  const view = new Settings();
  await settled((cx) => view.change(edit, cx));
  return { view, toasts: disk.toasts };
}

test("unavailable positions keep their row, explain why, and cannot be clicked", () => {
  record = true;
  unavailable = {
    zebra: { blocked: { off: ["usage"] }, active: "on" },
    mode: { blocked: { hide: ["panel"] }, active: "rail" },
  };
  try {
    const view = new Settings();
    const tree = view.layoutOptionRows({});
    const strings = [...renderedItems(tree)].filter((item) => typeof item === "string");
    expect(strings).toContain("Zebra");
    expect(strings).toContain("Requires mod: usage.");
    expect(strings).toContain("Requires mod: panel.");
    expect(control(tree, "st-opt-zebra-0")).toBeDefined();
    expect(control(tree, "st-opt-zebra-0")?.click).toBeUndefined();
    expect(control(tree, "st-opt-zebra-1")?.click).toBeFunction();
    expect(control(tree, "st-opt-mode-0")?.click).toBeFunction();
    expect(control(tree, "st-opt-mode-1")?.click).toBeUndefined();
  } finally {
    record = false;
    unavailable = {};
  }
});

test("a change writes settings.json, keeping what else it holds", async () => {
  const { view, toasts } = await change('{"font_size": 15}', (q) => { q.wsl = "Ubuntu"; });
  expect(JSON.parse(disk.raw!)).toEqual({ font_size: 15, wsl: "Ubuntu" });
  expect(view.person).toEqual({ font_size: 15, wsl: "Ubuntu" });
  expect(toasts).toEqual([]);
});

type Choice = (value: string, cx: unknown) => void;

function captureChoice(view: InstanceType<typeof Settings>, render: () => void) {
  let choose!: Choice;
  view.layoutOptionPicker = (_t: unknown, _id: string, _options: unknown, _selected: unknown, action: Choice) => {
    choose = action;
    return element;
  };
  render();
  return (value: string) => settled((cx) => choose(value, cx));
}

async function clickFirstOption(raw: string, race?: string, clicks = 1) {
  resetDisk(raw, { race });
  const view = new Settings();
  const labels: string[] = [];
  const actions: ((event: unknown, cx: unknown) => void)[] = [];
  view.row = (_t: unknown, label: string) => { labels.push(label); return element; };
  view.toggle = (_t: unknown, _id: string, _on: boolean, action: (event: unknown, cx: unknown) => void) => {
    actions.push(action);
    return element;
  };
  captureChoice(view, () => view.layoutOptionRows({}));
  expect(labels).toEqual(["Zebra", "Apple", "Sidebar button"]);
  await Promise.all(Array.from({ length: clicks }, () => settled((cx) => actions[0](null, cx))));
  return view;
}

function layoutChoice(view: InstanceType<typeof Settings>) {
  view.row = () => element;
  view.toggle = () => element;
  return captureChoice(view, () => view.layoutOptionRows({}));
}

test("Megamind's terminal text shows as it is, and the first font edit keeps the rest of it", async () => {
  const file = await Bun.file(new URL("../defaults/layouts/megamind.json", import.meta.url)).json();
  const preset = file.options.terminal_style.set.megamind.root;
  resetDisk(JSON.stringify({ font: "Mine", font_size: 11, layouts: { main: { pane_gaps: "8" }, megamind: { tile_spacing: "7" } } }));
  record = true;
  shown.name = "megamind";
  otherLayouts = { megamind: file };
  terminalStyle = "megamind";
  // The host hands numbers back as 32-bit floats.
  look = { font_family: preset.font, font_size: preset.font_size, font_weight: preset.font_weight, terminal_line_height: Math.fround(preset.terminal_line_height), terminal_cell_width: 1, terminal_scroll_speed: 1 };
  try {
    const view = new Settings();
    view.initLook();
    await view.load();
    const bumps: Record<string, any> = {}, values: Record<string, string> = {};
    view.stepper = (_t: unknown, id: string, value: string, _down: unknown, up: unknown) => { bumps[id] = up; values[id] = value; return element; };
    view.look({}, { spawn() {}, notify() {} });
    expect([values["st-font_size"], values["st-font_weight"], values["st-terminal_line_height"]]).toEqual(["16", "400", "130%"]);
    await settled((cx) => bumps["st-font_size"]({}, cx));
    expect(JSON.parse(disk.raw!)).toEqual({ font: "Server Mono", font_size: 17, font_weight: 400, terminal_line_height: 1.3,
      layouts: { main: { pane_gaps: "8" }, megamind: { tile_spacing: "7", terminal_style: "own" } } });
    // Scroll speed is not part of the style: changing it leaves the style on.
    resetDisk("{}"); shown.name = "megamind";
    await settled((cx) => bumps["st-terminal_scroll_speed"]({}, cx));
    expect(JSON.parse(disk.raw!)).toEqual({ terminal_scroll_speed: 1.1 });
  } finally { record = false; shown.name = "example"; otherLayouts = {}; terminalStyle = undefined; look = {}; }
});

test("Megamind changes only the desk background, retaining themes, colors and other layout choices", async () => {
  const layout = await Bun.file(new URL("../defaults/layouts/megamind.json", import.meta.url)).json();
  const before = { theme: "paper", colors: { accent: "#334455" }, layouts: { main: { pane_gaps: "8" }, megamind: { tile_spacing: "7" } } };
  resetDisk(JSON.stringify(before));
  shown.name = "megamind";
  otherLayouts = { megamind: { ...layout, options: { desk_background: layout.options.desk_background } } };
  try {
    const view = new Settings();
    view.row = () => element;
    const choose = captureChoice(view, () => view.layoutOptionRows({ accent: before.colors.accent }));
    await choose("custom");
    expect(JSON.parse(disk.raw!).colors.mm_desk).toBe(before.colors.accent);
    const apply = (value: string) => {
      view.deskColor = { value: () => value };
      return settled(cx => view.applyDeskColor(cx));
    };
    await apply("red");
    expect(disk.writes).toBe(1);
    expect(view.settingsErrors["desk-color"]).toContain("#RRGGBB");
    await apply(" #4072a1 ");
    await choose("dusk");
    await choose("custom");
    expect(JSON.parse(disk.raw!)).toEqual({ ...before, colors: { ...before.colors, mm_desk: "#4072a1" },
      layouts: { ...before.layouts, megamind: { tile_spacing: "7", desk_background: "custom" } } });
  } finally {
    shown.name = "example";
    otherLayouts = {};
  }
});

test("Megamind wallpapers use the live desk click, not a theme or a layout rewrite", async () => {
  const file = await Bun.file(new URL("../defaults/layouts/megamind.json", import.meta.url)).json();
  const original = structuredClone(file);
  resetDisk(null);
  record = true;
  shown.name = "megamind";
  deskMode = "dusk";
  otherLayouts = { megamind: file };
  const view = new Settings();
  const pick = () => settled(cx => view.pickDeskImage(cx));
  try {
    const rows = () => view.layoutOptionRows({});
    const tree = rows();
    expect(control(tree, "st-wallpaper-file")).toBeDefined();
    const choices = Array.from(renderedItems(tree)).filter((item): item is Rendered =>
      typeof item !== "string" && typeof item.id === "string" && item.id.startsWith("st-wallpaper-") && item.id !== "st-wallpaper-file");
    expect(choices.length).toBe(11);
    for (const tile of choices) {
      tile.click!(null, { notify() {} });
      const path = chosenLayout.children[1].background.image;
      expect(chosenLayout.children[1].background.fit).toBe("cover");
      expect(await Bun.file(new URL(`../defaults/${path}`, import.meta.url)).exists()).toBe(true);
      const id = tile.id!.slice("st-wallpaper-".length);
      expect(path.endsWith(`/${id}.webp`)).toBe(true);
      expect(await Bun.file(new URL(`../defaults/mods/mm-desk/wallpapers/${id}-sm.webp`, import.meta.url)).exists()).toBe(true);
    }
    chosenLayout = undefined;
    await pick(); // cancelled
    pickedTheme = { path: "/tmp/theme.json", contents: "" };
    await pick();
    expect(view.wallpaperError).toContain("PNG");
    expect(chosenLayout).toBeUndefined();
    pickedTheme.path = "/photos/Meu pano de fundo.JPEG";
    const pending = pick();
    file.children[1].children[0].size.px = 355;
    await pending;
    original.children[1].children[0].size.px = 355;
    original.children[1].background = { image: pickedTheme.path, fit: "cover" };
    expect(chosenLayout).toEqual(original);
    expect(view.wallpaperError).toBeNull();
    expect(disk.writes).toBe(0);
    chosenLayout = undefined;
    const stale = pick();
    shown.name = "example";
    await stale;
    shown.name = "megamind";
    deskMode = "minimal";
    await pick();
    expect(chosenLayout).toBeUndefined();
    expect(control(rows(), "st-wallpaper-file")).toBeUndefined();
  } finally {
    chosenLayout = undefined;
    deskMode = undefined;
    shown.name = "example";
    otherLayouts = {};
    record = false;
    commands.length = 0;
  }
});

test("the Layout card follows a pick and brings its options with it", () => {
  resetDisk(null);
  otherLayouts = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [
    `other-${i}`, { title: `Other ${i}` },
  ]));
  record = true;
  try {
    const view = new Settings();
    view.previews = {};
    view.layoutTitles = Object.fromEntries(Object.entries(otherLayouts).map(([name, { title }]) => [name, title]));
    const cx = { spawn() {}, notify() {} };
    const first = view.layoutPicker({}, cx);
    const firstActive = activeLayout(first, "example");
    expect(Array.from(renderedItems(firstActive))).toContain("Zebra");
    expect(control(firstActive, "st-opt-zebra")).toBeDefined();
    expect(control(firstActive, "st-l-other-0")).toBeUndefined();
    expect(Array.from(renderedItems(first))).toContain("11");
    const next = control(first, "st-l-other-0");
    expect(next).toBeDefined();
    next!.click!(null, cx);

    const second = view.layoutPicker({}, cx);
    const active = activeLayout(second, "other-0");
    expect(Array.from(renderedItems(active))).toContain("Other 0");
    expect(Array.from(renderedItems(active))).toContain("This layout has no options.");
    expect(control(second, "st-opt-zebra")).toBeUndefined();
    expect(control(active, "st-l-example")).toBeUndefined();
    expect(Array.from(renderedItems(second))).toContain("11");

    otherLayouts = { "other-0": otherLayouts["other-0"], "other-1": otherLayouts["other-1"] };
    const third = Array.from(renderedItems(view.layoutPicker({}, cx)));
    expect(third).toContain("2");
  } finally {
    record = false;
    otherLayouts = {};
  }
});

test("an option click can save when settings.json is empty", async () => {
  resetDisk("");
  await layoutChoice(new Settings())("hide");
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { mode: "hide" } } });
  expect(disk.toasts).toEqual([]);
});

test("overlapping clicks keep the layout each control was rendered for", async () => {
  resetDisk('{"layouts":{"example":{"mode":"rail"},"other":{"mode":"hide"}},"keep":1}');
  const view = new Settings();
  const example = layoutChoice(view);
  const write = delayNextWrite();
  const pending = example("hide");
  await write.started;
  shown.name = "other";
  const other = layoutChoice(view);
  const second = other("rail");
  write.release();
  await Promise.all([pending, second]);
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { mode: "hide" }, other: { mode: "rail" } }, keep: 1 });
  expect(disk.toasts).toEqual([]);
});

test("an option click retries a conflict and preserves unrelated choices", async () => {
  const raw = '{"layouts":{"example":{"retired":"keep"},"other":{"mode":"full"}},"outside":1}';
  const raced = '{"layouts":{"example":{"retired":"keep"},"other":{"mode":"full"}},"outside":2}';
  await clickFirstOption(raw, raced);
  expect(disk.writes).toBe(2);
  expect(JSON.parse(disk.raw!)).toEqual({
    layouts: { example: { retired: "keep", zebra: true }, other: { mode: "full" } },
    outside: 2,
  });
  expect(disk.toasts).toEqual([]);
});

test("two switch clicks before reload flip the latest saved value twice", async () => {
  await clickFirstOption('{"layouts":{"example":{"zebra":"retired","keep":1}}}', undefined, 2);
  expect(JSON.parse(disk.raw!)).toEqual({ layouts: { example: { zebra: false, keep: 1 } } });
  expect(disk.writes).toBeGreaterThanOrEqual(2);
  expect(disk.toasts).toEqual([]);
});

test("an option click leaves malformed settings maps alone", async () => {
  for (const raw of ['{"layouts":[]}', '{"layouts":{"example":[]}}']) {
    const view = await clickFirstOption(raw);
    expect(disk.raw).toBe(raw);
    expect(disk.writes).toBe(0);
    expect(view.settingsErrors["layout:example:zebra"]).toContain("must be an object");
  }
});

test("a broken settings.json is never written over, and says so", async () => {
  for (const raw of ['{"font_size": 15, "theme": "x",}', "null", "[]", "42", "{broken"]) {
    const { toasts } = await change(raw, (q) => { q.wsl = "Ubuntu"; });
    expect(disk.writes).toBe(0);
    expect(toasts).toEqual([{ title: "settings.json has errors: fix it first", level: "error" }]);
  }
});

test("a write that keeps failing is reported, not dropped", async () => {
  const { view, toasts } = await change("{}", (q) => { q.wsl = "Ubuntu"; }, "disk full");
  expect(disk.writes).toBe(3);
  expect(toasts).toEqual([{ title: "Not saved to settings.json", body: "disk full", level: "error" }]);
  expect(view.person?.wsl).toBeUndefined();
});

test("a settings.json that can't be read, or an edit that throws, says why", async () => {
  const unread = await change("{}", (q) => { q.wsl = "Ubuntu"; }, undefined, "permission denied");
  expect(disk.writes).toBe(0);
  expect(unread.toasts).toEqual([{ title: "Cannot read settings.json", body: "permission denied", level: "error" }]);

  const thrown = await change("{}", () => { throw new Error("no such section"); });
  expect(disk.writes).toBe(0);
  expect(thrown.toasts).toEqual([{ title: "Cannot read settings.json", body: "no such section", level: "error" }]);
});

test("Settings surfaces distro list failures and recovers without losing the selected distro", async () => {
  const view = new Settings();
  view.person = { wsl: "Ubuntu" };
  view.wslDistros = [];
  platform = "windows";
  try {
    wslList = new Error("wsl.exe unavailable");
    await view.loadWsl();
    expect(view.wslListError).toContain("Couldn't list WSL distros: Error: wsl.exe unavailable");
    expect(view.person.wsl).toBe("Ubuntu");
    wslList = { code: 1, stdout: "", stderr: "WSL is starting" };
    await view.loadWsl();
    expect(view.wslListError).toContain("WSL is starting");
    wslList = { code: 0, stdout: "Ubuntu\r\n日本語\r\nubuntu\r\ndocker-desktop\r\n", stderr: "" };
    await view.loadWsl();
    expect(view.wslListError).toBeNull();
    expect(view.wslDistros).toEqual(["Ubuntu", "日本語"]);
  } finally {
    platform = "linux";
  }
});

test("Settings WSL Restart runs app.restart without requesting an update", () => {
  const view = new Settings();
  view.person = { wsl: "Ubuntu" };
  view.wslDistros = ["Ubuntu"];
  view.machineList = [];
  commands.length = 0;
  record = true;
  platform = "windows";
  try {
    const restart = control(view.machines({}), "st-wsl-restart");
    expect(restart?.click).toBeFunction();
    restart!.click!(null, {});
    expect(commands).toEqual(["app.restart"]);
  } finally {
    record = false;
    platform = "linux";
  }
});

test("Settings saves the chosen distro at once and keeps what else settings.json holds", async () => {
  resetDisk('{"font":"Geist","core":"/home/Name With Space/hc"}');
  const view = new Settings();
  view.handle = { focus() {} };
  await view.load();
  await settled((cx) => view.selectWsl("Ubuntu", cx));
  const expected = { font: "Geist", core: "/home/Name With Space/hc", wsl: "Ubuntu" };
  expect(view.person).toEqual(expected);
  expect(JSON.parse(disk.raw!)).toEqual(expected);
});

test("Settings saves Windows as no distro", async () => {
  resetDisk('{"font":"Geist","wsl":"Ubuntu"}');
  const view = new Settings();
  view.handle = { focus() {} };
  await view.load();
  await settled((cx) => view.selectWsl(null, cx));
  expect(view.person).toEqual({ font: "Geist" });
  expect(JSON.parse(disk.raw!)).toEqual({ font: "Geist" });
});

test("Your herd keeps the paused cloud link and gates setup and invites by core state", () => {
  const view = new Settings();
  const t = { dim: "#aaa", working: "#aa0", border: "#333", background: "#111" };
  record = true;
  try {
    view.herd = { joined: true, admin: true, relay_state: "cut", sync_state: "connected" };
    let tree = view.herdStatus(t);
    expect(Array.from(renderedItems(tree))).toContain("Relay access paused");
    expect(control(tree, "st-herd-cloud")?.click).toBeDefined();
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();

    view.herd = { joined: true, admin: false, mode: "hosted", sync_state: "connected" };
    tree = view.herdStatus(t);
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();
    expect(Array.from(renderedItems(tree))).toContain("Limited access · only herd admins can invite devices and manage access.");

    view.herd.admin = true;
    expect(control(view.machineHeaderAction(t), "st-herd-invite")?.click).toBeDefined();
    view.herd = { joined: false };
    expect(control(view.machineHeaderAction(t), "st-herd-setup")?.click).toBeDefined();
  } finally { record = false; }
});

test("limited and last-admin devices cannot change the admin toggle", () => {
  const view = new Settings();
  const desktop = { key: "desktop", name: "Desktop", inbound: "everyone", outbound: "everyone", admin: true };
  const phone = { key: "phone", name: "Phone", inbound: "nobody", outbound: "desktop", expires_at: 4_000_000_000, admin: false };
  const t = { muted: "#ccc", blocked: "#f00", border: "#333", background: "#111" };
  view.herd = { admin: true, members: [desktop, phone] };
  record = true;
  try {
    const limited = view.deviceDetail(t, phone);
    expect(control(limited, "st-device-admin")?.click).toBeUndefined();
    expect(control(limited, "st-device-scope-desktop")?.click).toBeDefined();
    expect(control(limited, "st-device-extend")?.click).toBeDefined();
    expect(control(view.deviceDetail(t, desktop), "st-device-admin")?.click).toBeUndefined();

    phone.outbound = "everyone";
    phone.expires_at = 0;
    const calls: string[][] = [];
    view.herdAction = (args: string[]) => calls.push(args);
    control(view.deviceDetail(t, phone), "st-device-admin")?.click?.(null, null);
    expect(calls).toEqual([["machine", "access", "phone", "--admin", "on"]]);

    view.herd.admin = false;
    const readOnly = view.deviceDetail(t, phone);
    expect(control(readOnly, "st-device-admin")?.click).toBeUndefined();
    expect(control(readOnly, "st-herd-danger")).toBeUndefined();
  } finally { record = false; }
});

test("Your herd keeps SSH add available when it cannot offer setup or invites", () => {
  const view = new Settings();
  view.person = {};
  view.machineList = [];
  const tabs: string[] = [];
  view.openMachineAdd = (tab: string) => tabs.push(tab);
  const t = { working: "#aa0", border: "#333", background: "#111" };
  record = true;
  try {
    for (const status of [
      undefined,
      { error: { kind: "usage" } },
      { joined: true, admin: false, sync_state: "connected" },
      { joined: true, admin: true, sync_state: "offline" },
      { joined: true, admin: true, sync_state: "connected", relay_state: "cut" },
      { joined: true, admin: true, sync_state: "removed" },
      { joined: true, admin: true, sync_state: "connected", equivocated: true },
    ]) {
      view.herd = status;
      const tree = view.machines(t);
      expect(control(tree, "st-herd-setup")).toBeUndefined();
      expect(control(tree, "st-m-add-ssh")).toBeUndefined();
      const headerBtn = view.machineHeaderAction(t);
      expect(headerBtn).toBeDefined();
      headerBtn!.click!(null, {});
    }
    expect(tabs).toEqual(Array(7).fill("ssh"));

    for (const status of [{ joined: false }, { joined: true, admin: true, sync_state: "connected" }]) {
      view.herd = status;
      expect(control(view.machines(t), "st-m-add-ssh")).toBeUndefined();
    }
  } finally { record = false; }
});

test("legacy SSH remove stays compatible and switching requires a confirmed herd member", async () => {
  const view = new Settings();
  const t = { muted: "#ccc", accent: "#abc", border: "#333", background: "#111" };
  const machine = { name: "lab", target: "user@lab", state: "connected", shadows_network: "lab-peer" };
  const member = { name: "lab-peer", key: "peer" };
  view.machineBusy = {};
  view.machineResults = {};
  view.handle = { focus() {} };
  view.loadMachines = async () => {};
  let task: Promise<void> | undefined;
  const cx = { notify() {}, spawn(run: (cx: any) => Promise<void>) { task = run(cx); } };
  const calls: string[][] = [];
  herdHc = async (args) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; };
  record = true;
  try {
    view.herd = { joined: false };
    expect(control(view.machineRow(t, machine), "st-switch-lab")).toBeUndefined();
    view.machineAction("lab", "rm", cx);
    await task;
    expect(calls).toEqual([["machine", "rm", "lab"]]);

    view.herd = { admin: true, joined: true, members: [member] };
    const shadowed = view.machineRow(t, machine);
    expect(control(shadowed, "st-m-rm-lab")).toBeUndefined();
    control(shadowed, "st-switch-lab")?.click?.(null, cx);
    await task;
    expect(calls.at(-1)).toEqual(["--json", "machine", "rm", "--ssh", "lab"]);
  } finally { record = false; herdHc = undefined; }
});

test("Escape dismisses the picker, confirm strip, and device page before closing Settings", () => {
  const view = new Settings();
  const cx = { notify() {} };
  view.handle = { focus() {} };
  view.stack = [{ key: "desktop", name: "Desktop" }];
  view.picking = "wsl";
  view.herdConfirm = "danger:machine:rm:desktop";
  overlayChanges.length = 0;

  view.dismiss(cx);
  expect(view.picking).toBeNull();
  expect(view.herdConfirm).toBeTruthy();
  expect(view.stack).toHaveLength(1);
  view.dismiss(cx);
  expect(view.herdConfirm).toBeNull();
  expect(view.stack).toHaveLength(1);
  view.dismiss(cx);
  expect(view.stack).toHaveLength(0);
  expect(overlayChanges).toEqual([]);
  view.dismiss(cx);
  expect(overlayChanges).toEqual([["close", "settings"]]);
});

test("leaving the herd requires a separate confirmation control", () => {
  const view = new Settings();
  const cx = { notify() {} };
  const actions: string[][] = [];
  const args = ["network", "leave"];
  view.herdAction = (args: string[]) => actions.push(args);
  const render = () => view.herdDanger({ blocked: "#f00" }, "Leave this herd", "Requires a new invite.", args);
  record = true;
  try {
    const first = render();
    expect(control(first, "st-herd-confirm-confirm")).toBeUndefined();
    const trigger = control(first, "st-herd-danger")!.click!;
    trigger(null, cx);
    trigger(null, cx);
    const armed = render();
    expect(control(armed, "st-herd-danger")).toBeUndefined();
    expect(actions).toEqual([]);
    const confirm = control(armed, "st-herd-confirm-confirm")!.click!;
    control(armed, "st-herd-confirm-cancel")!.click!(null, cx);
    confirm(null, cx);
    expect(actions).toEqual([]);
    trigger(null, cx);
    control(render(), "st-herd-confirm-confirm")!.click!(null, cx);
    expect(actions).toEqual([args]);
  } finally { record = false; }
});

test("broken settings.json shows a warning with the current section", async () => {
  const view = new Settings();
  const previous = globalThis.window;
  Object.assign(globalThis, { window: { viewport_size: () => ({ width: 1280, height: 820 }) } });
  view.stack = [];
  view.section = "alerts";
  view.handle = { focus() {} };
  const cx = { notify() {} };
  record = true;
  try {
    resetDisk("{broken");
    await view.load();
    expect([...renderedItems(view.render(cx))]).toContain("settings.json has errors. Check settings.error before making changes.");
    resetDisk('{"sounds":{"enabled":false}}');
    await view.load();
    expect([...renderedItems(view.render(cx))]).not.toContain("settings.json has errors. Check settings.error before making changes.");
  } finally {
    record = false;
    Object.assign(globalThis, { window: previous });
  }
});

test("Add a machine closes Settings before opening the settings hand-off", () => {
  const view = new Settings();
  const previous = globalThis.window;
  Object.assign(globalThis, { window: { viewport_size: () => ({ width: 1280, height: 820 }) } });
  overlayChanges.length = 0;
  try {
    view.openMachineAdd("invite", { name: "lab" });
    expect(overlayChanges).toEqual([
      ["close", "settings"],
      ["open", expect.objectContaining({
        mod: "machine-add", kind: "dialog",
        props: { from: "settings", tab: "invite", herdSsh: { name: "lab" } },
      })],
    ]);
  } finally { Object.assign(globalThis, { window: previous }); }
});

// Exercise the actual Settings handlers, but never install on the test machine.

const mmFeed = "https://github.com/GabrielMendonca1/megamind/releases/latest/download/latest";

function updateView(release = true, latest = "0.1.21-megamind.2") {
  const state = {
    app: { updates: release, version: "0.1.21-megamind.1" }, core: {}, checks: release,
    mode: "auto", off_because: "", checking: false,
  };
  const runs: string[] = [];
  const calls: string[][] = [];
  const repo = "GabrielMendonca1/agent";
  const target = "macos-aarch64";
  const url = `https://megamind.ogtecnologia.com.br/app-releases/app/${latest}/herdr-app-${target}.tar.gz`;
  const disk = {
    agent: { release: { repo, tag: "v1.0.9" } } as any, mm: "0.3.2", mmLatest: "0.3.3", mmSays: "", mmNext: "", fail: false,
  };
  const host = {
    updates: () => state, window: () => ({ platform: "macos" }),
    checking: () => false, home: () => "/users/test", run: (cmd: string) => runs.push(cmd),
    readTextFile: async () => JSON.stringify(disk.agent),
    exec: async (file: string, argv: string[]) => {
      calls.push([file, ...argv]);
      const ok = (stdout: string) => ({ code: 0, stdout });
      if (file.endsWith("/mm") && argv[0] === "update") {
        if (argv[1] === "--check") return ok(disk.mmSays);
        if (!disk.fail) disk.mm = disk.mmNext;
        return ok("");
      }
      if (file.endsWith("/mm")) return ok(disk.mm);
      if (file === "/usr/bin/curl") {
        const feed = argv.at(-1)!;
        if (feed === mmFeed) return ok(disk.mmLatest);
        if (feed.endsWith("app/latest.json")) return ok(JSON.stringify({ version: latest, targets: { [target]: { url } } }));
        return ok(JSON.stringify({ schema: 1, repo, tag: "v1.0.10", assets: { "darwin-arm64": { assetId: "mac" } } }));
      }
      if (file === "/usr/bin/open" && argv[0] === url) return ok("");
      if (file === "/bin/sh" && !disk.fail) disk.mm = argv.at(-1)!;
      if (file === "/usr/bin/env") disk.agent = { release: { repo, tag: "v1.0.10" } };
      return ok("");
    },
    div: recordElement, h_flex: recordElement, v_flex: recordElement, svg: recordElement,
  } as Record<string, any>;
  updateHost = host;
  record = true;
  const view = new Settings();
  view.person = {};
  view.components = {};
  let task: Promise<void> | undefined;
  const cx = { timer: { after() {} }, notify() {}, spawn: (fn: any) => { task = fn(cx); } };
  const ui = () => view.updates({});
  const click = (id: string) => { control(ui(), id)!.click!(null, cx); return task; };
  const scan = () => { view.checkComponents(cx); return task; };
  return { view, disk, state, scan, click, ui, runs, calls };
}

test("Check now checks all components without updating, and one click only installs its own verified version", async () => {
  const { view, click, ui, runs, calls } = updateView();
  await click("st-check-updates");
  expect(runs).toEqual(["app.check_updates"]);
  expect(calls.filter(c => c[0].endsWith("curl"))).toHaveLength(2);
  expect(view.components.agent.latest).toBe("v1.0.10");
  expect(view.components.mm.latest).toBe("0.3.3");
  const pending = click("st-mm-update");
  expect(control(ui(), "st-agent-update")).toBeUndefined();
  await pending;
  expect(view.components.mm.version).toBe("0.3.3");
  expect(view.components.agent.version).toBe("v1.0.9");
  await click("st-agent-update");
  expect(calls.find(c => c[0] === "/usr/bin/env")).toEqual(["/usr/bin/env", "AGENT_VERSION=v1.0.10", "/users/test/.local/bin/agent", "update"]);
  expect(view.components.agent.version).toBe("v1.0.10");
});

test("Desktop offers the first independent version to a legacy Megamind build, never a downgrade", async () => {
  const { state, view, scan } = updateView(false, "0.2.0");
  state.app.version = "0.1.21-megamind.4";
  await scan();
  expect(view.components.desktop.latest).toBe("0.2.0");
  state.app.version = "0.2.1";
  await scan();
  expect(view.components.desktop.latest).toBeUndefined();
});

test("source builds offer a browser download, not a native swap; switching local Agent is explicit", async () => {
  const { disk, click, scan, ui, runs, calls } = updateView(false);
  disk.agent = { officialVersion: "1.9.0", wrapper: "pi-wrapper" };
  await scan();
  const text = [...renderedItems(ui())];
  for (const label of ["Megamind Desktop", "Megamind CLI (mm)", "Agent", "Local · Pi 1.9.0", "Switch to release"]) expect(text).toContain(label);
  await click("st-desktop-update");
  expect(calls.at(-1)?.[0]).toBe("/usr/bin/open");
  expect(runs).toEqual([]);
});

test("manual-only mode avoids automatic network checks; disabled updates never run tools", async () => {
  const { state, scan, ui, calls, click } = updateView();
  state.mode = "off";
  await scan();
  expect(calls).toEqual([["/users/test/.local/bin/mm", "version"]]);
  await click("st-check-updates");
  const count = calls.length;
  state.off_because = "HERDR_APP_NO_UPDATE";
  await scan();
  expect(calls.length).toBe(count);
  expect(control(ui(), "st-check-updates")).toBeUndefined();
  expect(control(ui(), "st-mm-update")).toBeUndefined();
});

test("an mm that updates itself is asked for its own release; an older one is reinstalled", async () => {
  const { disk, view, click, scan, ui, calls } = updateView();
  Object.assign(disk, { mm: "0.6.0", mmLatest: "0.5.0", mmSays: "mm 0.6.0: 0.6.1 is available. Run mm update to install it.\n", mmNext: "0.6.1" });
  await scan();
  expect(view.components.mm.latest).toBe("0.6.1");
  expect(calls.some(c => c.at(-1) === mmFeed)).toBeFalse();
  await click("st-mm-update");
  expect(view.components.mm.version).toBe("0.6.1");
  expect(view.components.mm.status).toBe("Updated.");
  for (const [says, status] of [["mm 0.6.1 is up to date.\n", "Up to date."], ["what?", "Could not check for updates. Try again."]]) {
    disk.mmSays = says;
    await scan();
    expect(view.components.mm.status).toBe(status);
    expect(control(ui(), "st-mm-update")).toBeUndefined();
  }
  // 0.4.x has no `mm update`.
  Object.assign(disk, { mm: "0.4.6", mmLatest: "0.5.0" });
  calls.length = 0;
  await scan();
  await click("st-mm-update");
  expect(calls.some(c => c[0].endsWith("/mm") && c[1] === "update")).toBeFalse();
  expect(view.components.mm.version).toBe("0.5.0");
  const install = calls.find(c => c[0] === "/bin/sh")!;
  expect(install[2]).toContain("https://github.com/GabrielMendonca1/megamind/releases/download/v0.6.0/install.sh");
  expect(install.at(-1)).toBe("0.5.0");
});

test("both ways to install mm use the same installer and hashes", async () => {
  const parts = async (file: string) => (await Bun.file(new URL(file, import.meta.url)).text()).match(/const mm(Releases|Installer) = [^;]+;|[0-9a-f]{64}|(curl|Invoke-WebRequest) .*install\.(sh|ps1).*/g);
  const settings = await parts("../defaults/frame/settings/component-updates.js");
  expect(settings).toHaveLength(6);
  expect(settings).toEqual(await parts("../megamind/mods/mm-projects/mm-bootstrap.js"));
});

test("invalid feeds, custom agents and unchanged binaries cannot report successful updates", async () => {
  const { disk, view, click, scan, ui } = updateView();
  disk.mmLatest = "0.4.0; unsafe";
  disk.agent.release.baseUrl = "https://example.org";
  await scan();
  expect(control(ui(), "st-mm-update")).toBeUndefined();
  expect(control(ui(), "st-agent-update")).toBeUndefined();
  disk.mmLatest = "0.4.0";
  disk.fail = true;
  await scan();
  await click("st-mm-update");
  expect(view.components.mm.version).toBe("0.3.2");
  expect(view.components.mm.status).toContain("not confirmed");
});

test("Providers on older mm only lists Agent labels and never switches or persists accounts", async () => {
  const realFetch = globalThis.fetch;
  const calls: any[] = [];
  let session = 1;
  let features = ["agent_providers_v1"];
  let signedIn = true;
  let invalid = false;
  let leave = false;
  const view = new Settings();
  const text = () => [...renderedItems(view.providers({}))].filter(x => typeof x === "string").join(" ");
  record = true;
  resetDisk(null);
  updateHost = {
    window: () => ({ platform: "macos" }), home: () => "/test",
    shared: (key: string) => key === "mm.catalog" ? { account: "a" } : session,
    exec: async () => ({ code: 1, stdout: "" }),
    readTextFile: () => JSON.stringify({ url: "http://127.0.0.1:9999", token: "test-token" }),
  };
  globalThis.fetch = (async (url: string, options: any) => {
    calls.push([url, options.method ?? "GET", options.headers["Megamind-Account"]]);
    if (url.endsWith("/status")) return Response.json({ account: { id: "a" }, signed_in: signedIn, features });
    if (leave) view.providerList = null;
    return Response.json({ providers: invalid ? [{}] : [
      { id: "custom", accounts: [{ name: "Other", default: false }] },
      { id: "anthropic", accounts: [{ name: "Work", default: true }, { name: "Personal", default: false }] },
    ] });
  }) as typeof fetch;
  let task: Promise<void> | undefined;
  const cx = { notify() {}, spawn: (run: any) => { task = run(cx); } };
  const refresh = () => { view.refreshProviders(cx); return task; };
  try {
    await refresh();
    expect(text()).toContain("custom");
    expect(text()).toContain("Work In use Personal");
    expect(text()).not.toContain("test-token");
    expect(calls).toEqual([["http://127.0.0.1:9999/v1/status", "GET", undefined], ["http://127.0.0.1:9999/v1/agent/providers", "GET", "a"]]);
    session++;
    expect(text()).not.toContain("Work");
    invalid = true;
    await refresh();
    expect(text()).toContain("Couldn’t read");
    invalid = false;
    leave = true;
    await refresh();
    expect(view.providerList).toBeNull();
    features = [];
    await refresh();
    expect(text()).toContain("Update Megamind CLI");
    signedIn = false;
    await refresh();
    expect(text()).toContain("Sign in to Megamind");
    expect(calls.slice(-2).every(([url]) => url.endsWith("/status"))).toBeTrue();
    expect(disk.writes).toBe(0);
  } finally { globalThis.fetch = realFetch; }
});

test("Providers matches quotas by exact provider and login; switching is explicit, account-bound and rechecked", async () => {
  const realFetch = globalThis.fetch;
  const writes: any[] = [];
  let tick: any, cancelled = false, quotaChecks = 0;
  const view = new Settings();
  const tree = () => view.providers({});
  const text = () => [...renderedItems(tree())].filter(x => typeof x === "string").join(" ");
  let session = 1, active = "Work", drift = false, usageStatus = 200, mismatch = false, unsaved = false;
  const jobs: Promise<void>[] = [];
  const cx = { notify() {}, spawn: (run: any) => jobs.push(run(cx)),
    timer: { every(_ms: number, fn: any) { tick = fn; return { cancel() { cancelled = true; } }; } } };
  const finish = async () => { while (jobs.length) await jobs.shift(); };
  const refresh = () => { view.refreshProviders(cx); return finish(); };
  record = true;
  updateHost = {
    home: () => "/test", window: () => ({ platform: "macos", visible: true }),
    shared: (key: string) => key === "mm.catalog" ? { account: "a" } : session,
    exec: async () => ({ code: 1, stdout: "" }),
    readTextFile: () => JSON.stringify({ url: "http://127.0.0.1:9999", token: "fake" }),
  };
  globalThis.fetch = (async (url: string, options: any) => {
    if (url.endsWith("/status")) return Response.json({ account: { id: "a" }, signed_in: true, features: ["agent_providers_v1", "usage_v1"] });
    expect(options.headers["Megamind-Account"]).toBe("a");
    if (url.endsWith("/switch")) {
      const body = JSON.parse(options.body);
      writes.push([options.method, body]);
      active = body.name;
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/providers")) return Response.json({ providers: [
      { id: "google", accounts: [{ name: "Work", default: false }] },
      { id: "anthropic", accounts: unsaved ? [{name: "", default: false}] : ["Work", "work"].map(name => ({ name, default: !drift && name === active })) },
    ] });
    quotaChecks++;
    if (usageStatus !== 200) return new Response(null, { status: usageStatus });
    const fallback = { name: "Current login", active: true, switchable: false, weekly: { used: 92 } };
    return Response.json({ providers: [
      { id: "openai-codex", drift: false, unsaved: false, accounts: [fallback] },
      { id: "anthropic", drift, unsaved, accounts: unsaved ? [fallback] : [
        { name: mismatch ? "Other" : "work", active: active === "work", switchable: true, error: "expired" },
        { name: "Work", active: active === "Work", switchable: true, session: {used: 0}, weekly: {used: 67, resets: 1810032574000} },
      ] },
    ] });
  }) as typeof fetch;
  try {
    await refresh();
    expect(text()).toContain("Work In use Session 0% used Weekly 67% used Resets");
    expect(text()).toContain("work Use Sign-in renews on the next use");
    expect(text()).not.toContain("92%"); // Codex CLI fallback isn't an Agent account.
    expect(control(tree(), "st-add-openai-codex")).toBeDefined();
    expect(writes).toHaveLength(0);
    control(tree(), "st-switch-anthropic-1")!.click!({}, cx);
    await finish();
    expect(writes).toEqual([["POST", {provider: "anthropic", name: "work"}]]);
    expect(text()).toContain("work In use");
    view.watchProviders(cx);
    tick(cx); await finish();
    expect(quotaChecks).toBe(2); // Unchanged local inventory doesn't contact providers again.
    active = "Work";
    tick(cx); await finish();
    expect(quotaChecks).toBe(3);
    expect(text()).toContain("Work In use");
    const old = control(tree(), "st-switch-anthropic-1")!;
    session++;
    old.click!({}, cx); await finish();
    expect(writes).toHaveLength(1);
    expect(text()).not.toContain("Work");
    drift = true; await refresh();
    expect(text()).toContain("differs");
    expect(text()).not.toContain(" Use ");
    drift = false; mismatch = true; await refresh();
    expect(text()).not.toContain("67%");
    expect(text()).not.toContain(" Use ");
    unsaved = true; await refresh();
    expect(text()).toContain("Current login In use Weekly 92% used");
    expect(text()).toContain("Name login");
    usageStatus = 503; await refresh();
    expect(text()).toContain("Current login");
    expect(text()).toContain("Usage unavailable");
    usageStatus = 409; await refresh();
    expect(text()).not.toContain("Current login");
    expect(text()).toContain("Account changed");
    view.leaveProviders();
    expect(cancelled).toBeTrue();
    expect(view.providerList).toBeNull();
  } finally { globalThis.fetch = realFetch; }
});

test("reset times are short and say how long is left", async () => {
  const { resetsAt } = await import("../defaults/frame/settings/pages/providers.js");
  const now = new Date(2026, 11, 24, 12, 16, 34).getTime(), at = (min: number) => resetsAt(now + min * 60000, now);
  expect([at(-5), at(42), at(120), at(135), at(3 * 1440)]).toEqual(["Resets in 1 min", "Resets in 42 min", "Resets in 2 h", "Resets in 2 h 15 min", "Resets Sunday 12:16"]);
});

test("Providers renames and removes accounts through mm, says what a removal does and shows refusals", async () => {
  const realFetch = globalThis.fetch;
  const writes: any[] = [];
  let refuse: string | null = null;
  let google = [{ name: "", default: false }];
  let claude = [{ name: "one", default: true }, { name: "two", default: false }];
  const view = new Settings();
  const tree = () => view.providers({});
  const text = () => [...renderedItems(tree())].filter(x => typeof x === "string").join(" ");
  const jobs: Promise<void>[] = [];
  const cx = { notify() {}, spawn: (run: any) => jobs.push(run(cx)) };
  const finish = async () => { while (jobs.length) await jobs.shift(); };
  const press = async (id: string) => { control(tree(), id)!.click!({}, cx); await finish(); };
  record = true;
  updateHost = {
    home: () => "/test", window: () => ({ platform: "macos", visible: true }),
    shared: (key: string) => key === "mm.catalog" ? { account: "a" } : 1,
    exec: async () => ({ code: 1, stdout: "" }),
    readTextFile: () => JSON.stringify({ url: "http://127.0.0.1:9999", token: "fake" }),
  };
  globalThis.fetch = (async (url: string, options: any) => {
    if (url.endsWith("/status")) return Response.json({ account: { id: "a" }, signed_in: true, features: ["agent_providers_v1", "agent_accounts_v1"] });
    expect(options.headers["Megamind-Account"]).toBe("a");
    if (url.endsWith("/agent/accounts")) {
      const body = JSON.parse(options.body);
      writes.push(body);
      if (refuse) return Response.json({ error: refuse, message: "secret detail" }, { status: 409 });
      if (body.action === "use") claude = claude.map(a => ({ ...a, default: a.name === body.name }));
      if (body.action === "remove") { claude = claude.filter(a => a.name !== body.name); if (!body.name) google = []; }
      if (body.action === "rename") claude = claude.map(a => a.name === body.name ? { ...a, name: body.to } : a);
      return new Response(null, { status: 204 });
    }
    return Response.json({ providers: [{ id: "google", accounts: google }, { id: "anthropic", accounts: claude }].filter(p => p.accounts.length) });
  }) as typeof fetch;
  try {
    view.refreshProviders(cx); await finish();
    expect(text().indexOf("Claude")).toBeLessThan(text().indexOf("Google"));
    await press("st-rename-anthropic-0");
    view.providerList.edit.input = { value: () => "two" };
    await press("st-account-save");
    expect(text()).toContain("already used");
    expect(writes).toHaveLength(0);
    view.providerList.edit.input = { value: () => "work" };
    await press("st-account-save");
    expect(writes).toEqual([{ action: "rename", provider: "anthropic", name: "one", to: "work" }]);
    expect(text()).toContain("work In use");
    // The one in use, with another: switches first. Cancel changes nothing.
    await press("st-remove-anthropic-0");
    expect(text()).toContain("Agent switches to two, then forgets this login.");
    await press("st-account-cancel");
    expect(writes).toHaveLength(1);
    await press("st-remove-anthropic-0");
    await press("st-account-remove");
    expect(writes.slice(1)).toEqual([{ action: "use", provider: "anthropic", name: "two" }, { action: "remove", provider: "anthropic", name: "work" }]);
    // The last one: says Agent signs out. A refusal stays on the row, in words of ours.
    await press("st-remove-anthropic-0");
    expect(text()).toContain("Agent signs out of Claude on this computer. Claude Code stays signed in.");
    refuse = "not_confirmed";
    await press("st-account-remove");
    expect(text()).toContain("Update Agent");
    expect(text()).not.toContain("secret detail");
    expect(claude).toHaveLength(1);
    refuse = null;
    await press("st-account-cancel");
    await press("st-remove-google-0");
    await press("st-account-remove");
    expect(writes.at(-1)).toEqual({ action: "remove", provider: "google", name: "" });
    expect(text()).not.toContain("Google");
  } finally { globalThis.fetch = realFetch; }
});
