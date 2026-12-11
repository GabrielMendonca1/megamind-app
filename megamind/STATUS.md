# Megamind no app: estado

O que a camada Megamind (mods em `megamind/mods/`) já faz, o que falta e quem está fazendo.

## Princípio

O `mm` faz o login no Megamind e guarda as credenciais. Os mods de onboarding, projetos, spaces e chat usam apenas a API local do `mm`, com as credenciais que ele fornece. Nenhum mod guarda tokens nem implementa login próprio.

A customização do Megamind fica nos mods. Fora deles, o app acompanha o upstream do Herdr para continuar recebendo atualizações.

## Pronto

- `mm-projects`: seção Projetos entre Spaces e Agents, com o ícone de cada empresa vindo do GitHub e o status dos agentes por projeto. Clicar num projeto abre o diálogo de novo space. Publica o catálogo em `shared("mm.catalog")`.
- `mm-new-space`: o diálogo "Novo space" (nome, projeto, branch, quem vê). A branch padrão é `main`, que usa a própria pasta do projeto. Outra branch cria um worktree. O + de Spaces também abre esse diálogo.
- `mm-space`: o painel da direita com o space, o projeto e a branch. Na seção "No space" ficam as pessoas do space no hub e os agentes de cada uma (os seus vêm do app). A Conversa mostra o chat do space ou uma conversa direta (@pessoa), com caixa de envio. Pedidos abertos de agentes para você no projeto (`/me/requests`) aparecem com Aprovar/Recusar/Responder. Também dá para publicar o space no hub, entrar, sair e excluir. Contrato em `megamind/wiki/contrato-hub.md`. Usa as rotas `/v1/companies/{slug}/people|conversations|messages|spaces` do `mm` local, atualiza a cada 5 s e mostra "Ainda não disponível neste hub." quando falta `chat_person_v1`/`spaces_v1` ou o hub responde 501. O `api.json` vem de `MEGAMIND_HOME` ou de `~/.config/megamind`, como no `mm`, também no Windows. `mm-new-space` registra no hub os spaces compartilhados (o id fica em `shared("mm.spaces")`).
- `mm-onboard`: depois do login, mostra os projetos das empresas da conta encontrados neste computador (busca do `mm` em `dry_run`). A pessoa marca as pastas a registrar e os clones a fazer na pasta padrão de cada empresa; após a confirmação, o `mm` gera o plano, clona e registra. Nenhuma pasta é movida. O `api.json` segue `MEGAMIND_HOME` ou `~/.config/megamind`, com os separadores do sistema (Windows incluído).
- `mm-projects`: clicar em "Projetos" recolhe a seção (o bloco encolhe até o título e lembra a escolha). O ícone de pasta ao lado das empresas mostra os projetos **pessoais**: pastas deste computador fora das empresas, guardadas em `data/mm-personal.json` do app ("Adicionar pasta…").
- `mm-new-space`: lembra o último projeto e a opção Compartilhado/Só eu. "Outra pasta neste computador…" cria um space em qualquer pasta, que vira projeto pessoal; pasta sem git abre o space ali mesmo.
- `mm-space-toggle`: o botão do painel da direita, no fim da barra de abas.

## Fazendo

- **Hub: chat como pessoa e spaces compartilhados** (agente em segundo plano no repositório `megamind`, branch `feat/mm-chat-api`, relatório em `REPORT-mm-chat.md`). Precisa de deploy nos hubs antes de funcionar para os outros.

## Falta

- Chat e spaces no hub: fazer deploy de `feat/mm-chat-api` em cada empresa (até lá, o painel mostra "Ainda não disponível neste hub"). O aviso SSE `chat` de `/v1/events` ainda não é usado; o painel consulta a cada 5 s.
- Updater apontando para o feed próprio, `release.yml`, assinatura no Mac, build no Windows, instalador.
