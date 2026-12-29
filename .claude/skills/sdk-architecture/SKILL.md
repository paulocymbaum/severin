---
name: sdk-architecture
description: Mapa de camadas, direção de dependência e comandos por pacote do monorepo Severin/Cline SDK. Use ao mudar qualquer arquivo em sdk/packages/**, ao duvidar em qual pacote uma mudança pertence, antes de criar import entre pacotes, ou quando um gate de fronteira (fronteiras) reprovar.
allowed-tools: Read, Bash
---

# SDK — arquitetura e roteamento de mudança

Fontes de verdade: `sdk/ARCHITECTURE.md` (design e boundaries), `sdk/AGENTS.md` (referência de desenvolvimento).

## Camadas e direção (GATE — violação reprova em arquivo alterado)

```
shared ← llms ← agents ← core ← apps (+ ui → shared)
```

| Camada | Package | Regra |
|---|---|---|
| shared | `@cline/shared` | Baixo nível: contratos, schemas, paths, hook engine. Não sobe de camada. |
| llms | `@cline/llms` | Providers, catálogos, gateway. Só importa shared. |
| agents | `@cline/agents` | Loop stateless, tools, streaming. Nada de session/storage/config. |
| core | `@cline/core` | Orquestração stateful, session, storage, telemetry, hub (`src/hub/`). Não importa ui/apps. |
| ui | `@cline/ui` | Componentes compartilhados. Só importa shared. |
| apps | cli / vscode / cline-hub / examples | Host: pode importar tudo do SDK. |

Regras duras (sdk/AGENTS.md): `agents` stateless — não mover lógica stateful para lá; comportamento de app não entra em `core`; primitivos de remote-config ficam genéricos em `shared`.

## Roteamento de mudança

- schemas/behavior de provider ou modelo → `@cline/llms`
- loop stateless, tools, streaming, hook/extension runtime → `@cline/agents`
- session lifecycle, storage, config watching, default tools, plugin, telemetry, hub (daemon, discovery, `HubSessionClient`) → `@cline/core` (hub em `src/hub/`)
- remote-config schemas, managed instructions, OTel config → `@cline/shared/src/remote-config`
- UX/shell específico de host → o app

## Verificação (nesta ordem)

```sh
bun run build:sdk          # OBRIGATÓRIO após mudar fonte/deps de SDK (exports = dist/)
bun -F @cline/<pkg> test   # testes do pacote tocado (core/vscode: test:unit)
bun run types              # typecheck cruzado ao fechar
bun biome check <dirs>     # lint/format
```

Erro `Cannot find module '@cline/...'` / `dist/` ausente = setup, não bug: rode `build:sdk`. Processos não hot-reloadam SDK — rebuild e reinicie.

## Boundaries nomeados (não contorne; leia sdk/ARCHITECTURE.md)

- **RuntimeHost**: única fronteira de execução (`LocalRuntimeHost`, `HubRuntimeHost`, `RemoteRuntimeHost`); `ClineCore` delega sem ramificar por transporte.
- **Settings Mutation**: mutação de settings só via `packages/core/src/settings` (+ `settings.list`/`settings.toggle` no hub).
- **AgendaTaskManagerApi**: única via de mutação de tarefas da agenda.
- **Superfície publicável**: pacotes internos não podem vazar para o SDK público (`check-publish`).

Mudou hub/bootstrap/session? Atualize `sdk/ARCHITECTURE.md` na mesma entrega.
