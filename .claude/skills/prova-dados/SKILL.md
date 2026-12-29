---
name: prova-dados
description: Mapeia prova real de dados com precisão determinística usando os hooks do harness — toda afirmação de dados (número, status, cobertura, "gates passaram") recebe fonte determinística, vínculo por hash da árvore e comando re-executável, e o auditor scripts/prova-dados.mjs dá veredito PROVADO/REPROVADO/AUSENTE sobre a evidência que os hooks gravaram. Use quando o usuário pedir prova/evidência de dados, auditoria de números de um relatório, verificação de que gates/testes realmente passaram, ou antes de citar números em docs e releases.
---

## Escopo

Esta skill executa **só o que a tarefa pede** — nada além: audita as afirmações em pauta, sem estender a verificação a números não questionados. Ação com efeito externo ou irreversível (deploy, publish/release, merge em `main`, push, apagar dados, escrever em serviço de terceiros como o Jira) **só ocorre se for literalmente a tarefa** ou com aprovação explícita do dono — em caso de dúvida, pare e confirme antes de agir.

> **Neste harness:** os hooks **já capturam prova automaticamente** — cada rodada de gates
> grava `recordEvidence(hash-da-árvore, {tier, scope, status, counts})` em
> `quality/.state/evidence/` (post-edit e stop). O hash é da **árvore exata**: código mudou
> depois da rodada = a prova morreu (VOID). Esta skill mapeia afirmações de dados para essa
> evidência e audita com o script determinístico — nunca aceita prova da memória do agente.

# Prova de dados

**Prova real = afirmação com os 4 elos:** (1) fonte determinística (gate, teste, script),
(2) vínculo por hash com a árvore exata, (3) comando re-executável que reproduz o valor,
(4) veredito re-verificável por qualquer pessoa. Faltou um elo = **não provado**.

## 1. Inventário do que os hooks já provaram

```bash
node scripts/prova-dados.mjs                     # lista todas as evidências (hash·tier·pass/fail·data)
node scripts/prova-dados.mjs --atual             # a árvore ATUAL está provada? (recomputa o hash)
node scripts/prova-dados.mjs --atual --tier rotina --strict   # exige rotina; exit 1 se não provado
```

`--atual` recomputa o `worktreeHash` do momento: se alguém editou código após a rodada de
gates, o veredito vira **AUSENTE** — exatamente o poka-yoke "gate passou, código mudou".

## 2. Mapear afirmações → prova

Para cada afirmação de dados no relatório/doc/card:

| Elo da prova | Como obter |
|---|---|
| Fonte determinística | gate (`quality/run.mjs`), teste (`node --test`), script (`test-map`, `prova-dados`) |
| Vínculo por hash | `prova-dados --hash <h>` — o hash que o hook gravou na rodada |
| Comando re-executável | o comando literal que produziu o número (rodar de novo = mesmo valor) |
| Veredito re-verificável | `PROVADO · REPROVADO · AUSENTE` — ninguém discute, todo mundo re-checa |

```bash
node scripts/prova-dados.mjs --hash <12-hex> --tier rotina --scope session --strict
```

## 3. Regras de precisão determinística

- **Proibido citar número da memória do agente** — se não há comando que reproduz, escreva
  "não provado" no laudo em vez do valor.
- Valor sempre com **unidade + escopo + fonte** ("9 gates aprovados — nível rápido,
  escopo diff — hash `029ec5058129`").
- **Replay deve dar o mesmo valor**: comando que devolve número diferente a cada rodada
  (data atual, contador de arquivos volátil) não é prova determinística — isole a parte
  variável ou registre como tendência, não como fato.
- A data entra como **contexto** (quando foi capturado), nunca como parte da prova.
- Dado pessoal na prova? Camada 1 do `security-review` antes — prova nunca carrega PII.
- Aleatório/variável na saída do teste: fixe semente/fixture no próprio teste (determinismo
  é requisito do teste, não do relatório).

## 4. Laudo

~~~markdown
# Prova de dados: <relatório/entrega>

| # | Afirmação | Fonte | Hash (12) | Comando de replay | Veredito |
|---|---|---|---|---|---|
| 1 | "9 gates aprovados" | G-rápido | `029ec5058129` | `node quality/run.mjs --tier rapido` | PROVADO |
| 2 | "0 vulnerabilidades npm" | `npm audit` | — (sem hook) | `npm audit --omit=dev --prefix quality/tools` | PROVADO (re-executado agora) |
| 3 | "cobertura 85%" | — | — | — | **NÃO PROVADO** (sem fonte determinística) |

**Alegações não provadas viram trabalho** (gate/teste novo via `eval-gate-author`) ou saem
do documento — número sem prova não publica.
~~~

## 5. Anti-abusos

- "Eu verifiquei" sem artefato+hash+comando = não provado. O agente não é fonte; o hook é.
- Hash citado de cabeça (sem o arquivo em `quality/.state/evidence/`) = AUSENTE — o script
  não aceita prova contada, só prova gravada.
- Evidência expirada (`pruneState` remove >7 dias) volta a exigir captura fresca — previsto,
  não é perda: prova velha não prova árvore nova.
- `--strict` é o modo de gate: use antes de assinar qualquer número em release/entrega.

## 6. Validação nesta instalação (2026-12-07)

| Comando | Resultado |
|---|---|
| `ls quality/.state/evidence/` | evidências reais gravadas pelos hooks ✓ |
| `prova-dados` (inventário) | lista hash·tier·counts·data ✓ |
| `prova-dados --atual` em árvore SEM run | AUSENTE + instrução de captura ✓ (corrida de captura = prova não existe ainda, por desenho) |
| `run.mjs --tier rotina` → `prova-dados --atual --tier rotina` | **PROVADO** (rotina/worktree, hash `302f297b11a3`) ✓ |
| `--hash ffff… --strict` | exit 1 (hash sem evidência) ✓ |
| testes do auditor | 2/2 em `quality/test/prova-dados.test.mjs` ✓ |

## 7. Fonte

Skill original do chiros-swe-loop-harness. Mecânica: `recordEvidence`/`findEvidence`
(`quality/lib/state.mjs`) + `worktreeHash` (`quality/lib/git.mjs`). Pares: `avaliar-qualidade`
(gates), `mapear-testes` (malha de testes), `retrospectiva` (números da retro saem daqui),
`security-review` (PII antes de provar). Índice vivo: AGENTS.md §7.
