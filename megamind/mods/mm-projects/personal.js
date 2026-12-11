// Personal projects: folders on this computer outside any company. Kept in
// <app home>/data/mm-personal.json; mm-projects and mm-new-space keep identical copies of this file.
import { appHome, readTextFile, writeTextFile } from "herdr";
import { join, basename } from "path";

const file = () => join(appHome(), "data", "mm-personal.json");
export const PERSONAL = { slug: "pessoal", name: "Pessoal" };

export async function personalProjects() {
  const text = await readTextFile(file()).catch(() => null);
  try { return text ? JSON.parse(text).filter((p) => p?.folder) : []; } catch { return []; }
}

export async function addPersonal(folder) {
  const before = await readTextFile(file()).catch(() => null);
  const list = await personalProjects();
  const same = (a, b) => a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
  let p = list.find((x) => same(x.folder, folder));
  if (!p) {
    p = { id: "local-" + Date.now().toString(36), title: basename(folder.replace(/[\\/]+$/, "")) || folder, folder, personal: true };
    list.push(p);
    await writeTextFile(file(), JSON.stringify(list, null, 2) + "\n", before);
  }
  return p;
}
