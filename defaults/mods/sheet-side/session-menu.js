// Click on a session that runs in no terminal of this app: where it is and what can be done safely.
// It never resumes a session that is still open (two copies of one conversation) and never ends one
// that mm does not run.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, home, props } from "herdr";
import { icon } from "./menus.js";
import { moveToTab, placeOf, sessionStatus } from "./sessions.js";

const tilde = path => path?.startsWith(home() + "/") || path === home() ? "~" + path.slice(home().length) : path;

export class SessionMenu {
  constructor(options, cx) {
    this.session = options.session;
    this.at = 0;
    this.focus = cx.focus_handle();
    this.focus.focus();
  }

  where() {
    const s = this.session;
    if (s.visibility === "background") {
      return sessionStatus(s) === "working"
        ? "Runs in the background, with no window. It is working: open it in a tab when it finishes."
        : "Runs in the background, with no window. In a tab, the same conversation goes on.";
    }
    if (placeOf(s) === "background") return "Another agent started it, with no window of its own. Ask that agent for its result.";
    return `Running outside this app${s.host ? `, in ${s.host}` : ", in another terminal, tmux or editor"}. Continue there: it can't be moved here while it is open.`;
  }

  items() {
    const s = this.session;
    const close = () => closeOverlay(props().overlay);
    return [
      ...(s.visibility === "background" && sessionStatus(s) !== "working" ? [{ label: "Open in a tab", icon: "terminal", action: cx => this.move(cx) }] : []),
      ...(s.cwd ? [{ label: "Copy folder path", icon: "folder", action: cx => { cx.write_to_clipboard(s.cwd); close(); } }] : []),
    ];
  }

  move(cx) {
    if (this.moving) return;
    this.moving = true;
    cx.notify();
    cx.spawn(async cx => {
      try { this.problem = await moveToTab(this.session.session_id); }
      catch (e) { this.problem = e.message || "mm did not answer."; }
      this.moving = false;
      if (this.problem) cx.notify();
      else closeOverlay(props().overlay);
    });
  }

  render(t) {
    const s = this.session;
    const items = this.items();
    return v_flex().id("sheet-session-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "up" || e.key === "down") this.at = (this.at + (e.key === "down" ? 1 : items.length - 1)) % items.length;
        else if (e.key === "enter") items[this.at]?.action(cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(v_flex().px(8).pt(5).pb(7).gap(3)
        .child(div().truncate().font_medium().text_color(t.foreground).child(s.title))
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(tilde(s.cwd) ?? ""))
        .child(div().pt(2).text_size(11.5).line_height("16px").text_color(this.problem ? t.blocked : t.muted).child(this.problem ?? this.where())))
      .child(div().mx(7).mb(4).h(1).flex_none().bg(t.border))
      .children(items.map((item, i) => h_flex().id(`session-item-${i}`).role("button").accessibility_label(item.label).h(31).px(8).gap(9).rounded(7).items_center().flex_none()
        .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(el => el.bg(t.hover)).cursor_pointer()
        .when(this.moving, el => el.opacity(0.5))
        .on_click((_e, cx) => { this.at = i; item.action(cx); cx.notify(); })
        .child(icon(item.icon, 14).text_color(t.muted))
        .child(div().flex_1().truncate().child(item.label))));
  }
}
