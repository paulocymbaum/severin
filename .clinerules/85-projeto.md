<!-- GERADO por quality/agents/sync-clinerules.mjs a partir de .claude/PROJETO.md. Não edite aqui. -->

# PROJETO — Severin

## Produto
Severin é um agente de código autônomo distribuído como SDK (`@cline/*` → rename progressivo para `@severin/*`), CLI, extensão VS Code e app desktop. Fork independente do Cline; não sincroniza upstream por padrão. Usuário principal: o dono; crítico baixo (ferramenta de desenvolvimento diária).

## Camadas e direção (GATE — violação reprova)
`shared ← llms ← agents ← core ← apps` (+`ui` → shared). `agents` stateless; `core` stateful (hub em `src/hub/`); apps têm UX/host. Fonte: `sdk/ARCHITECTURE.md`, `sdk/AGENTS.md`. Boundaries: `RuntimeHost`, `Settings Mutation`, `AgendaTaskManagerApi` — detalhe em `sdk/ARCHITECTURE.md`.

## Comandos canônicos (Bun 1.4.2 — NUNCA npm/pnpm/yarn no monorepo)
- build: `bun run build:sdk` (obrigatório antes de testar — exports resolvem `dist/`)
- tipos: `bun run types` · lint: `bun biome check sdk/ apps/cli/ apps/cline-hub/ apps/examples/`
- testes: `bun -F @cline/<pkg> test` (core/vscode: `test:unit`) · pacote tocado primeiro, suíte no fim
- CLI de verdade: `bun run cli` · detalhes: AGENTS.md §10

## Definição de pronto
Gates verdes (`node quality/run.mjs --tier rapido`) + testes do pacote tocado passando + Biome limpo (erro novo reprova). Documentar em `docs/` quando comportamento/arquitetura mudar (`sdk/ARCHITECTURE.md` quando hub/bootstrap/session mudar).

## Proibido (sem aprovação explícita do dono)
- Editar `patches/`, `.github/workflows/*-publish*`, `LICENSE`/`SECURITY.md`
- Publicar pacotes (npm/bun) ou criar tags — release é manual (`sdk/scripts/release.ts` + CHANGELOG)
- Chamar API paga de LLM em teste (providers sempre mockados)
- Renomear símbolos arquiteturais sem tarefa (epic rename `@severin/*` é entrega própria)
- Segredos: chaves de provedor vivem em config local fora do repo; nunca commitar

## Armadilhas conhecidas
- `dist/` ausente → erro de import `@cline/*` é setup, não bug (rodar `build:sdk`)
- `apps/vscode/src/generated/**` e `*.generated.ts` são gerados — regenerar, nunca editar
- Sem `node_modules`: `bun install` antes de qualquer teste (lockfile: rebrand de `claude-dev` → `severin` já sincronizado)
