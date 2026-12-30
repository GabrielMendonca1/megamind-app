import { layoutOptions, props } from "herdr";

// Megamind's desk (FORK.md): square, 26 px rows with a bar on the current one. The other
// layouts keep the sheet's rounded rows, so every desk measure lives here.
export const onDesk = () => props()?.desk === true;
export const round = (radius) => onDesk() ? 0 : radius;
export const rowHeight = (sheet) => onDesk() ? 26 : sheet;
export const numbersOn = () => layoutOptions().space_marks === "number";

// Neutral row fills over the translucent tiles, whatever the theme's accent.
export function deskTheme(t) {
  if (!onDesk()) return t;
  const ink = t.foreground.slice(0, 7);
  return { ...t, selected: ink + "2e", hover: ink + "14" };
}

export const currentBar = (t, div) => div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent);

export function numberMark(t, h_flex, number, on) {
  return h_flex().size(16).flex_none().items_center().justify_center().text_size(10.5).font_bold()
    .when(on, el => el.bg(t.accent).text_color(t.accent_foreground))
    .when(!on, el => el.border(1).border_color(t.border).text_color(t.dim))
    .child(String(number));
}
