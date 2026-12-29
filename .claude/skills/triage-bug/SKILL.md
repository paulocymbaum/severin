---
name: triage-bug
description: Triagem de bug no ciclo do harness — reproduzir com comando mínimo, classificar (regressão/bug novo/expectativa errada), isolar a causa com o grafo, corrigir em branch fix/ com teste que reprova primeiro e gates verdes, ou registrar card no backlog quando não é correção imediata. Use quando o usuário reportar bug, erro, comportamento errado, "não funciona", regressão após release, ou pedir causa raiz de falha.
---

## Escopo

Esta skill executa **só o que a tarefa pede** — nada além: corrige o bug reportado e nada mais (refactor de oportunidade, feature nova e limpezas não relacionadas vão para o backlog). Ação com efeito externo ou irreversível (deploy, publish/release, merge em `main`, push, apagar dados, escrever em serviço de terceiros como o Jira) **só ocorre se for literalmente a tarefa** ou com aprovação explícita do dono — em caso de dúvida, pare e confirme antes de agir.

> **Neste harness:** bug é comportamento **contra o spec** (ou contra gate existente). Se o
> spec não define o comportamento, não é bug — é feature, e vai para `product-owner`/spec.
> A correção segue o mesmo padrão do ciclo: prova de falha antes do fix (fase B do doc 07).

# Triagem de bug

## 1. Reproduzir primeiro (sem reprodução, não há fix)

- Comando/passos mínimos que mostram o erro, na versão atual (`git log -1 --oneline`).
- Registre: o que aconteceu × o que o spec/gate dizia que deveria acontecer.
- Não reproduziu? Volte ao repórter com o que falta (ambiente, dado, versão) — não "conserte
  às cegas". Suspeita sem reprodução vai ao laudo como hipótese, nunca como fix.

## 2. Classificar

| Classe | Sinal | Rumo |
|---|---|---|
| **Regressão** | funcionava no release/tag anterior | `git bisect` ou diff vs tag; fix imediato |
| **Bug novo** | nunca funcionou; spec define o certo | causa raiz + fix; severidade decide |
| **Expectativa errada** | spec não define esse comportamento | não é bug → card de feature (`product-owner`) |
| **Bug de terceiro** | falha em dep/toolchain | evidence mínima + card com pin/upgrade; não patche dep no nosso tree |

Severidade: **crítico** = produção quebrada, perda de dado, segredo vazado → fix agora e
comunique; **alto** = fluxo principal parado; **médio** = contorno existe; **baixo** =
cosmético/edge → card no backlog com reprodução anexada.

## 3. Isolar a causa

1. Localize com o grafo, não com busca bruta: `graphify query "<símbolo/erro>"` e
   `graphify affected "<suspeito>"` para o raio do fix.
2. Mapeie a malha de testes do escopo: `node scripts/test-map.mjs <arquivos> --strict` —
   a lacuna que deixou o bug passar vira **o teste novo**.
3. Escreva (ou ajuste) o teste que **reprova** com o bug: vermelho antes do fix. Sem esse
   teste, o "fix" é opinião — chame `eval-gate-author` quando precisar de gate de entrega.

## 4. Corrigir

- Branch `fix/<slug>` pela base certa (skill `gitflow`; produção urgente segue a matriz).
- Menor correção que fecha o teste reprovado — sem refactor de arrasto, sem feature nova.
- Gates: `node quality/run.mjs --tier rotina` antes do merge; a esteira versiona
  (`fix:` → patch).
- Regressão de release publicado? Backmerge para a branch de desenvolvimento após o fix
  (matriz do `gitflow`).

## 5. Laudo de triagem

~~~markdown
# Bug: <título>
**Repro:** <passos/comando mínimo> · **Classe/severidade:** <regressão|novo|esperativa> / <crít..baixo>
**Causa raiz:** <1–2 frases com arquivo:linha>
**Fix:** <o que mudou + teste que reprova antes/verde depois, ou card <ID> se não corrigiu já>
**Por que passou:** <lacuna de teste/gate — o que criar para não repetir>
~~~

## 6. Fonte

Skill original do chiros-swe-loop-harness. Pares: `eval-gate-fixer` (correção de gate no ciclo),
`mapear-testes`/`scripts/test-map.mjs` (malha de testes do escopo), `gitflow` (branches e
backmerge), `retrospectiva` (quando o padrão de bugs repete). Índice: AGENTS.md §7.
