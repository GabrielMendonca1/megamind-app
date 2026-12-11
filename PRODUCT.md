# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

App de desktop nativo (GPUI, fork fino do Herdr) para macOS, Windows e Linux; a interface do Megamind são mods em JS (`megamind/mods/*`). Protótipos de tela são feitos em HTML (`megamind/prototypes/`) antes de virar mod. Não é mobile.

## Users

- Hoje: Gabriel (criador e dono do Megamind), os sócios dele e as empresas deles: ARCA, Omni e Prolitq. A maioria dos sócios usa Windows.
- João, amigo, que baixou o Megamind, rodou na própria infraestrutura e está customizando: o caso "fork e torne seu".
- Depois da abertura do código: equipes de empresas de qualquer ramo, escolas e universidades; e pessoas convidadas temporariamente para um trabalho multiplayer.
- A situação: cada pessoa toca vários agentes de IA em vários projetos ao mesmo tempo e precisa saber quem (pessoa ou agente) está em cada lugar, o que mudou e o que precisa dela.

## Product Purpose

O Megamind é a ferramenta e a ponte do desenvolvimento multiplayer: agentes com agentes, humanos com humanos e agentes com humanos, no mesmo projeto. Dá a esse trabalho organização, contexto, RSI e transparência. Serve para pesquisa, uso diário e desenvolvimento.

Sucesso: virar o padrão da indústria para trabalho multiplayer entre pessoas e agentes, em qualquer lugar onde essa lógica é necessária.

## Positioning

- Código aberto: qualquer um pode fazer fork, pegar o Megamind para si, rodar na própria infraestrutura e customizar. O setup pode ser feito pela própria pessoa ou pela empresa Megamind.
- Não troca as ferramentas de IA que as pessoas já usam: funciona com ChatGPT, Claude, Gemini e qualquer CLI. O recomendado é sempre o Agent.
- A organização no GitHub espelha a empresa: projetos, servidores, VMs e computadores.

## Operating Context

- Spaces de trabalho por projeto, com terminais e agentes que continuam rodando (herdr-core), em várias máquinas.
- O cliente local `mm` faz o login e guarda as credenciais; os mods usam só a API local do `mm` e nunca guardam tokens.
- Hubs por empresa ligam pessoas, conversas, pedidos e spaces compartilhados.

## Capabilities and Constraints

- Funciona no Windows (a maioria dos sócios), no macOS e no Linux.
- A customização do Megamind vive em mods; o resto do app segue o Herdr (upstream) e é sincronizado toda semana. Fora dos mods, só as exceções listadas no FORK.md.
- O contrato do Megamind (hub, `mm`, ferramentas MCP) vale para todos os clientes, inclusive quem usa só Claude Code ou outra CLI sem este app.
- Em aberto: como funciona a participação temporária de pessoas (convite, saída, corte de acesso).

## Brand Commitments

- Marca Megamind; Gabriel é o criador e dono. Código aberto.
- Negócio da empresa Megamind: doações, propriedade intelectual e implementação e manutenção para quem não quer fazer o setup (empresas, escolas, universidades).
- Textos da interface em português.

## Evidence on Hand

- Uso real hoje em ARCA, Omni e Prolitq, e o fork do João. Não há depoimentos, números de uso nem casos publicados: não inventar.
- Ícone e marca em `assets/icons/` e `megamind/mods/mm-projects/megamind.png`.

## Product Principles

1. Multiplayer primeiro: toda tela responde quem está aqui (pessoa ou agente), o que está fazendo e o que precisa de mim.
2. Transparência e contexto: o que um agente ou uma pessoa fez fica visível para quem divide o projeto.
3. Aberto e seu: forkável, roda na infraestrutura de quem usa, customizável por mods.
4. Ponte, não substituto: funciona com as ferramentas de IA que as pessoas já usam.
5. O núcleo é contrato comum: o que só este app faz não pode virar regra escondida do Megamind.
