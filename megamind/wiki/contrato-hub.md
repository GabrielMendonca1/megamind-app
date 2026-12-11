# Contrato do Megamind usado pelos mods

O que os mods do app (`mm-space`, `mm-new-space`) pedem ao `mm` local e, através dele, ao hub da empresa.
Fonte: repositório `megamind`, branch `feat/mm-chat-api`, commit `14bf3ac`. Ao mudar o servidor, atualize esta página
com o novo commit.

| Fonte no repositório `megamind` | O quê |
|---|---|
| `REPORT-mm-chat.md` | rotas `/v1/companies/{slug}/…` de chat e spaces |
| `docs/client-daemon.md`, `node/README.md` | `api.json`, `MEGAMIND_HOME`, `Megamind-Account`, `/v1/status`, `/v1/events` |
| `node/internal/api/person.go`, `hub_proxy.go` | o que o `mm` repassa ao hub |
| `server/internal/megamind/person_chat.go`, `person_spaces.go` | as rotas `/person/…` do hub |
| `contract/README.md`, `contract/schema/http.schema.json` (`userRequestItem`) | pedidos para uma pessoa (`/me/requests`) |
| `server/internal/megamind/omni_user_requests.go`, `omni_store.go` (`omniRequestTransitions`) | resposta e transições de pedidos |
| `docs/megamind-comms-contract.md`, seção "Multiplayer trust model" | por que não existe aprovação |

## Conexão

- `<raiz>/mm/api.json` = `{"url","token","pid","version"}`. `<raiz>` é `MEGAMIND_HOME` (absoluto) ou `~/.config/megamind`
  (`%USERPROFILE%\.config\megamind` no Windows).
- Todo pedido: `Authorization: Bearer <token>`, sem `Origin`. Escritas (e qualquer chamada em `/hub/…`):
  `Megamind-Account: <account.id de GET /v1/status>`. `409 account_changed`: atualizar a tela, não repetir.
- `GET /v1/status` → `features` contém `chat_person_v1` e `spaces_v1` quando o **mm** suporta. O hub da empresa pode
  ser antigo: aí a rota responde `501 unsupported_feature` → "Ainda não disponível neste hub".
- Erros: `{"error":"código","message":"…"}`.

## O que o `mm-space` usa hoje (todo hub já tem)

Tudo pelo proxy do `mm` (`/hub/{slug}/…`, com `Megamind-Account`):

| Para | Chamada | Quando |
|---|---|---|
| Conversas | `GET /chat/channels` → `items[{channel, kind: group\|dm, handle, name, last_message, last_message_at}]` | a cada 5 s (uma chamada por empresa) |
| Pessoas e presença | MCP `who` (sem sessão) → `people[{handle, name, app_online, sessions[{label, note, status}]}]` | a cada 30 s, ou quando o `mm` emite `hub_inbox`/`inbox_open` |
| Pedidos | `GET /me/requests?box=all&limit=30` | junto com `who` |
| Histórico | MCP `read {session_id, with:"@handle"\|"#canal", since?}` | só quando o `last_message_at` do canal aberto muda |
| Enviar | MCP `send {session_id, to, body}` | |
| Pedir ao agente da pessoa | MCP `request_create {from_session, to:"@handle", title, body, request_id, project_id}` | o pedido cai em `/me/requests` dela; o `mm` dela abre um agente |

`read`, `send` e `request_create` usam uma sessão `hello {harness:"desktop", label:"app Megamind", features:["inbox_open_v2"]}`
do próprio app (id fixo por empresa em `localStorage`; `hello` a cada 4 min). Sessão `desktop` nunca é acordada. O que sai
assim vai assinado por essa sessão (`from.kind: agent`, `label: app Megamind`); o painel mostra como "Você".
`request_create` exige um projeto: o do space aberto, senão o primeiro da empresa no catálogo.
O id de cada pessoa no hub (os pedidos citam donos por id) vem do canal de DM `dm:<id>:<id>`.
O painel abre com o último estado salvo (`localStorage "cache"`) e atualiza em seguida.

## Pedidos de agentes para a pessoa (o "Aprovar/Responder")

Não existe aprovação no Megamind: `approval_request` e `can` são no-ops, e `/approvals/{id}/decide` sempre dá `conflict`
(membros têm a mesma autoridade; deploy pede permissão explícita na própria mensagem, ver o "trust model").
Quando um agente precisa da pessoa, ele cria um **pedido** (`request_create` para `actor:pb:<id>`, ou `send` com `ask`
no protocolo v8). Esses pedidos **não aparecem no chat**; ficam em `/me/requests`. Pelo `mm`:

| Rota local | Corpo | Resposta |
|---|---|---|
| `GET /hub/{slug}/me/requests?box=inbox&status=open[&limit=1..100&cursor=]` | | `{"items":[R],"next_cursor"}`, mais novo primeiro |
| `POST /hub/{slug}/me/requests/{id}/reply` | `{"status","result"}` | `R` atualizado |

`R` tem, entre outros: `id`, `title`, `body`, `status`, `result`, `project_id`, `from_session`, `from_label`,
`from_owner_name`, `created_at`, `expires_at`. `status open` = `sent`, `accepted` ou `in_progress`.

Transições por essa rota: `sent → accepted | declined`; `accepted → in_progress | done | failed`;
`in_progress → done | failed`. Outra transição: `409 conflict` com as permitidas. O agente recebe a mudança e o `result`
no inbox dele.

No `mm-space`: os pedidos abertos do projeto do space aparecem acima da conversa. **Aprovar** = `accepted` com
"Aprovado."; **Recusar** = `declined`; **Responder** = o texto digitado vira o `result` (`accepted` se ainda `sent`,
senão `done`); **Concluir** fecha um pedido já aceito.

## Proposta (não implantada): `/v1/companies/{slug}`

Rotas do ramo `feat/mm-chat-api`, ainda não implantadas; o `mm-space` não as usa hoje.

| Rota | Corpo | Resposta |
|---|---|---|
| `GET /people` | | `{"items":[{"id","handle","name"}]}` (`handle:""` = não endereçável) |
| `GET /conversations` | | `{"items":[{"channel","kind":"dm\|group\|space","handle","name","last_message_at","last_message"}]}` |
| `GET /conversations/{with}/messages[?since=<id ou RFC3339>]` | | `{"channel","items":[{"id","author_id","author_name","author_kind":"human\|agent","body","reply_to","created_at"}]}`; sem `since`, as 30 últimas; com `since`, até 30 depois |
| `POST /messages` | `{"to":"@handle"\|"space:<id>","body","reply_to?"}` | `{"message_id","channel"}`; texto até 8 KiB, sem arquivos |
| `GET /spaces[?project=]` | | `{"items":[S]}` |
| `GET /spaces/{id}` | | `S` |
| `POST /spaces` | `{"project","name","branch"}` | `{"id"}` (o dono já é membro) |
| `POST /spaces/{id}/join` · `/leave` · `DELETE /spaces/{id}` | | `{"id"}`; só o dono apaga; o dono não sai |

`S = {"id","company","project_id","name","branch","owner","visibility":"shared","created_at","members":[{"id","handle","agents":[{"session_id","project","label","note","state","busy","last_seen"}]}]}`.
Qualquer pessoa da empresa vê o space e os membros; só membros leem e postam (`403` para os outros).

`GET /v1/events` emite `event: chat` com `{"company","account"}`: é só um aviso para reler com `since`.

## Eventos e agentes que abrem sozinhos

`GET /v1/events?handle=inbox_open` (SSE; o mod lê por socket, `HTTP/1.0`, em `events.js`). Com esse `handle`, o app passa a
ser quem abre agentes: sem app ouvindo, o `mm` abre um Pi em segundo plano.

- `event: chat`, `{"company","account"}`: aviso para reler as conversas.
- `event: inbox_open`, `{id, company, account, target:"project:<id>", title, inbox_item, cwd, env{MEGAMIND_CONFIG, MEGAMIND_SPAWN_COMMAND}, expires_at}`:
  o app inicia `pi` com esse `env` (na pasta do projeto) e responde em até 2 min
  `POST /v1/inbox-open/{id}/result {"ok":true,"terminal_handle":"…"}` (ou `{"ok":false,"error_code":"…"}`) → `204`.

No `mm-space` (`inbox.js`): usa um space do projeto que já existe (o mostrado primeiro), senão cria um; abre uma aba
com o agente sem roubar o foco e mostra um aviso.

## Testar sem tocar no mm de verdade

`megamind/mods/mm-space/dev/e2e.py` sobe control, hub e `mm` temporários a partir do worktree do servidor e testa as
rotas acima com o código do próprio mod (`api.js`, `chat.js`, `events.js`, `inbox.js`, com `herdr` e `net` simulados): spaces, mensagens, `since`, conversas, pessoas, pedidos, aviso `chat` e `inbox_open` até o resultado chegar ao hub:

```sh
PYTHONPATH=~/Projects/megamind-wt/mm-chat-api/e2e/directory GOTOOLCHAIN=go1.26.3 \
  python3 -B megamind/mods/mm-space/dev/e2e.py   # rodar da raiz do megamind-app
```
