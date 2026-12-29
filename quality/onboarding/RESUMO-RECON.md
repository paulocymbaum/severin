# RESUMO-RECON — severin

Data: 2026-12-29 · Harness v2.1.0 · host: OpenCode · branch atual: `main` (trunk)

## 1. Stacks e toolchains

| Stack | Evidência | Comando canônico |
|---|---|---|
| Bun monorepo 1.4.2 / Node >=22 | `package.json` (`engines`, `workspaces`) | `bun run build:sdk`, `bun run types` |
| TypeScript (SDK + apps) | `sdk/packages/*`, `apps/*`, `tsconfig.*` | `bun -F @cline/<pkg> test` |
| Biome 2.4.5 (lint+format) | `package.json` scripts, `biome.json`, `apps/biome.json` | `bun biome check …` |
| Bun test (unit) | scripts `test`/`test:unit` por pacote | `bun -F @cline/core test:unit` |
| Vitest (casos específicos) | `sdk/packages/core` (cron), `apps/examples/desktop-app` (chat-ui) | `bunx vitest run …` |
| Husky + lint-staged | `package.json` (`prepare`, `lint-staged`) | hook de commit |
| Tauri/Rust (desktop opcional) | `apps/examples/desktop-app` | `bun run typecheck` (Rust só p/ build nativo) |
| npm separado (evals) | `evals/package.json` + `package-lock.json` | fora do workspace Bun |

## 2. Monorepo — sim

Workspaces: `sdk/packages/{shared,llms,agents,core,ui,sdk}`, `apps/{cli,vscode,cline-hub,examples,vscode-rollout}`, webviews. Entrypoints: CLI (`apps/cli`), extensão VS Code (`apps/vscode`), hub daemon (`apps/cline-hub`), desktop Tauri (`apps/examples/desktop-app`).

## 3. Camadas documentadas (sdk/ARCHITECTURE.md + sdk/AGENTS.md)

`shared → llms → agents → core → host apps` (direção única; `agents` stateless; `core` stateful + hub em `src/hub/`; apps têm UX/host). Boundaries nomeados: `RuntimeHost`, `Settings Mutation Boundary`, `AgendaTaskManagerApi`, superfície publicável do SDK.

## 4. Qualidade existente

- CI GH Actions: `sdk-test.yml`, `ext-vscode-test.yml`, `desktop-test.yml`, e2e (`ext-vscode-test-e2e.yml`), publishes por canal.
- Lint/type gates locais: `bun run check` (biome + build:sdk + typecheck + check-publish); lint-staged no commit.
- Harness: tier rápido APROVADO (562 aprovações, hash 7774fe2dd233) sobre o seed.

## 5. Sinais de risco

- `node_modules` ausente (`bun install` ainda não rodou) — testes não executáveis agora (fail-open: registrado, não bloqueia).
- Arquivos gerados fora de `generatedGlobs`: `providers.generated.ts`, `catalog.generated.ts`; `apps/vscode/src/generated` não existe (pré-requisito de build); doctor já sugeriu `apps/vscode/src/shared/storage/__tests__/*.ts`.
- Arquivos grandes (>1k linhas): `agent-runtime.ts`, `sqlite-cron-store.ts`, builtins de providers — candidatos a ratchet, não a reprova imediata.
- `patches/` — 3 patches de dependências pinadas (não editar sem cuidado).
- Sem `.env` no topo; sem segredos impressos no recon.

## 6. Estado do harness (Fase 0)

- Perfil stub: `packs:['pii-br']`, `tracker:'none'`, sem camadas/runners/boundaries, `locale: en`.
- Máquina (doctor): RAM 18,9 GB (6,2 livre) · 16 CPUs · modo `eco` ativo (teto 1063 MB, CPU 200%, 2 grupos) — arquivo local `~/.config/chiros-swe-loop-harness/recursos.json`.
- Gitflow hook BLOQUEOU branch `chore/*` a partir de `main` (taxonomia default `develop`) — projeto é trunk-based; correção proposta no plano (`gitflow.parentOf: "main"`).
- AGENTS.md do monorepo (toolchain Bun) foi substituído pelo AGENTS.md do harness no init — conteúdo original recuperável de `git show HEAD:AGENTS.md`; plano propõe destinação.
- Seed commitado? **Não ainda** — aguardando branch de trabalho (pós-aprovação do plano).

## 7. Perguntas que o recon já respondeu

- Monorepo? Sim, Bun workspaces. · Linter? Biome. · Testes por pacote? `bun -F <pkg> test`. · Build pré-teste? `build:sdk` obrigatório (dist/). · Camadas? Documentadas (§3). · Tracker atual? Nenhum no repo. · Locale do harness? `en` semeado.
