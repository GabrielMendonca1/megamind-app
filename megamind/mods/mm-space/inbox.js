// inbox_open from mm: something addressed to this person needs an agent. Reuse a space of that
// project (the shown one first), else open a new one; start pi there with mm's env; report back.
import { run, spaces, shared, notify, window as appWindow } from "herdr";
import { norm, inside, projectOf } from "./spaces.js";

function argvWith(env) {
  const vars = Object.entries(env ?? {}).filter(([k]) => /^MEGAMIND_[A-Z_]+$/.test(k));
  if (appWindow()?.platform !== "windows") return ["env", ...vars.map(([k, v]) => k + "=" + v), "pi"];
  // cmd's set takes the rest of the line literally; quotes keep spaces and & in the value.
  const sets = vars.map(([k, v]) => `set "${k}=${String(v).replace(/"/g, "")}"`).join("&& ");
  return ["cmd.exe", "/d", "/s", "/c", sets + "&& pi"];
}

export function openInbox(ev) {
  const project = /^project:(.+)$/.exec(ev.target ?? "")?.[1];
  const cat = shared("mm.catalog"), meta = shared("mm.spaces");
  const local = spaces().filter((s) => !s.machine);
  const ofProject = (s) => { const i = projectOf(s, cat, meta); return i && i.company.slug === ev.company && i.project.id === project; };
  const here = local.filter((s) => project ? ofProject(s) : inside(s.folder, ev.cwd) || norm(s.folder) === norm(ev.cwd));
  const space = here.find((s) => s.active) ?? here[0];
  const name = (ev.title || "pedido").slice(0, 60);
  const argv = argvWith(ev.env);
  if (space) run("tab.new", { space: space.id, name, folder: space.folder || ev.cwd, argv, focus: false });
  else run("space.new", { name, folder: ev.cwd, argv, focus: false });
  notify({ title: "Novo pedido no Megamind", body: name + (space ? " · aberto em " + space.name : " · novo space"), level: "info",
    action: space ? { name: "space.select", args: { id: space.id } } : undefined });
  return "herdr-app:" + (space?.id ?? "new");
}
