import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, props, run, settings, spaces, theme, window } from "herdr";

// The desk owns only the title bar. Projects, chat, tabs and usage remain their own views.
const icon = name => `mods/workspace-chrome/${name}.svg`;
const stop = (_e, cx) => cx.stop_propagation();

export default class Desk extends View {
  render() {
    const t = theme(), w = window();
    const desk = layout()?.children?.find(node => node.id === "desk");
    const visible = id => desk?.children?.some(n => n.id === id && !n.hidden);
    const row = h_flex().size_full().items_center().overflow_hidden().text_size(12).text_color(t.muted);
    const button = (id, path, label, click, on = false, caption = "") =>
      h_flex().id(`desk-${id}`).role("button").accessibility_label(label).tooltip(label)
        .flex_none().h_full().px(7).gap(5).items_center().justify_center().cursor_pointer()
        .when(on, el => el.bg(t.selected).text_color(t.foreground))
        .hover(s => s.bg(id === "close" ? t.blocked : t.hover).text_color(id === "close" ? t.background : t.foreground))
        .on_mouse_down("left", stop).on_mouse_down("right", stop).on_click(click)
        .child(svg(path).size(id === "brand" ? 21 : 15).when(id === "brand", el => el.text_color(t.megamind ?? t.foreground)))
        .when(Boolean(caption), el => el.child(caption));
    if (props()?.part === "actions") {
      const chat = visible("space-side");
      return row.justify_end()
        .child(button("look", "frame/settings/palette.svg", "Theme and background", () => run("app.settings", { section: "look" }), false, w?.buttons ? "" : "Look"))
        .child(button("chat", icon("panel-right"), chat ? "Hide chat" : "Open chat", () => run("layout.toggle", { id: "space-side" }), chat, w?.buttons ? "" : "Chat"))
        .when(w?.buttons, el => el
          .child(button("min", "mods/tabs/win-min.svg", "Minimize", () => run("window.minimize")))
          .child(button("max", `mods/tabs/win-${w.maximized ? "restore" : "max"}.svg`, w.maximized ? "Restore" : "Maximize", () => run("window.maximize")))
          .child(button("close", "mods/tabs/win-close.svg", "Close window", () => run("window.close"))));
    }
    const space = spaces().find(s => s.active);
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen;
    const sidebar = visible("sidebar");
    return row.pl(lights ? 80 / settings().zoom : 5)
      .child(button("brand", "mods/sheet-side/megamind.svg", "Search or run", () => run("app.palette")))
      .child(button("sidebar", icon("sidebar"), sidebar ? "Hide sidebar" : "Show sidebar", () => run("layout.toggle", { id: "sidebar" })))
      .child(button("search", icon("search"), "Find a space, tab or agent", () => run("mod.open", { name: "picker" })))
      .child(div().h(15).w(1).mx(9).flex_none().bg(t.border))
      .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(space?.name || "Megamind"))
      .when(Boolean(space?.branch), el => el.child(div().ml(8).min_w(0).truncate().child(space.branch)))
      .when(Boolean(space?.machine), el => el.child(div().ml(8).min_w(0).truncate().child(`@${space.machine}`)));
  }
}
