---
name: llms-providers
description: Como trabalhar com providers, modelos e catálogos em @cline/llms (sdk/packages/llms) — arquivos gerados, regeneração, adição de provider e testes do pacote. Use ao mudar sdk/packages/llms/**, ao ver erro em *.generated.ts, ao adicionar/trocar provider ou modelo, ou ao debugar roteamento de provider.
allowed-tools: Read, Bash
---

# llms — providers, catálogos e arquivos gerados

Escopo: `sdk/packages/llms` (providers, model catalog, gateway contracts, handler creation). Regras próprias do pacote: `sdk/packages/llms/AGENTS.md` — leia antes de mudar roteamento de provider/modelo.

## Arquivos gerados (NUNCA edite à mão)

- `src/providers/providers.generated.ts`
- `src/catalog/catalog.generated.ts`

Estão fora dos gates (`generatedGlobs` do perfil). Regenerar: `bun run build:models` (`@cline/llms generate:models` + format). Se um diff desses arquivos aparecer sem regeneração intencional, pare e regenere.

## Fluxo comum

1. **Adicionar/ajustar provider**: edite os builtins/manifests de fonte (`src/providers/builtins.ts` e afins), depois `bun run build:models` para regenerar catálogo/manifests.
2. **Handler/roteamento**: crie o handler em `src/providers/`, exponha via contrato do gateway; mude somente o pacote dono (`llms`), nunca `agents`/`core`.
3. **Testar**: `bun -F @cline/llms test` (após `bun run build:sdk` se deps de SDK mudaram).

## Armadilhas

- `builtins.ts` e `gateway.test.ts` são grandes — leia por trecho (`Read` com offset/limit).
- Providers mockados em teste: **nunca chame API paga de LLM** (regra do projeto). Use fixtures/mocks dos contratos do gateway.
- Custos de tokens: reasoning tokens são faturados na taxa de output (ver `ARCHITECTURE.md` §Runtime Host Boundary).
