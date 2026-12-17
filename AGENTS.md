# Megamind Desktop

Este é o repositório `GabrielMendonca1/megamind-app` (`origin`), um fork do
[Herdr](https://github.com/herdrdev/herdr-app) (`upstream`). O Desktop é um
cliente GPUI nativo do [herdr-core](https://github.com/herdrdev/herdr-core).
O pacote Rust ainda se chama `herdr-app`. Preserve os nomes internos, caminhos
instalados e dados existentes ao mudar a marca ou a interface.

Leia `FORK.md` antes de editar e `AGENTS.local.md` se existir. Este arquivo
orienta quem desenvolve o Desktop. `defaults/AGENTS.md` é o guia distribuído
aos usuários, não a política de contribuição deste repositório.

## Quem decide e onde trabalhar

- **Megamind Desktop:** Gabriel (`GabrielMendonca1`) é o responsável pelo fork.
  A aprovação de PRs, mudanças incompatíveis e publicações do Megamind cabe a
  Gabriel. Aprovar uma mudança de código não significa autorizar uma publicação.
- **Herdr:** Can (`ogulcancelik`) mantém o projeto original. Para contribuições
  ao Herdr ou mudanças solicitadas ao `herdr-core`, siga as regras do upstream
  e discuta a proposta com Can antes de implementar.
- Trabalhe em uma branch. Abra o PR para `master` **no fork**. Confira o destino
  com `git remote -v` e use `gh ... --repo GabrielMendonca1/megamind-app`:
  a CLI pode escolher o upstream por padrão. Aguarde CI verde e aprovação.
  Merge por squash. Commits convencionais, em minúsculas, uma linha, sem
  coautoria de IA.
- Para sincronizar o Herdr, use `git fetch --no-tags upstream master`. Não
  misture tags dos dois produtos. O workflow `upstream-sync` propõe o merge
  semanal. Ao resolver conflitos, preserve as diferenças registradas em `FORK.md`.

## Onde implementar

1. **Mods e layouts primeiro.** Edite os mods em `megamind/mods/`. Rode
   `scripts/megamind-sync` e versione também as cópias em `defaults/mods/`.
   Não edite as cópias `mm-*` diretamente. Confira com `scripts/megamind-sync --check`.
2. **Interface embutida em segundo lugar.** Use `defaults/frame/` para telas
   que um mod não alcança, como Settings, Welcome e a paleta. Os layouts
   distribuídos ficam em `defaults/layouts/`.
3. **Rust por último.** Mantenha `src/`, `crates/` e `vendor/` próximos do
   upstream. Discuta novas exceções com o responsável pelo fork e registre
   arquivo e motivo em `FORK.md`.

Antes de ampliar o núcleo (modelo, documentos de layout por máquina, comandos
ou APIs compartilhadas), responda:

- O próprio app age com base nisso, além de mudar a aparência?
- Só o app consegue observar o evento, por exemplo quando nenhum mod está ativo?
- É impossível implementar corretamente em mods, mesmo com cuidado?

Se todas as respostas forem não, use mods e o armazenamento deles, mesmo que
isso exija alguma repetição. Caso contrário, apresente as respostas e aguarde
aprovação antes de ampliar o núcleo.

## Compatibilidade e documentação

- Preserve versões já lançadas e dados instalados. Discuta alterações de
  comportamento documentado e remoção de código de compatibilidade antes de agir.
- A API de mods (`gpui-kit.d.ts` e `defaults/herdr.d.ts`) é controlada por
  `api/` e `api/released/`. Após adições, rode `just api-update` e inclua as
  declarações no PR. Uma quebra no teste de compatibilidade TypeScript exige
  aprovação explícita antes de `just api-bless`. Não use esse comando para
  simplesmente eliminar uma falha de CI.
- `herdr-app --skill` imprime `src/SKILL.md`. Atualize-o ao mudar o comportamento
  visível aos agentes. Mudanças de comandos, configurações, layouts, mods ou
  arquivos acessíveis ao usuário atualizam `defaults/AGENTS.md` no mesmo commit.
  Esse guia é gravado em `~/.config/herdr-app` a cada início. Mantenha regras e
  exemplos curtos; a API completa fica nos `.d.ts` gerados. `cargo test` verifica
  se todos os comandos e chaves de `settings.json` são mencionados.
- `defaults/` é embutido no app. Ao iniciar, os mods e layouts distribuídos são
  repostos e as edições pessoais são movidas para cópias. Escolhas feitas por
  cliques são guardadas separadamente. O app instala `keys.json` quando falta,
  usando `keys.macos.json` no Mac. Só atualiza originais idênticos byte a byte,
  nunca arquivos editados. Guarde os originais em `src/keys/shipped/` ao mudar
  os atalhos padrão.

## Build e testes

Use `just build`, `just test` ou `just check`. Para mudanças nos mods Megamind,
rode também as verificações de `FORK.md` com Node 22.15+ e dados de teste:

```sh
scripts/megamind-sync --check
node --import ./megamind/mods/mm-space/dev/shims.mjs scripts/megamind-regression.mjs
node --test megamind/mods/mm-projects/dev/recovery.test.mjs
node --import ./megamind/mods/mm-onboard/dev/shims.mjs --test megamind/mods/mm-projects/dev/team-spaces.test.mjs
```

- **Nunca pare, sinalize ou reinicie o app ou o core de outra pessoa.** Use
  `HERDR_APP_HOME` temporário e uma sessão de core isolada. Para testes com
  `mm`, isole também `MEGAMIND_HOME`. Não use logins reais nem leia credenciais
  de provedores em mods. Não rode `target/*/herdr-app` sem argumentos no perfil
  real: isso pode abrir outra janela na sessão do usuário.
- No Linux, teste UI com `scripts/sandbox up`. Use `do <comando> [json]`,
  `status`, `shot`, `move|click|drag`, `type`, `key <keysym> [Control_L ...]`,
  `hc ...` e `restart` no sandbox. Ele usa seu próprio core, perfil e display
  Weston + Xwayland em `/var/tmp/herdr-app-sandbox`. Nunca simule entrada no
  display real. Termine com `scripts/sandbox down`.
- Separe por sistema operacional só o que realmente difere. Para uma linha,
  use `cfg!(windows)` junto ao caso especial e explique o motivo. Para mais,
  isole a diferença em um módulo pequeno. Teste no sistema afetado e mantenha
  os outros cobertos. Compilação cruzada não substitui testes no macOS e Windows.
- `just install` altera a instalação local, não publica uma atualização.
  No Mac, siga os limites de substituição em `FORK.md`. No Windows, o destino
  é `%LOCALAPPDATA%\Programs\herdr-app` e o atalho é Megamind. Peça ao usuário
  que saia e reabra o app. As receitas usam PowerShell por padrão; para pwsh,
  use `just --shell pwsh --shell-arg -Command <receita>`.

## Publicação do Megamind Desktop

O Desktop tem versão SemVer própria, independente de Herdr, `mm` e Agent.
Não renumere versões publicadas. Antes de publicar:

1. Confirme a aprovação da versão e do commit por Gabriel. Confira o PR em
   `master`, o CI, `Cargo.toml`, `Cargo.lock` e a primeira seção de `CHANGELOG.md`.
2. Rode `just api-bless` antes da tag para avançar a versão publicada da API.
   Revise e versione as mudanças. Rode `just pre-release`: `api/released/`
   precisa estar em dia com `api/`.
3. Confira a tag com `just release-tag` e valide a versão e o changelog com
   `scripts/release-tag vX.Y.Z`. Esses comandos não publicam. Use o título
   `Megamind Desktop vX.Y.Z`, sem o `v` no número do changelog e do feed.
4. O envio de uma tag estável `vX.Y.Z` dispara `.github/workflows/release.yml`.
   O job `publish` exige `github.triggering_actor == 'GabrielMendonca1'`.
   Um push em `master` ou `workflow_dispatch` não publica. Não reutilize tags
   antigas nem reexecute publicações anteriores para atualizar o feed.
5. Confira o job `publish`, os artefatos de macOS e Windows e a versão em
   `https://megamind.ogtecnologia.com.br/app-releases/app/latest.json` antes
   de avisar que a atualização está disponível. CI verde não é publicação.

### Notas de atualização

Escreva `## [x.y.z] - YYYY-MM-DD` com `### New` e/ou `### Fixed` na hora da
release, a partir dos commits desde a última tag. Uma linha por mudança que o
usuário percebe, com número do PR ou issue e `thanks @nome` para contribuições.
Omita detalhes internos e correções de problemas que nunca foram publicados.

- `<!-- spotlight -->` logo abaixo do título da versão abre What's New uma vez,
  inclusive para quem pulou versões. Restrinja com `<!-- spotlight macos -->`
  ou `<!-- spotlight macos linux -->`. As demais plataformas continuam com o
  aviso normal e acesso manual às notas. Sem plataformas, vale para todas.
- `<!-- only windows -->` na linha imediatamente após um item limita o item e
  sua mídia às plataformas indicadas. Coloque a mídia abaixo do marcador. Aceita
  a mesma lista de `spotlight` e vale também em Settings → Updates.
- Preserve os marcadores. A publicação envia `CHANGELOG.md` sem alterações para
  `app/X.Y.Z/changelog.md` no feed do Megamind. `just notes-check X.Y.Z`
  verifica a mídia sem reescrever as notas (versão sem `v`).
