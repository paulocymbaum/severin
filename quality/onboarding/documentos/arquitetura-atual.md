# Arquitetura atual — Severin [RASCUNHO — validar com o dono]

Monorepo Bun 1.4.2 (runtime Node >=22), TypeScript, Biome, husky+lint-staged, CI GH Actions herdado do upstream.

## Camadas (fonte: sdk/ARCHITECTURE.md)

```mermaid
flowchart LR
  shared["@cline/shared"] --> llms["@cline/llms"]
  llms --> agents["@cline/agents"]
  agents --> core["@cline/core"]
  core --> apps["apps: cli · vscode · cline-hub · examples"]
```

- **shared**: contratos, schemas, paths, hook engine, remote-config.
- **llms**: providers, catálogo de modelos, gateway, handlers (arquivos gerados: `providers.generated.ts`, `catalog.generated.ts`).
- **agents**: loop stateless, tools, streaming, hooks/extensions.
- **core**: orquestração stateful — session, storage, config watching, plugins, telemetry, hub daemon (`src/hub/`), boundaries `RuntimeHost` / `Settings Mutation` / `AgendaTaskManagerApi`.
- **ui**: componentes compartilhados.
- **apps**: CLI (`apps/cli` + hub daemon), extensão VS Code (`apps/vscode`, webview próprio, codegen protos), desktop Tauri (`apps/examples/desktop-app`).

## Qualidade

Testes por pacote (`bun -F <pkg> test`; vitest em casos pontuais; e2e Playwright/@vscode-test-electron/tuistory). Gates do harness: fronteiras de camada, ratchet de tamanho/complexidade, supressões, sintaxe, tsc por pacote tocado.

## Detalhe completo

`sdk/ARCHITECTURE.md` é a fonte normativa; `sdk/DOC.md` referencia APIs. Este rascunho só orienta agentes.
