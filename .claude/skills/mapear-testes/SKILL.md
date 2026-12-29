---
name: mapear-testes
description: Mapeia os testes existentes para um escopo de mudança — quais testes cobrem os arquivos tocados (por convenção de sufixo e pelo grafo graphify affected), roda o subconjunto mapeado em fatias e reporta lacunas (mudança sem teste e onde o teste novo deve nascer). Use quando o usuário pedir mapeamento/cobertura de testes, perguntar "quais testes afetam isso", antes de refatorar, ou ao decidir onde nasce um teste novo.
---

## Escopo

Esta skill executa **só o que a tarefa pede** — nada além: mapeia e roda apenas o subconjunto relevante, não cria testes por conta própria (isso é trabalho, vai para o backlog). Ação com efeito externo ou irreversível (deploy, publish/release, merge em `main`, push, apagar dados, escrever em serviço de terceiros como o Jira) **só ocorre se for literalmente a tarefa** ou com aprovação explícita do dono — em caso de dúvida, pare e confirme antes de agir.

> **Neste harness:** complementa o `eval-gate-author` (que cria gates NOVOS de entrega) e o
> motor de qualidade (`quality/run.mjs`, que roda gates — não testes de produto). Este skill
> mapeia e executa o que **já existe** e aponta onde falta teste.

# Mapear testes

Entrada: os arquivos do escopo (`git status --short`, `git diff --name-only main...HEAD`) ou
o caminho/símbolo que o usuário apontou. Nunca varra o repo inteiro — mapeie a partir do
escopo (regra comandos-curtos).

## 1. Mapa por convenção de sufixo

| Stack | Teste do vizinho | Como rodar |
|---|---|---|
| Node/JS (`.mjs/.ts`) | `<caminho>.test.mjs` ao lado ou em `quality/test/` | `node --test <arquivos, 3–5 por vez>` |
| Dart/Flutter | `*_test.dart` no mesmo diretório | `flutter test <diretório>` |
| TS web | `*.test.ts(x)` | `pnpm vitest run <arquivo>` |
| Python | `test_*.py` / `*_test.py` | `uv run pytest <arquivo>` |
| Go | `*_test.go` no mesmo pacote | `go test ./<diretório>` |

Procura no escopo: `find <raiz-do-escopo> \( -name '*.test.mjs' -o -name '*_test.dart' -o -name '*.test.ts' -o -name 'test_*.py' -o -name '*_test.go' \) -not -path '*/node_modules/*'`

## 2. Mapa pelo grafo + script determinístico

A convenção acha o teste **vizinho**; o grafo acha o teste que **exerce o símbolo** mesmo
em outro diretório. O script determinístico junta os dois e imprime os comandos prontos:

```bash
node scripts/test-map.mjs <arquivo|diretório>...    # mapa + comandos node --test
node scripts/test-map.mjs --diff [base] --strict    # diff do escopo; exit 1 com lacuna
graphify affected "<Identificador>"                 # mão na roda quando quiser ver o raio
```

Validado: `graphify affected "secretsGate"` devolve `gates-novos.test.mjs` (o teste que o
importa) entre os afetados; `test-map.mjs quality/lib/graph-storage.mjs` devolveu 4 testes
(graph-freshness, graph-storage, limits, search-guard) com comando pronto.

## 3. Rodar o subconjunto (fatias de 3–5, nunca a suíte inteira)

```bash
node --test quality/test/a.test.mjs quality/test/b.test.mjs quality/test/c.test.mjs
flutter test <dir>          # quando o escopo é Dart
pnpm vitest run <arquivo>   # quando o escopo é TS web
```

Falhou? Antes de consertar código: é o teste que está certo e o código errado, ou o teste
que precisa atualizar com o comportamento novo? Diga qual no laudo — não ajuste o teste
para "passar" sem justar a intenção no commit.

## 4. Laudo

~~~markdown
# Mapa de testes: <escopo>

**Coberto (rodou ✓):** <arquivo de produção → teste → resultado>
**Relacionado (importa, não executa o arquivo):** <par>
**Lacuna:** <arquivo de produção sem teste → onde o teste novo nasce (convenção do vizinho)>
**Não mapeado:** <stack sem convenção/hospedeiro sem teste>
~~~

Regra: lacuna **não é culpa sua de sessão** — é entrada para o `eval-gate-author` criar o
gate/teste na entrega que tocar aquele código. Registre no laudo, não invente teste de
última hora fora do ciclo.

## 5. Validação nesta instalação (2026-12-07)

| Comando | Resultado |
|---|---|
| `find . -name '*.test.mjs' -not -path '*/node_modules/*'` | 179 testes Node ✓ |
| `find . -name '*_test.dart' -not -path '*/node_modules/*'` | 3 (exemplo Flutter) ✓ |
| `*.test.ts` / `test_*.py` / `*_test.go` | 22 ✓ |
| `graphify affected "secretsGate"` | devolve o teste que importa o símbolo ✓ |

Revalide os números quando o RunStart mudar a lista de ferramentas.

## Fonte

Skill original do chiros-swe-loop-harness. Pares: `eval-gate-author` (cria o teste que falta, fase B do
ciclo) e `avaliar-qualidade` (gates, não testes de produto). Índice vivo: AGENTS.md §7.

