# Epic: rename `@cline/*` → `@severin/*` — plano de execução

Status: **CONCLUÍDO** (dono aprovou execução completa em 2026-12-29; etapas 1–8 mergeadas em main e publicadas) · Atualizado: 2026-12-29 · Origem: onboarding §7 · Medição: censos rg de 2026-12-29 (excl. `*.generated.ts`, locks, `quality/reports`, `graphify-out`)

## Escopo

Renomear o scope interno dos pacotes npm e todas as referências de import. **Dentro**: `package.json` (name), imports `from "@cline/<pkg>"`, mocks de teste (`vi.mock("@cline/…")`), scripts do repo (`sdk/scripts/check-publish.ts` 5 ocorrências, `release.ts` 3, `ci-node-smoke.ts` 6, root `package.json` scripts `-F @cline/…`), docs técnicos (`sdk/*.md`, `docs/` 24 arquivos), geradores que emitem o nome (`ui/scripts/generate-theme.ts`, `smoke-package.ts`, `validate-theme.ts`), perfil do harness (boundaries + vitestHint) e overlay/skills/AGENTS.md. **Fora (nunca tocar sem aprovação explícita)**: `.github/workflows/*` (8 citam `@cline`: sdk-publish, sdk-test, ui-publish, desktop-publish, ext-vscode-*) e `patches/`. **Regenerar, não editar**: `providers.generated.ts` + `catalog.generated.ts` (4 ocorrências `@cline` — saem na regeneração), `apps/vscode/src/generated/**`. `evals/` (npm workspace próprio: `analysis/package.json` + lock) entra como etapa final separada.

## Medição (censo rg, 2026-12-29)

| Pacote | Arquivos que citam | Fontes principais |
|---|---|---|
| `@cline/shared` | 729 | imports em core/apps, docs, testes |
| `@cline/core` | 407 | apps (cli/vscode/desktop), sdk/examples |
| `@cline/llms` | 161 | core, llms internals, docs |
| `@cline/ui` | 77 | webview/desktop, ui internals |
| `@cline/agents` | 57 | core, testes |
| `@cline/sdk` (umbrella) | 38 | exports, docs, exemplos |
| `@cline/cli` | 25 | root scripts, docs, cli internals |
| `@cline/cline-hub` | 12 | core hub, docs |
| `@cline/code` (desktop) | 6 | desktop, docs |
| **União (arquivos distintos)** | **1.097** | por dir: apps 521 · sdk/packages ~508 · sdk/examples 21 · docs 24 · resto (evals, root, quality) ~23 |

Nomes já trocados upstream: `apps/vscode` → `severin`. Restam: `@cline/packages` (root), `@cline/cli`, `@cline/cline-hub`, `@cline/code`, `@cline/{shared,llms,agents,core,ui,sdk}`.

## Auditorias de risco (fechadas na medição)

1. **Hub/daemon em runtime — RISCO BAIXO.** Zero string literal `@cline/` em runtime (`sdk/packages/core/src/hub`, `apps/cline-hub/src`): os matches são mocks de teste (`vi.mock("@cline/shared")` ×3+) e um fixture que monta package.json com nome dinâmico. Discovery lê `name` do package.json em runtime — renome propaga sozinho.
2. **Geradores — OK.** Gerados carregam 4 self-references `@cline` (catalog ×3, providers ×1); regenerar (`build:models`) após a etapa de cada pacote resolve. Gerador de tema do ui e validadores citam `@cline` na fonte — entram no codemod da etapa ui.
3. **CI — DRIFT ACEITO.** 8 workflows citam `@cline`; workflows de publish são manuais/tag (não disparam em push) e ficam intocados até o dono autorizar. `sdk-test.yml` pode quebrar em PR depois do rename — os gates LOCAIS são a fonte de verdade; conserto dos workflows fica como decisão futura do dono.
4. **Compat — QUEBRA LIMPA.** Sem alias `@cline` → fork fechado, sem consumidores externos conhecidos; alias só se surgir consumidor.

## Ordem (dependência primeiro; 1 pacote = 1 branch `feat/rename-<pkg>` = 1 merge)

| Etapa | Pacote | Alento | Arquivos ~ |
|---|---|---|---|
| 1 | `@cline/shared` → `@severin/shared` | maior superfície; destrava as demais | 729 |
| 2 | `@cline/ui` → `@severin/ui` | geradores de tema junto | 77 |
| 3 | `@cline/llms` → `@severin/llms` | regen models depois | 161 |
| 4 | `@cline/agents` → `@severin/agents` | | 57 |
| 5 | `@cline/core` → `@severin/core` | hub/daemon + mocks de teste | 407 |
| 6 | `@cline/sdk` (umbrella) → `@severin/sdk` | exports | 38 |
| 7 | apps: `@cline/cli`, `@cline/cline-hub`, `@cline/code`, root `@cline/packages` | scripts root (`-F`), binários | 43 |
| 8 | `evals/` + varredura final de resíduos (`rg "@cline/"` = só workflows/gerados) | npm workspace próprio | ~23 |

## Receita por etapa (repetível; gates verdes entre etapas)

1. Branch `feat/rename-<pkg>` de `main` atualizada (`git pull --ff-only`).
2. Codemod: `rg -l '@cline/<pkg>'` (excl. gerados/locks/workflows) → troca por `sed` do scope; incluir `package.json` do pacote, mocks `vi.mock`, docs que citam.
3. Referências do harness que citam o pacote renomeado, no MESMO merge: `quality/profile/severin.json` (boundary `bad`/`internalBad` + vitestHint), `.claude/PROJETO.md`, skills de domínio, `AGENTS.md` §10.
4. `bun install` (regenera `bun.lock`; commit junto).
5. Regenerações aplicáveis: `bun run build:models` (etapa 3), theme check (etapa 2).
6. Verificação: `bun run build:sdk` · `bun -F @severin/<pkg> test` · `bun run types` · `bun biome check` · `node quality/run.mjs --tier rapido` · resíduo: `rg -l "@cline/<pkg>"` (fora de workflows/gerados) = vazio.
7. Merge em `main` (`--no-ff`) + push (opt-ins ativos).

## Estimativa

8 etapas · 1–2 por sessão (etapas 1 e 5 são as pesadas: 729 e 407 arquivos) · ~30–60 min por etapa incluindo gates. Etapas 1–6 podem ser uma única sessão se os gates permanecerem verdes em fatias.

## Aprovação

Aprovado pelo dono (2026-12-29, execução completa). Etapas 1–8 executadas com gates verdes entre merges. **Decisão de comportamento registrada**: prefixo de SDK fornecido pelo host (`plugin-install.ts`) e filtros de bundling (`bun.mts` de cli/llms, `plugin-module-import.ts`) agora apontam para `@severin/` (antes `@cline/`) — plugins do escopo `@cline/` passam a ser tratados como dependência externa comum. Histórico preservado sem rename: `quality/onboarding/`, este plano, `docs/harness/`, `.github/workflows/` (8, intocados por política), locks gerados.
