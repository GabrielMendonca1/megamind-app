// Shared source across the three independent mod roots. The folder is never a hub ID.
export function pathKey(folder) {
  const p = (folder || "").replace(/\\/g, "/").replace(/\/+$/, "");
  return /^(?:[a-z]:|\/\/)/i.test(p) ? p.toLowerCase() : p;
}

// The catalog's projects by folder and by id, read once per catalog: a render asks for every
// space, and a company can have hundreds of projects.
const indexes = new WeakMap();
const idKey = (company, project) => company + "\n" + project;
function indexed(cat) {
  if (!cat.projects) return { folders: new Map(), ids: new Set() };
  let x = indexes.get(cat.projects);
  if (x && x.companies === cat.companies) return x;
  x = { companies: cat.companies, folders: new Map(), ids: new Set() };
  for (const c of cat.companies ?? []) for (const p of cat.projects[c.slug] ?? []) {
    if (!p.id) continue;
    x.ids.add(idKey(c.slug, p.id));
    if (!p.folder) continue;
    const key = pathKey(p.folder), at = x.folders.get(key);
    const here = { company: c.slug, project: p.id };
    if (at) at.push(here); else x.folders.set(key, [here]);
  }
  indexes.set(cat.projects, x);
  return x;
}

export function spaceKey(account, id) { return JSON.stringify([account, id]); }

export function binding(sp, cat, records, local) {
  if (!sp?.id || sp.machine || !cat?.account || !sp.folder) return null;
  const folder = pathKey(sp.folder);
  const saved = records?.[spaceKey(cat.account, sp.id)];
  // A confirmed hub membership can outlive its checkout. Its shell at home
  // is never a project path or a destination for a project agent.
  if (saved?.noCheckout) return saved.account === cat.account && saved.folder === folder && saved.hub?.account === cat.account &&
    cat.companies?.some(c => c.slug === saved.company) ? saved : null;
  const legacy = records?.[folder] ?? records?.[sp.folder];
  // Only migrate authenticated, unambiguous old entries. Never guess by hub name.
  const unique = local.filter((s) => !s.machine && pathKey(s.folder) === folder).length === 1;
  const m = saved ?? (unique && legacy?.hub?.account === cat.account && legacy.name === sp.name ? legacy : null);
  const { folders, ids } = indexed(cat);
  if (m) return ids.has(idKey(m.company, m.project)) && (!saved || (saved.account === cat.account && saved.folder === folder)) ? m : null;
  // The folder itself, then each folder above it.
  const candidates = [];
  for (let at = folder; ; at = at.slice(0, at.lastIndexOf("/"))) {
    candidates.push(...folders.get(at) ?? []);
    if (candidates.length > 1) return null;
    if (!at.includes("/")) break;
  }
  if (!candidates.length) return null;
  return { ...candidates[0], branch: sp.branch || "main", ambiguous: !unique || !!legacy };
}
