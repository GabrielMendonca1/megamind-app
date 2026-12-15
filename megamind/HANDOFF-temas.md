# Handoff · temas → layout do Megamind

Base: Desktop 0.2.1 (`79ca098`). Branch local `ux/selected-themes`. Não instalado nem publicado.

## Decisões do Gabriel

- **Núcleo** é a marca definitiva neste fluxo. Manter `defaults/mods/sheet-side/megamind.svg`, 21 px transparentes na busca, cor `colors.megamind` ou `foreground`. Sem mudança no ícone do Dock.
- Favoritos confirmados: **White Paper, Dune, Lilac e Sakura** (claros); **Deep Black e Carbon** (escuros). Não escolher o tema ativo pelo usuário. Preservar Aurora e Iris.
- **Projetos fica à esquerda**. Atalho **MM Projects** no chat para buscar projetos atribuídos por empresa e as pastas pessoais. Reusar a criação de space. A disposição final ainda não foi aprovada.

## Implementado · d073bf2

`defaults/themes/mm-*.json` é a fonte. White Paper mantém o terminal branco puro; Deep Black, preto puro. Dune separa papel e areia com cobre. Lilac e Sakura usam texto violeta e ameixa escuros; Carbon usa grafite e âmbar. Os seis têm cores de estado e 16 cores ANSI. Settings → Look → Theme ganhou espaço para os nomes longos. Somente a cópia original de Dune, idêntica a `src/settings/shipped/mm-dune-0.2.1.json`, é atualizada; edições locais e a escolha atual são preservadas. Não trocar esse arquivo histórico pelo novo.

## Prévia · 15907a6

Abrir [mm-six.html](prototypes/mm-six.html) diretamente no navegador. **Antes / Refinado** compara as paletas no mesmo desenho, não duas versões do layout. A página inclui as paletas da época da revisão e funciona offline. Para teste na 0.2.1, **Baixar JSON** e importar em Settings → Look → Theme → Import JSON…; o sufixo `-refinado` evita colisão com os originais. Esses arquivos são cópias pessoais, não atualizadas pelo instalador.

O HTML não usa o `mm` e não envia mensagens. ARCA, Omni, pessoas e diretórios são exemplos. Clique em MM Projects, filtre ou digite um nome e pressione Enter. A prévia mostra o encaminhamento a New space, sem criar pastas. O botão de chat recolhe o painel e For you mostra a lista. Não há mudança de layout, de mods de chat ou de projetos em produção.

## Próximo passo · depois da escolha do layout

1. Confirmar se o pop-up sobre o chat é a opção desejada e revisar a largura na faixa de 240–480 px. O layout principal hoje parte de 268 px na esquerda e 300 px no chat. A prévia usa 258 e 343 px para comparar; não substituir dimensões salvas.
2. Trabalhar em `megamind/mods/mm-projects`, `mm-space`, `mm-space-toggle` e `mm-new-space` conforme necessário. Conferir a origem da atribuição antes de filtrar. Um catálogo da empresa não prova atribuição individual. Usar o catálogo da conta atual e pastas pessoais locais, sem misturar dados entre contas. Não duplicar o fluxo de clonagem nem presumir uma nova API.
3. Preservar rascunhos, conversa ativa, solicitações, For you, compartilhamento e Auto-reply. Testar busca vazia, troca de conta, empresa sem conexão, teclado/Esc, retorno ao chat e Personal → Add folder. Sincronizar mods só na worktree isolada. Não apontar `scripts/megamind-dev` ao perfil real.

## Validação

- `bun test scripts/{settings,theme-import,palette}.test.ts`: 64 passaram. Testes para contraste de texto, ações, estados, marca, seleção e cores ANSI de primeiro plano; ANSI 0 reservado também para fundo.
- Com Zig 0.16.0 e submódulo Ghostty inicializado: `cargo test --locked -p herdr-app -- theme herdr_sidebar_renders_its_lists_and_menus settings_sections_and_updates` (10 passaram; usar `HERDR_APP_HOME` temporário).
- `scripts/megamind-sync --check` sem divergência. Chromium sem janela: seis downloads comparados com os JSON, filtro de projetos, Personal, alternância e composição no chat. Antes de publicar, validar visualmente o seletor e as seis paletas no aplicativo empacotado em perfis de teste Mac/Windows.
