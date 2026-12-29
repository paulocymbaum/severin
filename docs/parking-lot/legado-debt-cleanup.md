# Track: dívida legado upstream (ratchet cleanup)

Registrado: 2026-12-29 · Origem: relatório rotina `quality/reports/relatorio-2026-12-29.md` (12 gates reprovados no scan ABSOLUTO — tudo legado upstream, ratchet do diff permanece verde)

## Regra do track

1 entrega limpa 1 arquivo/functions-group **no máximo**; nunca misturar cleanup com feature (diff vira ruído). Critério de pronto do arquivo: sair do scan absoluto reprovado (≤400 linhas; funções ≤ complexidade 20).

## Fila inicial (pior primeiro, do relatório)

| # | Alvo | Camada | Problema |
|---|---|---|---|
| 1 | `apps/examples/desktop-app/sidecar/commands.ts` (3.742 → 2.852; fatia 1 feita 2026-12-29) | apps | **em andamento** — 6 módulos extraídos (`commands-{diagnostics,remote-env,account,search,git,native-os}.ts`); restam: split das 22 seções do `handleCommand` (~1.860 linhas, cc 425) em routers por domínio (padrão `commands-integrations.ts`); funções com cc > 20 (ex.: `mergePersistedSessionRecord` cc 31) não migram sem refactor de complexidade — o gate as julga novas em arquivo novo |
| 2 | `apps/examples/desktop-app/webview/hooks/use-chat-session.ts` (4.164; anonymous cc 147) | apps | extrair hooks |
| 3 | `apps/vscode/src/sdk/message-translator.ts` (`translateAgentEvent` cc 112) | apps | mapa de handlers |
| 4 | `sdk/packages/shared/src/agents/types.ts` (1.037) | shared | separar por domínio |
| 5 | `sdk/packages/shared/src/hub.ts` (933) | shared | dividir contratos |
| 6 | `sdk/packages/shared/src/llms/ai-sdk-format.ts` (`formatMessagesForAiSdk` cc 40) | shared | extrair funções |

## Observações

- Supressões existentes (6 em apps): investigar na entrega que tocar o arquivo — remover se obsoletas.
- Prioridade BAIXA vs features: só atacar quando não houver entrega de produto na fila.
- Medição: rodar `node quality/run.mjs --tier rotina --relatorio` após cada entrega do track para confirmar queda.
