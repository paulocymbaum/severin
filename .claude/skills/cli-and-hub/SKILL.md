---
name: cli-and-hub
description: CLI Severin (apps/cli) e hub daemon (@cline/cline-hub / sdk/packages/core/src/hub) — rodar de fonte, credenciais de provider, saúde, TUI e testes e2e via tuistory. Use ao mudar apps/cli/**, apps/cline-hub/**, fluxos de hub/bootstrap/session em core, ou para testar o TUI de terminal.
allowed-tools: Read, Bash
---

# CLI e hub daemon

## Rodar de fonte

```sh
bun run cli          # interativo: bun run cli -i; one-shot: emende o prompt
bun run cli doctor   # saúde local (daemon, providers, workspace)
bun run cli version
```

O comando **sobe o daemon `@cline/cline-hub` sozinho** — não suba na mão. Pare: `bun run cli hub stop`.

## Credenciais (sem valor em arquivo do repo)

Turno real exige credencial de provider. Sem ela: `Unauthorized` fail-fast (provider `cline` default) e o TUI mostra tela de sign-in. Configure `cline auth` ou env (`ANTHROPIC_API_KEY`, `CLINE_API_KEY`, `OPENROUTER_API_KEY`). **Testes nunca chamam API paga** — providers mockados.

## Hub (core/src/hub)

- Runtime hosts: `LocalRuntimeHost`, `HubRuntimeHost`, `RemoteRuntimeHost` — seleção em `packages/core/src/runtime/host.ts`; `ClineCore` não ramifica por transporte.
- Sessão: cancelamento canônico é `session.abort`; usage separa `usage` (lead) e `aggregateUsage` (com teammates).
- Mudou hub/bootstrap/session? Atualize `sdk/ARCHITECTURE.md` na mesma entrega (regra do sdk/AGENTS.md).

## Testes

- Unidade: `bun -F @cline/cli test:unit`, `bun -F @cline/cline-hub test`, `bun -F @cline/core test:unit` (após `build:sdk`).
- e2e CLI: `bun -F @cline/cli test:e2e` — asserts de listagem de tools podem divergir por formato (drift pré-existente; não trate como regressão sua).
- **TUI interativo**: use a skill `tuistory` (PTY nomeado, snapshot/screenshot, espera reativa) em vez de rodar o TUI em primeiro plano.
