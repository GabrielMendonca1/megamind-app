# Megamind no app: estado

O que a camada Megamind (mods em `megamind/mods/`) já faz, o que falta e quem está fazendo.

## Princípio

O `mm` faz o login no Megamind e guarda as credenciais. Os mods de onboarding, projetos, spaces e chat usam apenas a API local do `mm`, com as credenciais que ele fornece. Nenhum mod guarda tokens nem implementa login próprio.

A customização do Megamind fica nos mods. Fora deles, o app acompanha o upstream do Herdr para continuar recebendo atualizações.

## Pronto

- `mm-projects`: seção Projetos entre Spaces e Agents, com o ícone de cada empresa vindo do GitHub e o status dos agentes por projeto. Clicar num projeto abre o diálogo de novo space. Publica o catálogo em `shared("mm.catalog")`.
- `mm-new-space`: o diálogo "Novo space" (nome, projeto, branch, quem vê). A branch padrão é `main`, que usa a própria pasta do projeto. Outra branch cria um worktree. O + de Spaces também abre esse diálogo.
- `mm-space`: o painel da direita com o space, o projeto, a branch, Compartilhado/Só eu e os seus agentes no space.
- `mm-space-toggle`: o botão do painel da direita, no fim da barra de abas.

## Fazendo

- **`mm-onboard` pronto para um sócio novo** (sessão própria). Depois do login:
  1. lê as empresas da conta (`/v1/companies`) e os projetos de cada uma;
  2. procura cada projeto neste computador (o `mm` já tem o plano de onboarding: `/v1/onboard/scan-roots`, `/v1/onboard/plan`, `/v1/onboard/apply`);
  3. clona o que falta, com a confirmação da pessoa, numa pasta padrão;
  4. registra a pasta de cada projeto no `mm`.

  Com isso, todo projeto do catálogo tem pasta, e o diálogo de novo space pode abrir em `main` sem perguntar mais nada. Precisa funcionar no Windows (a maioria dos sócios): sem caminhos fixos como `~/.config/megamind`.
- **Chat no painel da direita** (sessão própria): a conversa do space e as conversas com pessoas, usando as rotas do `mm` local.
- **Hub: chat como pessoa e spaces compartilhados** (agente em segundo plano no repositório `megamind`, branch `feat/mm-chat-api`, relatório em `REPORT-mm-chat.md`). Precisa de deploy nos hubs antes de funcionar para os outros.

## Falta

- Mostrar as outras pessoas do space e os agentes delas (depende do hub).
- O caminho do `mm` no Windows nos mods (hoje é `~/.config/megamind/mm/api.json`).
- Updater apontando para o feed próprio, `release.yml`, assinatura no Mac, build no Windows, instalador.
