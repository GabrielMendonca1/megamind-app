# Megamind App — fork fino do Herdr

Este repositório é um fork de [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) (Apache-2.0).
O objetivo é seguir o upstream de perto e customizar o mínimo.

## Regras

1. **Mod primeiro.** Tudo que der para fazer como layout ou mod vai em `megamind/` (pacote instalado em
   `~/.config/herdr-app`), não no código do app.
2. **`defaults/` em segundo.** Telas do próprio app (welcome, settings, palette) só mudam em `defaults/frame/`
   quando um mod não alcança.
3. **Rust por último.** `src/`, `crates/` e `vendor/` ficam iguais ao upstream. Exceções: marca (nome, ícone,
   bundle id) e endereço do feed de atualização. Toda exceção é listada abaixo.
4. **Sincronizar toda semana.** O workflow `upstream-sync` abre um PR com o merge de `upstream/master`.
   Conflito fora das exceções abaixo significa que a regra 3 foi quebrada.

## Exceções ao upstream

| Arquivo | Por quê |
|---|---|
| `FORK.md`, `.github/workflows/upstream-sync.yml` | este fork |
