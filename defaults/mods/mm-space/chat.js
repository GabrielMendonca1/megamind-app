import { InputState, VirtualListScrollHandle } from "gpui-base";
import { checking, window as appWindow, shared, setShared } from "herdr";
import { connect, unavailable } from "./api.js";
import { norm } from "./spaces.js";

const esc = encodeURIComponent;

// A new object per active workspace / chat selection. An in-flight read or send
// may finish after switching: its results only ever update the old object.
export class Chat {
  constructor(space, info, email, meta, selection = {}) {
    this.space = space; this.info = info; this.email = email; this.meta = meta;
    this.selection = selection; this.rooms = []; this.people = []; this.dms = []; this.messages = []; this.asks = [];
    this.input = InputState.new({ placeholder: "Escreva uma mensagem…" });
    this.input.on("submit", (_, cx) => this.send(cx));
    this.scroll = VirtualListScrollHandle.new();
    this.hint = "Carregando…";
  }

  dispose() { this.closed = true; this.input.release(); this.scroll.release(); }

  refresh(cx) {
    if (this.closed || checking() || !this.info || this.loading || this.busy || appWindow()?.visible === false) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try { await this.load(); }
      catch (e) {
        this.client = null; this.room = null; this.target = null;
        this.messages = []; this.rooms = []; this.people = []; this.dms = [];
        this.hint = e.message || "Não foi possível ler a conversa.";
      } finally { this.loading = false; cx.notify(); }
    });
  }

  async load() {
    const { company, project } = this.info;
    const c = await connect(company.slug, this.email);
    if (!c) throw Error("O mm local não está disponível.");
    if ((this.client && c.account !== this.client.account) || (this.meta?.hub && c.account !== this.meta.hub.account)) throw Error("Este space pertence a outra conta.");
    const hasSpaces = c.features.includes("spaces_v1"), hasChat = c.features.includes("chat_person_v1");
    // Agents' questions to a person are requests (megamind wiki: contrato-hub.md), not chat text.
    const asks = c.hub("/me/requests?box=inbox&status=open&limit=50").then(r => r.items.filter(q => q.project_id === project.id), () => []);
    const [rooms, people, convs] = await Promise.all([
      hasSpaces ? c.call("/spaces?project=" + esc(project.id)) : null,
      hasChat ? c.call("/people") : null, hasChat ? c.call("/conversations") : null,
    ]);
    const id = this.selection.room || this.meta?.hub?.id;
    const room = id && rooms?.items.find(s => s.id === id);
    const joined = room?.members.some(p => p.id === company.user);
    const dm = this.selection.dm;
    const to = hasChat && (dm ? people.items.some(p => p.handle && "@" + p.handle === dm) && dm : joined && "space:" + id);
    const prior = to && this.target === to ? this.messages : [];
    const since = prior.length ? "?since=" + esc(prior[prior.length - 1].id) : "";
    const fresh = to ? (await c.call("/conversations/" + esc(to) + "/messages" + since)).items : [];
    if (this.closed) return;
    const follow = !prior.length || this.scroll.offset().y + this.scroll.viewport_size().height >= this.scroll.content_size().height - 2;
    this.asks = await asks;
    this.rooms = rooms?.items ?? []; this.people = people?.items ?? []; this.dms = convs?.items.filter(x => x.kind === "dm" && x.handle) ?? [];
    this.messages = prior.concat(fresh).slice(-200);
    this.client = c; this.room = room; this.joined = joined; this.target = to; this.hasSpaces = hasSpaces;
    this.hint = to ? "Nenhuma mensagem ainda." : !hasChat || !hasSpaces && !dm ? unavailable : room ? "Entre no space para ler e enviar mensagens." : id ? "Space não encontrado neste projeto." : this.info.shared ? "Publique o space para conversar com a equipe." : "Este space é só seu.";
    if (fresh.length && follow) this.scroll.scroll_to_bottom();
  }

  action(cx, fn) {
    if (!this.client || this.busy) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try { await fn(); }
      catch (e) { this.error = e.message || "Não foi possível concluir."; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
  }

  // POST /me/requests/{id}/reply: sent -> accepted | declined; accepted -> in_progress | done | failed.
  answer(cx, ask, status, result) {
    const c = this.client;
    this.action(cx, async () => { await c.hub("/me/requests/" + esc(ask.id) + "/reply", "POST", { status, result }); });
  }

  send(cx) {
    const draft = this.input.value(), body = draft.trim();
    const to = this.target, reply = this.reply, c = this.client;
    if (!body || (!to && !reply?.status)) return;
    this.action(cx, async () => {
      if (reply?.status) await c.hub("/me/requests/" + esc(reply.id) + "/reply", "POST", { status: reply.status === "sent" ? "accepted" : "done", result: body });
      else await c.call("/messages", "POST", { to, body, reply_to: reply?.id });
      if (this.closed) return;
      if (this.input.value() === draft) this.input.set_value("");
      this.reply = null;
      this.scroll.scroll_to_bottom();
    });
  }

  save(fields) {
    const all = { ...(shared("mm.spaces") ?? {}) }, key = norm(this.space.folder);
    const meta = { company: this.info.company.slug, project: this.info.project.id, name: this.space.name, ...this.meta, ...fields };
    // A remote action may finish after a new space has reused the checkout.
    if (JSON.stringify(all[key]) !== JSON.stringify(this.meta)) return;
    all[key] = meta; setShared("mm.spaces", all);
  }

  publish(cx) {
    const { project } = this.info, c = this.client;
    this.action(cx, async () => {
      const branch = this.meta?.branch || this.space.branch || "main";
      const { id } = await c.call("/spaces", "POST", { project: project.id, name: this.space.name, branch });
      this.save({ shared: true, branch, hub: { id, account: c.account } });
    });
  }

  membership(cx, verb) {
    const { id } = this.room, c = this.client;
    this.action(cx, async () => {
      if (verb === "delete") {
        await c.call("/spaces/" + esc(id), "DELETE");
        if (this.meta?.hub?.id === id) this.save({ shared: false, hub: null });
        this.confirm = false;
      } else await c.call("/spaces/" + esc(id) + "/" + verb, "POST");
    });
  }
}
