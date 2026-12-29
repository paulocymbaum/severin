# Epic: rename `@cline/*` → `@severin/*` — plano de execução

Status: PROPOSTO (aguarda decisão do dono; nada executado) · Data: 2026-12-29 · Origem: onboarding §7

## Escopo

Renomear o scope interno dos pacotes npm do monorepo e todas as referências de import. **Dentro**: `package.json` (name), imports `from "@cline/<pkg>"`, aliases/exports, `tsconfig*`, scripts do repo (`check-publish.ts`, `version.ts`, `release.ts`), docs técnicos (`sdk/*.md`), perfil do harness (boundaries usam `^@cline/(…)`) e overlay/skills. **Fora**: `.github/workflows/*-publish*` e `patches/` (nunca tocar sem aprovação — publish é manual de qualquer forma), strings de UI do usuário (já rebrandadas), `providers.generated.ts`/`catalog.generated.ts` (regenerar, não editar).

## Ordem (dependência primeiro; 1 pacote = 1 branch `feat/rename-<pkg>` = 1 merge)

1. `@cline/shared` → `@severin/shared` (maior superfície de import)
2. `@cline/ui` → `@severin/ui` e `@cline/llms` → `@severin/llms`
3. `@cline/agents` → `@severin/agents`
4. `@cline/core` → `@severin/core` (hub, daemon, clients)
5. `@cline/sdk` (umbrella) → `@severin/sdk`
6. Apps: `@cline/cli`, `@cline/cline-hub`, `@cline/code`, root `@cline/packages` → `@severin/*`

## Receita por pacote (repetível, gates verdes entre etapas)

1. Branch `feat/rename-<pkg>` de `main`.
2. Codemod: `grep -rl '"@cline/<pkg>\|@cline/<pkg>/' --include='*.{ts,tsx,json,md,mjs}'` (excl. `*.generated.ts`, `node_modules`, `dist`, `.github`) → trocar scope por `sed`.
3. `package.json` do pacote: `"name": "@severin/<pkg>"`.
4. `bun install` (regenera `bun.lock`) → commit do lock junto.
5. Verificar: `bun run build:sdk` · `bun -F @severin/<pkg> test` · `bun run types` · `bun biome check` · tier rápido (boundaries do perfil já atualizados nesta etapa).
6. Atualizar referências no perfil (`quality/profile/severin.json` boundaries), overlay (`.claude/PROJETO.md`) e skills de domínio que citam o pacote — no mesmo merge.

## Riscos e mitigação

- **Hub/discovery com nome de pacote em string** (registry, spawn do daemon): auditar `grep -rn "@cline/" sdk/packages/core/src/hub apps/cline-hub` antes da etapa 4; testes do hub cobrem.
- **Arquivos gerados**: se algum gerador emite `@cline/` (ex.: protos do vscode), atualizar a FONTE do gerador na mesma etapa e regenerar (`bun run protos`, `build:models`).
- **Publish**: pacote renomeado não publica com os workflows antigos — irrelevante até o dono autorizar edição dos workflows; release manual não usa eles.
- **Compat**: sem alias `@cline` → quebra limpa (fork fechado, sem consumidores externos conhecidos). Se aparecer consumidor, adicionar `exports` alias na etapa 8.

## Estimativa

6 etapas · 1 sessão aguenta 1–2 etapas (import surface de shared/core é grande) · cada etapa ~30–60 min incluindo gates.
