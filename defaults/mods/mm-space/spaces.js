// Which catalog project a space belongs to, and whether it is shared. Spaces made by
// mm-new-space are recorded in shared "mm.spaces" (keyed by folder); others match by folder.
export const norm = (p) => (p || "").replace(/\/+$/, "");
export const inside = (cwd, folder) => Boolean(folder) && (norm(cwd) === norm(folder) || norm(cwd).startsWith(norm(folder) + "/"));

export function projectOf(space, cat, meta) {
  if (!space || !cat?.projects) return null;
  const m = meta?.[norm(space.folder)];
  for (const c of cat.companies ?? []) {
    for (const p of cat.projects[c.slug] ?? []) {
      if (m ? m.company === c.slug && m.project === p.id : inside(space.folder, p.folder))
        return { company: c, project: p, shared: m?.shared ?? false };
    }
  }
  return null;
}
