---
titulo: Ciclo de sessão e evidência
atualizado: 2026-12-11
fontes: [quality/hooks/session-start.mjs, quality/hooks/stop.mjs, quality/hooks/cline-lifecycle.mjs, quality/lib/opencode-sessao.mjs, quality/lib/anti-loop.mjs, quality/lib/limits.mjs, quality/lib/recursos.mjs, quality/lib/admissao.mjs, quality/config/resources.json, .claude/settings.json]
---

# 2. Ciclo de sessão e evidência

## Propósito

Preparar o ambiente no início da sessão do agente, acompanhar o risco acumulado e garantir que **nada encerra sem os gates do nível exigido passarem** — no máximo duas recusas por estado, para não prender o usuário. Também guarda a **evidência por hash**: um gate só vale para o estado exato da árvore que existia quando ele rodou.

**Hospedeiro sem git** (núcleo apartado): os hooks de abertura e encerramento **seguem ativos com o mesmo contexto** (inventário, gates, tracker); o que fica indisponível é a **evidência por hash** e os gates de sessão do Stop — o Stop informa isso em vez de silenciar, e o fluxo segue via CLI (`node quality/run.mjs --tier rapido`).

## Quando dispara

| Evento | Claude Code | Cline | Script |
|---|---|---|---|
| Início/retomada | `SessionStart` (startup, resume, clear, compact) | `TaskStart`, `TaskResume` | `session-start.mjs` via `cline-lifecycle.mjs` |
| Fim | `Stop` | `TaskComplete` (resultado volta como contexto, sem bloqueio) | `stop.mjs` + `.claude/hooks/lembrar-documentacao.mjs` |
| Fim de subagente | `SubagentStop` (8 papéis) | — | `.claude/hooks/handoff-subagente.mjs` — doc 11 |

## Peças e arquivos

| Arquivo | Responsabilidade |
|---|---|
| `quality/hooks/session-start.mjs` | Limpa estado de sessão antigo, inventaria ferramentas (lizard, dart, flutter, dotnet, pnpm, uv, docker, firebase, osv-scanner), informa gates e níveis em pt-BR |
| `quality/hooks/stop.mjs` | Roda o nível automático da matriz nos arquivos tocados na sessão (`--session`); REPROVADO bloqueia o encerramento (máx. 2 vezes por estado). **Avisa também deploy pendente** (QG-027): homologação aprovada e `deploy.md` sem registro depois dela — aviso, não bloqueia |
| `.claude/hooks/lembrar-documentacao.mjs` | No `Stop`: arquivo novo de domínio/API/migration/Functions sem nenhum `.md` tocado → bloqueia uma vez por conjunto de arquivos |
| `quality/hooks/cline-lifecycle.mjs` | Mesmos scripts para os eventos do Cline; como o fim de tarefa do Cline não pode ser bloqueado, o veredito volta como **contexto** com o mesmo texto |
| `quality/lib/anti-loop.mjs` | Detecta comandos idênticos repetidos no `run_commands` (3ª variação, 4ª aviso) e varia o comando para não morrer no detector de loop do CLI |
| `quality/.state/` | Estado de sessão: evidências por hash, risco acumulado, `graphify-guard.json`, `entrega-ativa.json` |

## Exemplo SaaS passo a passo

```mermaid
stateDiagram-v2
  [*] --> Sessao: SessionStart / TaskStart
  Sessao --> Trabalho: inventário de ferramentas + gates ativos
  Trabalho --> Trabalho: edição → nível rápido (doc 03)
  Trabalho --> Fim: Stop / TaskComplete
  Fim --> Bloqueio: nível automático REPROVADO (máx. 2×)
  Bloqueio --> Trabalho: agente corrige
  Fim --> [*]: APROVADO (ou 2 recusas já dadas)
  Fim --> BloqueioDocs: código novo sem .md (lembrar-documentacao)
  BloqueioDocs --> Trabalho: documentar
```

**Evidência por hash.** Todo `--tier` aprovado grava em `quality/.state/evidence/` o resultado amarrado ao hash da árvore. `pre-bash.mjs` (doc 04) só deixa passar `git commit`/`git push`/deploy se existir evidência aprovada **do nível exigido para o hash atual** — editar um arquivo depois do gate invalida a evidência. É o mecanismo que impede "rodou o gate, depois mudou o código, commitou mesmo assim".

**Caches de desempenho.** Medir custa (cada spawn do lizard ~40–100 ms, do graphify ~300–400 ms); decidir é barato. `lib/cache.mjs` guarda só MEDIÇÕES em `quality/.state/*.cache.json`, cada uma chaveada pelo que foi medido, e o veredito é sempre recalculado a partir delas: métricas do lizard por md5 do texto + idioma + extensão, sob a versão do lizard — UMA execução `-Ehalstead` por texto serve cc e halstead (a projeção é feita na saída), com a mesma chave nos gates por arquivo e no lote; as entradas ficam em memória durante o processo e vão ao disco uma vez por processo; símbolo → testes do grafo pela assinatura do `graph.json` (grafo reconstruído = cache inteiro descartado; 1 spawn por símbolo novo, sem sonda do CLI); e presença das ferramentas no `doctor` (validade de 1 h, chaveada pelo PATH; ausente nunca é cacheado). O hash da árvore lê no máximo 500 não rastreados / 8 MB (acima disso entra uma marca, sem colidir com árvore menor). Medido neste repo: nível rápido em 3 arquivos alterados 1,00 s frio → 0,36 s quente (antes da medição única, 6 alterados: 2,08 s → 0,51 s); bench de 30 dart por arquivo 15,6 s → 9,2 s frio; `doctor` 4,99 s → 0,05 s; `test-map` 1,44 s → 0,05 s. Bench e próximos gargalos: [plano de performance](../../parking-lot/plano-performance.md) (F7 entregue, F8 `dart format` por arquivo).

## Comandos

O ciclo é todo por hooks — não há comando manual para "abrir sessão". Para reproduzir o que o `Stop` faz:

```bash
node quality/run.mjs --tier rapido --session <id>   # nível automático nos arquivos da sessão
node quality/hooks/session-start.mjs                # inventário de ferramentas (o que o agente vê no início)
```

## Variáveis de ambiente e configuração

| Variável | Efeito |
|---|---|
| `GRAPHIFY_HOOK_MODE` | `soft` (padrão) / `strict` / `off` — só afeta a guarda de busca (doc 04) |
| `QUALITY_NO_CACHE` | `1` desliga os caches de desempenho (`quality/.state/*.cache.json`), na leitura e na escrita — o modo "meça tudo de novo" para desconfiança de resultado |
| Teto de recursos (`resources.json` + orçamento derivado) | **Vale para os gates rodados no `Stop`** (ADR-0005): o hook roda sob `enforceLimits`, com orçamento preso ao prazo do hook (`HOOK_TIMEOUT_MS` do bridge do Cline e da ponte do OpenCode; 240 s de teto), entra na admissão da máquina e espera por um run do mesmo alvo (repo+hash) para reusar a evidência em vez de duplicar. O filho refeito escreve `oom_score_adj=500`: quando a memória acaba, o kernel sacrifica o gate, nunca o IDE. O hook morto por timeout tem a árvore morta pelo vigia (`quality/lib/vigia.mjs`). No OpenCode o hook de sessão roda sem bloquear o laço de eventos do servidor (o plugin vive dentro do processo do OpenCode) |

## Modos de falha e runbook

- **`Stop` bloqueou ("encerramento recusado"):** rodar o nível indicado, corrigir o REPROVADO e tentar de novo. Após 2 recusas no mesmo estado o hook desiste — **relatar ao usuário** o que ficou sem evidência, nunca afirmar que passou.
- **`lembrar-documentacao` bloqueou:** o conjunto de arquivos novos (domínio/API/migration/Functions) exige ao menos um `.md` tocado na mesma sessão — escrever/atualizar a doc do domínio e seguir.
- **Cline:** o fim de tarefa **nunca bloqueia** (a API não aceita); o mesmo veredito chega como mensagem de contexto. Tratar como bloqueio virtual: agir igual.
- **OpenCode:** o Stop roda entre turnos pelo hook `experimental.idle` (API experimental — ADR-0004). Se o host recusar o hook, a ponte avisa uma vez no stderr do servidor e a sessão segue sem Stop: os gates ficam pelo CLI (`node quality/run.mjs --tier rapido`). Para medir: `touch quality/.state/opencode-medicao` e ler `quality/.state/opencode-medicao.log` (eventos `contexto`, `fim-do-turno`, `continuado`, `hook-recusado`).
- **`anti-loop` avisou (4ª repetição):** mudar de estratégia (o detector de loop do CLI para a tarefa na 5ª idêntica; casos reais eram polls de `sleep N; ps` — consultar log com `Read` em vez de shell).
- **Estado corrompido em `quality/.state/`:** falha aberta — apagar o arquivo específico da sessão não quebra nada; os hooks recriam.
- **Cache de desempenho suspeito** (métricas do lizard, símbolo → testes do test-map, probes do doctor): cada cache é chaveado pelo que foi medido (md5 do texto, assinatura do `graph.json`, PATH), então resultado velho é miss automático — não há invalidação a esquecer — e cache nunca muda veredito (arquivo corrompido é miss; medição vazia não é cacheada). Para medir tudo de novo mesmo assim: `QUALITY_NO_CACHE=1 node quality/run.mjs --tier rapido`, `--sem-cache` no `test-map` e no `doctor`, ou apagar `quality/.state/*.cache.json`.

## Paridade Claude Code ↔ Cline

| | Claude Code | Cline | OpenCode |
|---|---|---|---|
| Início | `SessionStart` → `additionalContext` | `TaskStart`/`TaskResume` → mesmo texto | hook `context` → mesmo texto no `system`, uma vez por sessão (ADR-0004) |
| Fim | `Stop` pode **bloquear** (decision block) | `TaskComplete` só **contexto** (mesmo texto, sem bloqueio) | hook `experimental.idle` **pode bloquear**: o motivo entra como mensagem sintética e a sessão continua (ADR-0004) |
| Registro | `quality/.state/` por sessão | igual, via `cline-lifecycle.mjs` | igual, via `opencode-sessao.mjs` |

## Testes que provam o comportamento

`node --test quality/test/hooks.test.mjs` (session-start, stop, post-edit) e `node --test quality/test/anti-loop.test.mjs`. Caches de desempenho: `node --test quality/test/cache.test.mjs` (núcleo, tetos e poda), `quality/test/cache-lizard.test.mjs` (lizardBatch com a medição injetada), `quality/test/cache-lizard-real.test.mjs` (lizard real: gates por arquivo, lote e a premissa da medição única) e `quality/test/cache-grafo-hash.test.mjs` (test-map e tetos do worktreeHash). OpenCode: `node --test quality/test/opencode-sessao.test.mjs` (contexto uma vez, Stop, continuação e lembrete).

## Fontes

- [session-start.mjs](../../quality/hooks/session-start.mjs) · [stop.mjs](../../quality/hooks/stop.mjs) · [cline-lifecycle.mjs](../../quality/hooks/cline-lifecycle.mjs) · [opencode-sessao.mjs](../../quality/lib/opencode-sessao.mjs)
- [anti-loop.mjs](../../quality/lib/anti-loop.mjs) · [registro no settings.json](../../.claude/settings.json)

