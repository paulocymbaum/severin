---
name: vscode-extension
description: Desenvolvimento na extensão VS Code do Severin (apps/vscode) — codegen de protos, build do webview e do bundle, níveis de teste (unit/integration/e2e) e armadilhas de ambiente Linux. Use ao mudar apps/vscode/**, ao editar .proto, ao construir/empacotar a extensão ou ao rodar seus testes.
allowed-tools: Read, Bash
---

# Extensão VS Code (`apps/vscode`, pacote `severin`)

## Codegen (pré-requisito)

`bun run protos` (a partir de `apps/vscode`) regenera `src/generated/*` e o client grpc do webview. Já roda dentro de `dev`, `build:webview` e `check-types` — rode à mão só se editar `.proto` sem build completo. `src/generated/**` é gerado (fora dos gates); nunca edite à mão.

## Build

```sh
bun run build:webview   # webview UI (~15 s)
bun esbuild.mjs         # bundle da extensão (dist/extension.js)
bun run package         # build de produção completo
```

## Testes (do mais leve ao mais pesado)

1. `bun run test:unit` — bun-based, ~984 testes, sem host do VS Code. **Este é o gate de rotina.**
2. `bun run test:integration` — `@vscode/test-electron`; baixa build do VS Code; exige libs GUI (`libnss3`, `libatk*`, `libgbm1`, `xvfb`…).
3. `bun run test:e2e` — Playwright contra extension host real. Pesado; rode ao concluir entrega que mexe em fluxo de UI.

## Armadilhas

- Linux/container: `code --no-sandbox` (obrigatório) e `--user-data-dir` próprio.
- ripgrep bundled: `bun run download-ripgrep` (binários em `apps/vscode/bin/`) — não commite binários novos sem necessidade.
- Teste `state-keys.test.ts` (`shared/storage/__tests__`) declara-se AUTO-GENERADO — fora dos gates; regenere pela rotina que o produz.
- Webview vive em `apps/vscode/webview-ui` (workspace próprio): mude UI lá e rebuild o webview para o bundle pegar.
