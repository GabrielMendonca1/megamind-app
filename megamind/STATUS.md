# Megamind no app: estado

O que a camada Megamind (mods em `megamind/mods/`) já faz, o que falta e quem está fazendo.

## Princípio

O `mm` faz o login no Megamind e guarda as credenciais. Os mods de onboarding, projetos, spaces e chat usam apenas a API local do `mm`, com as credenciais que ele fornece. Nenhum mod guarda tokens nem implementa login próprio.

A customização do Megamind fica nos mods. Fora deles, o app acompanha o upstream do Herdr para continuar recebendo atualizações.

## Pronto

- `mm-projects`: seção Projetos entre Spaces e Agents, com o ícone de cada empresa vindo do GitHub e o status dos agentes por projeto. Clicar num projeto abre o diálogo de novo space. Publica o catálogo em `shared("mm.catalog")`.
- `mm-new-space`: o diálogo "Novo space" (nome, projeto, branch, quem vê). A branch padrão é `main`, que usa a própria pasta do projeto. Outra branch cria um worktree. O + de Spaces também abre esse diálogo.
- `mm-space`: o painel da direita com o space, o projeto e a branch. Na seção "No space" ficam as pessoas do space no hub e os agentes de cada uma (os seus vêm do app). A Conversa mostra o chat do space ou uma conversa direta (@pessoa), com caixa de envio, resposta e Aprovar/Responder para mensagens de agente que pedem aprovação. Também dá para publicar o space no hub, entrar, sair e excluir. Usa as rotas `/v1/companies/{slug}/people|conversations|messages|spaces` do `mm` local, atualiza a cada 5 s e mostra "Ainda não disponível neste hub." quando falta `chat_person_v1`/`spaces_v1` ou o hub responde 501. O `api.json` vem de `MEGAMIND_HOME` ou de `~/.config/megamind`, como no `mm`, também no Windows. `mm-new-space` registra no hub os spaces compartilhados (o id fica em `shared("mm.spaces")`).
- `mm-space-toggle`: o botão do painel da direita, no fim da barra de abas.

## Fazendo

- **`mm-onboard` pronto para um sócio novo** (sessão própria). Depois do login:
  1. lê as empresas da conta (`/v1/companies`) e os projetos de cada uma;
  2. procura cada projeto neste computador (o `mm` já tem o plano de onboarding: `/v1/onboard/scan-roots`, `/v1/onboard/plan`, `/v1/onboard/apply`);
  3. clona o que falta, com a confirmação da pessoa, numa pasta padrão;
  4. registra a pasta de cada projeto no `mm`.

  Com isso, todo projeto do catálogo tem pasta, e o diálogo de novo space pode abrir em `main` sem perguntar mais nada. Precisa funcionar no Windows (a maioria dos sócios): sem caminhos fixos como `~/.config/megamind`.
- **Hub: chat como pessoa e spaces compartilhados** (agente em segundo plano no repositório `megamind`, branch `feat/mm-chat-api`, relatório em `REPORT-mm-chat.md`). Precisa de deploy nos hubs antes de funcionar para os outros.

## Falta

- Chat e spaces no hub: fazer deploy de `feat/mm-chat-api` em cada empresa (até lá, o painel mostra "Ainda não disponível neste hub"). O aviso SSE `chat` de `/v1/events` ainda não é usado; o painel consulta a cada 5 s.
- O caminho do `mm` no Windows nos mods (hoje é `~/.config/megamind/mm/api.json`).
- Updater apontando para o feed próprio, `release.yml`, assinatura no Mac, build no Windows, instalador.
