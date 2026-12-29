---
name: retrospectiva
description: Retrospectiva/pós-mortem de uma entrega ou incidente — extrai dos artefatos do ciclo (backlog.json, handoffs, evidências de gates, releases) o que funcionou, o que travou e o que repetir, e converte cada lição em ação com destino certo (gate novo, doc, ADR ou card de backlog). Use quando o usuário pedir retrospectiva, retro, pós-mortem, "lições aprendidas", ao encerrar uma entrega grande, ou após um incidente que passou pelos gates.
---

## Escopo

Esta skill executa **só o que a tarefa pede** — nada além: sem features, refactors, docs ou cards extras não solicitados. Ação com efeito externo ou irreversível (deploy, publish/release, merge em `main`, push, apagar dados, escrever em serviço de terceiros como o Jira) **só ocorre se for literalmente a tarefa** ou com aprovação explícita do dono — em caso de dúvida, pare e confirme antes de agir.

> **Neste harness:** lição sem destino se perde. Toda lição termina em um de quatro lugares:
> **gate novo** (quando é mecânico e verificável — `eval-gate-author`), **doc/ADR**
> (quando é decisão ou arquitetura), **card no backlog** (quando é trabalho) ou
> **regra do AGENTS.md** (quando vale para toda sessão). Anti-blame: analisa o **sistema**
> (falta de gate, spec ambíguo, ferramenta lenta), nunca pessoas.

# Retrospectiva

## 1. Dados primeiro (a retrospectiva lê, não adivinha)

```bash
node quality/delivery/backlog.mjs status <dir>        # tarefas e estados da entrega
ls docs/entregas/<dir>/handoffs/ 2>/dev/null          # onde os subagentes travaram
ls quality/.state/evidence/ | tail -20                # gates que rodaram/reprovaram
git log --oneline <tag-anterior>..HEAD               # o que saiu de fato
```

Números que interessam: tarefas reabertas, gates reprovados mais de uma vez, blocked e o
motivo, releases que falharam na esteira, tempo entre in_progress e done.

## 2. Estrutura da sessão

Para cada tema (escopo, gates, ferramentas, processo), capture:

- **Funcionou** — o que repetir na próxima entrega (cite o artefato: gate, skill, runbook).
- **Travou** — onde o loop parou, quantas vezes e por quê (do `backlog.mjs status` e dos
  handoffs, não da memória).
- **Sorte** — o que poderia ter passado (bug que o gate não pegava, revisão que salvou na
  sorte). Sorte não é processo; é lacuna com cara de verde.

## 3. Converter lição em ação (a parte que fecha o loop)

| Lição é... | Destino | Como |
|---|---|---|
| Mecânica e verificável | gate novo | `eval-gate-author` na próxima entrega (prova de falha antes) |
| Decisão de arquitetura | ADR | `node quality/delivery/adr.mjs novo "<título>"` (nasce PROPOSTA) |
| Conhecimento de domínio | doc | `docs/parking-lot/` ou doc do domínio |
| Trabalho a fazer | card | backlog com spec curto; entra pelo `product-owner` |
| Vale para toda sessão | regra | regra curta em `.claude/rules/` (gera espelho `.clinerules/`) |

Máximo saudável: **3–5 ações** por retrospectiva. Mais que isso ninguém executa — corte
pelas que fecham o buraco mais barato (viés para gate, que é automático).

## 4. Laudo

~~~markdown
# Retrospectiva: <entrega/incidente>
**Dados:** <nº tarefas, gates reprovados, blocked, releases> · **Período:** <de–até>

| Funcionou (repetir) | Travou (consertar) | Sorte (cobrir) |
|---|---|---|
| <artefato — por quê> | <onde/quanto — causa> | <quase-acidente — risco> |

## Ações (máx. 5)
| # | Lição | Destino | Entrega que recebe |
|---|---|---|---|
| 1 | <lição> | gate/docs/ADR/card/regra | <alvo exato> |

**Veredito:** o processo sai <melhor/imune/igual> — <1 frase>.
~~~

## 5. Anti-abusos

- Retro sem números dos artefatos é opinião — rode os comandos do §1 antes.
- Ação sem destino exato ("melhorar testes") não conta — tem que nomear gate/ADR/card/regra.
- Incidente com cliente atingido: precede o `security-review` (camada 1 primeiro, sempre).
- A retro não reabre entrega encerrada; ela muda o **processo da próxima**.

## 6. Fonte

Skill original do chiros-swe-loop-harness. Pares: `revisar-entrega` (avalia técnica antes da retro),
`eval-gate-author` (transforma lição mecânica em gate), `triage-bug` (quando o que travou
foi um bug). Índice vivo: AGENTS.md §7.
