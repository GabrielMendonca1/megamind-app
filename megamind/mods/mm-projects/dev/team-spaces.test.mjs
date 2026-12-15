// node --import ./megamind/mods/mm-onboard/dev/shims.mjs --test megamind/mods/mm-projects/dev/team-spaces.test.mjs
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { fakeMM, makeCx, team } from "../../mm-onboard/dev/harness.mjs";
import { host, theme } from "herdr";
import { find, textOf } from "gpui-kit";
import Projects from "../main.js";
import NewSpace from "../../mm-new-space/main.js";
import { projectOf } from "../../mm-space/inbox.js";
import { SpaceList } from "../../../../defaults/mods/sheet-side/spaces.js";
import SheetSide from "../../../../defaults/mods/sheet-side/main.js";
import { spaceKey } from "../binding.js";

const room = (id, user) => ({ id, visibility: "shared", name: "Launch", branch: "main", project_id: "site",
  members: [{ id: user, role: "owner", handle: user, agents: [{ note: "not public sidebar data" }] }] });
let mm, calls, rooms, beforeDetail, deny, cx, catalog, sidebar;
const rows = () => {
  const team = sidebar.team();
  return team ? sidebar.teamRows(theme(), team, host.spaces).map(el => el.node) : [];
};
function click(id) {
  const row = rows().find(row => row.id === "team-team-" + id);
  assert.ok(row?.click, `no ${id}`);
  row.click({}, cx);
}
async function preview(id) {
  click(id);
  const overlay = host.overlays.at(-1);
  assert.equal(overlay.mod, "mm-new-space");
  host.props = { overlay: "test", ...overlay.props };
  const view = new NewSpace();
  view.init({}, cx); await cx.settle();
  return view;
}
async function confirm(view) {
  const button = find(view.render(cx), "open-team-space");
  assert.ok(button, textOf(view.render(cx)));
  button.click({}, cx); button.click({}, cx);
  await cx.settle();
}
async function refresh() {
  catalog.refresh(cx); await cx.settle(); catalog.render(cx);
}
async function open(user) {
  mm.signIn(user + "@example.test");
  mm.status.account.id = "account-" + user;
  mm.companies = [team("team", { user, enrolled: true, role: "member" })];
  Object.assign(host, { spaces: [], runs: [], overlays: [], shared: {}, props: { desk: true }, home: "/local" });
  cx = makeCx();
  const after = cx.timer.after;
  cx.timer.after = (ms, fn) => {
    if (ms === 100 && host.runs.at(-1)?.[0] === "space.new" && !host.spaces.some(s => s.id === "added")) {
      host.spaces.push({ id: "added", ...host.runs.at(-1)[1] });
    }
    after(ms, fn);
  };
  sidebar = Object.create(SpaceList.prototype);
  catalog = new Projects();
  catalog.init({ desk: true }, cx);
  await cx.settle(); catalog.render(cx);
}
beforeEach(() => {
  mm = fakeMM();
  calls = [];
  rooms = [room("one", "ana"), room("two", "ben")];
  beforeDetail = deny = null;
  mm.projects.team = [{ id: "site" }];
  host.exec = () => ({ code: 1, stdout: "" });
  const fetchMM = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (!path.includes("/spaces") && !path.includes("/conversations")) return fetchMM(url, init);
    const user = mm.companies[0].user;
    assert.equal(init.headers["Megamind-Account"], mm.status.account.id);
    calls.push(init.method + " " + path);
    const found = rooms.find(s => path.includes("/spaces/" + s.id));
    if (path.endsWith("/spaces")) return Response.json({ items: rooms });
    if (path.endsWith("/join")) {
      if (deny) return new Response(null, { status: 403 });
      found.members.push({ id: user, handle: user, role: "member" });
      return Response.json({ id: found.id });
    }
    beforeDetail?.();
    return Response.json(found);
  };
});

test("one row per hub ID in both directions, including my own; no agent notes or chat actions", async () => {
  rooms.push(rooms[0]);
  for (const [user, mine, theirs] of [["ana", "one", "two"], ["ben", "two", "one"]]) {
    await open(user);
    assert.deepEqual(rows().slice(1).map(r => r.id), ["team-team-one", "team-team-two"]);
    assert.match(textOf(rows().find(r => r.id === "team-team-" + theirs)), /Join/);
    assert.doesNotMatch(textOf(rows().find(r => r.id === "team-team-" + mine)), /Chat|Join/);
    assert.equal(host.shared["mm.teamSpaces"].rows[0].agentCount, 1);
    assert.doesNotMatch(JSON.stringify(host.shared["mm.teamSpaces"]), /not public/);
    assert.doesNotMatch(JSON.stringify(rows()), /hash.svg/);
  }
});

test("confirmed join opens one local space without a checkout, never a chat or a project agent in home", async () => {
  await open("ana");
  const view = await preview("two");
  assert.match(textOf(view.render(cx)), /home folder/);
  assert.deepEqual(host.runs, []);
  assert.ok(!calls.some(s => s.startsWith("POST")));
  await confirm(view);
  assert.deepEqual(calls.filter(s => s.startsWith("POST")), ["POST /v1/companies/team/spaces/two/join"]);
  assert.deepEqual(host.runs, [["space.new", { name: "Launch", folder: "/local", machine: "" }]]);
  assert.ok(!calls.some(s => s.includes("/conversations")));
  assert.equal(projectOf(host.spaces[0], "team"), undefined);
  await refresh();
  host.spaces[0].name = "My alias";
  catalog.render(cx); click("two");
  assert.deepEqual(host.runs.at(-1), ["space.select", { id: "added" }]);
  assert.equal(host.shared["space.people"].added.length, 2);
  assert.equal(rows().length, 3);
});

test("an older renamed space requires confirmation and never binds its sibling on the same repo and branch", async () => {
  rooms[1] = room("two", "ana");
  mm.projects.team[0].folder = "/work";
  await open("ana");
  host.spaces = [{ id: "mine", name: "Renamed", folder: "/work", active: true }];
  host.shared["mm.spaces"] = { "/work": { name: "Launch", company: "team", project: "site", hub: { id: "two", account: "account-ana" } } };
  catalog.render(cx);
  const view = await preview("two");
  assert.match(textOf(view.render(cx)), /Renamed/);
  assert.deepEqual(host.runs, []);
  await confirm(view);
  assert.deepEqual(host.runs, [["space.select", { id: "mine" }]]);
  assert.equal(host.shared["mm.spaces"][spaceKey("account-ana", "mine")].hub.id, "two");
  assert.ok(!calls.some(s => s.startsWith("POST")));
  catalog.render(cx); click("two");
  assert.equal(sidebar.activeAt, 2);
  assert.equal(host.overlays.length, 1);
  const other = await preview("one");
  assert.doesNotMatch(textOf(other.render(cx)), /Renamed/);
});

test("only an existing checkout can supply a local path; never run a remote command or switch branches", async () => {
  mm.projects.team[0].folder = "/repo";
  await open("ben");
  const commands = [];
  host.exec = (cmd, args) => { commands.push([cmd, ...args]); return {code: 0, stdout: "worktree /linked folder\0HEAD abc\0branch refs/heads/main\0\0"}; };
  const view = await preview("one");
  assert.match(textOf(view.render(cx)), /linked folder/);
  await confirm(view);
  assert.equal(commands.length, 2);
  for (const cmd of commands) assert.deepEqual(cmd, ["git", "-C", "/repo", "worktree", "list", "--porcelain", "-z"]);
  assert.equal(host.runs[0][1].folder, "/linked folder");
  assert.equal(projectOf(host.spaces[0], "team"), "site");
});

test("unshared, guest, changed account and stale details cannot authorize a join", async () => {
  rooms.push({ ...room("private", "ben"), visibility: "private" });
  await open("ana");
  assert.equal(rows().length, 3);
  const view = await preview("two");
  beforeDetail = () => { host.shared["mm.sessionChanged"] = 1; };
  await confirm(view);
  assert.ok(!calls.some(s => s.startsWith("POST")));
  assert.deepEqual(rows(), []);
  await open("ana");
  mm.companies[0].role = "guest";
  await refresh(); assert.deepEqual(rows(), []);
  mm.status.signed_in = false;
  await refresh(); assert.equal(host.shared["mm.teamSpaces"], null);
});

test("no space opens after cancellation, failed join or a changed branch", async () => {
  await open("ana");
  const view = await preview("two");
  deny = true; await confirm(view);
  assert.match(textOf(view.render(cx)), /403/);
  deny = false; rooms[1].branch = "changed";
  await confirm(view); assert.match(textOf(view.render(cx)), /changed/);
  rooms[1].branch = "main"; beforeDetail = () => view.close();
  await confirm(view);
  assert.equal(calls.filter(s => s.startsWith("POST")).length, 1);
  assert.deepEqual(host.runs, []);
});

test("same ID in another company remains independent; disappearing spaces invalidate the dialog", async () => {
  await open("ana");
  mm.companies.push(team("second", { user: "ana", enrolled: true, role: "member" }));
  await refresh();
  assert.ok(rows().some(r => r.id === "team-team-one"));
  assert.ok(rows().some(r => r.id === "team-second-one"));
  const view = await preview("one");
  rooms = [];
  await cx.tick(15000); catalog.render(cx);
  assert.deepEqual(rows(), []);
  assert.equal(find(view.render(cx), "open-team-space"), null);
});

test("switching Shared and Spaces never stacks the two lists, including a linked space", async () => {
  await open("ana");
  const view = new SheetSide();
  host.spaces = [{ id: "existing", name: "Alias", folder: "/work", active: true }];
  mm.projects.team = [{ id: "site", folder: "/work" }];
  host.shared["mm.spaces"] = { [spaceKey("account-ana", "existing")]: { company: "team", folder: "/work", project: "site", account: "account-ana", hub: { id: "one", account: "account-ana" } } };
  catalog.fetched = 0; await refresh();
  view.init({}, cx); await cx.settle();
  const show = () => view.spaceList(theme(), false, false, 260);
  assert.ok(find(show(), "space-existing"));
  assert.equal(find(show(), "team-team-one"), null);
  find(show(), "sheet-shared-spaces").click({}, cx);
  assert.equal(find(show(), "space-existing"), null);
  find(show(), "team-team-one").click({}, cx);
  assert.deepEqual(host.runs, [["space.select", { id: "existing" }]]);
  find(show(), "sheet-spaces-spaces").click({}, cx);
  assert.ok(find(show(), "space-existing"));
  assert.equal(find(show(), "team-team-one"), null);
});

test("the normal Only me creation flow keeps its project and starts pi without joining a hub", async () => {
  mm.projects.team[0].folder = "/repo";
  await open("ana");
  host.props = { company: "team", project: "site", overlay: "test" };
  cx.focus_handle = () => ({});
  host.exec = (_, args) => ({ code: 0, stdout: args.includes("worktree") ? "worktree /repo\nbranch refs/heads/main" : "/repo", stderr: "" });
  const view = new NewSpace(); view.init({}, cx); await cx.settle();
  view.name.set_value("Mine"); view.shared = false;
  view.go(cx); await cx.settle();
  assert.deepEqual(host.runs, [["space.new", { name: "Mine", folder: "/repo", argv: ["pi"] }]]);
  assert.equal(host.shared["mm.spaces"][spaceKey("account-ana", "added")].shared, false);
  assert.equal(calls.some(s => s.startsWith("POST")), false);
});
