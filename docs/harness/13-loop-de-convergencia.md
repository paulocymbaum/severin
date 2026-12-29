# 13 — Loop de convergência determinístico

> Um manifesto mapeia as etapas; cada tick executa UMA ação; o loop roda ticks automáticos até não existirem mais pendências — com terminações explícitas que nunca viram loop infinito.

## Peças

| Peça | Caminho |
|---|---|
| Motor (puro + I/O de comando) | `quality/lib/loop.mjs` |
| CLI | `quality/loop.mjs` |
| Estado do loop | `quality/.state/loop/<manifesto-id>.json` |
| Manifesto padrão | `MANIFESTO_PADRAO` em `quality/lib/loop.mjs` (gates rápidos + self-tests QUANDO HOUVER SUÍTE — hospedeiro instalado não recebe quality/test e roda o loop sem o gate testes; a concorrência dos self-tests entra presa aos workers do orçamento de recursos) |
| Testes | `node --test quality/test/loop.test.mjs` |

## Contrato de etapa (manifesto)

```json
{
  "id": "minha-convergencia",
  "tetoTicks": 8,
  "etapas": [
    { "id": "lint", "nome": "Lint sem erro", "verificar": ["pnpm", "lint"], "corrigir": ["pnpm", "lint", "--fix"], "tentativas": 3 },
    { "id": "tipos", "nome": "Tipagem", "verificar": ["pnpm", "typecheck"] }
  ]
}
```

- `verificar` (obrigatório): **array** de argumentos (strings não vazios), sem shell. `exit 0` = etapa sem pendências; `exit ≠ 0` = há pendências.
- `corrigir` (opcional): array executado quando a verificação falha. **Best-effort**: quem decide se convergiu é a verificação seguinte. Conta como tentativa usada. Lista vazia (`[]`) = sem correção.
- `tentativas` (padrão 1): teto de correções executadas para a etapa. Esgotou (ou não há `corrigir`) → etapa **BLOQUEADA** e o loop para com o motivo.
- `tetoMs` (padrão 600000, mínimo 100): teto de tempo da VERIFICAÇÃO e da correção da etapa — comando pendurado é morto no teto e vira pendência honesta (`exit null`), nunca prende o fluxo.

O motor valida o manifesto sem lançar e **rejeita** (exit 2 no CLI): `tetoTicks` não-inteiro < 1, `pasta` absoluta ou com `..` (nada de traversal — artefatos ficam dentro do repo), ids **duplicados**, elementos não-string/vazios em `verificar`/`corrigir`, `tetoMs < 100`. O `id` é **sanitizado** (`[^A-Za-z0-9_-]` → `_`, teto 60) antes de virar pasta/arquivo de estado.

## Limites de crescimento e concorrência

| Limite | Valor | O que acontece no teto |
|---|---|---|
| Histórico de ticks no estado | 200 entradas | mais antigo evictado (diário completo segue nos artefatos por rodada) |
| Resumo por verificação | 240 chars | truncado (últimas 3 linhas úteis) |
| Espera do lock de estado | 2 s | fail-open documentado, só com o dono do lock vivo e lento (grava sem lock — melhor que travar hook) |
| Lock órfão | pid gravado no lock já não existe (hook morto por timeout), ou, sem pid legível, mtime > 5 s | assumido na hora |

Dois loops simultâneos no mesmo manifesto são serializados pelo lock do arquivo de estado (testado com `--tick` paralelos — nenhum tick se perde). ⚠️ Os artefatos (`backlog.md`, `decisoes.md`) contêm **saída literal dos comandos**: não mapeie comandos que imprimem segredos.

## Tick e terminação

Uma decisão por tick, função pura (`planejarTick`) — mesma entrada, mesma decisão:

1. `ticks ≥ tetoTicks` → **teto** (pendências abertas listadas, exit 1).
2. Primeira etapa **BLOQUEADA** (ordem do manifesto) → **bloqueada** com motivo (`exit 1`).
3. Primeira etapa não convergida → `verificar`; se a verificação anterior falhou e há correção disponível → `corrigir`.
4. Todas convergidas → **pronto** (exit 0, zero pendências).

O estado persiste a cada tick (`--reset` volta ao inicial; `--status` mostra o mapa sem executar nada). Cada etapa guarda o **resumo** da última verificação (exit + últimas linhas) — o relatório do loop nomeia a pendência, nunca diz "algo falhou".

## Artefatos locais (rastro em pasta)

A cada tick o loop regenera a pasta `<pasta>/<id>/` (padrão `docs/loop/<id>/`) com o rastro para pessoas:

| Arquivo | Conteúdo |
|---|---|
| `backlog.md` | Mapa das etapas (concluída/aberta) + **pendências abertas** com motivo |
| `decisoes.md` | Diário append-only: `[tick N] verificar/corrigir "etapa" → exit X · resumo` |
| `documentacao.md` | Contrato do manifesto, etapas mapeadas, como rodar, terminações |
| `manifesto.json` | Cópia do manifesto vigente |

`--pasta <dir>` troca a raiz (padrão `docs/loop`); `--reset` regenera no estado inicial; `--status` não escreve (leitura). Os arquivos são regenerados por completo a cada tick (idempotentes — sem append parcial).

## Matriz de stacks e IDEs (testes)

`quality/test/loop-stacks.test.mjs` exercita o loop com a toolchain real de cada stack (skip condicional quando o binário não existe — nunca skip incondicional):

| Stack | Verificar | Corrigir |
|---|---|---|
| dart | `dart format --output=none --set-exit-if-changed` | `dart format` |
| dotnet | `dotnet build -v q --nologo` (Program.cs quebrado) | reescreve o Program.cs |
| pnpm/TS | `pnpm run check` | cria o marcador que faz o check passar |
| uv/python | `uv run python checks.py` | cria o marcador |
| docker | `docker info` (daemon) | — (sem daemon → bloqueada honesta) |
| osv-scanner | ausência de binário → `exit null` | — (bloqueada honesta) |

`quality/test/loop-ides.test.mjs` semeia hospedeiros com `harness-init --hosts` (claude-code+cline, cursor, opencode) e roda o **mesmo** loop em cada um: o motor não depende de IDE — o CLI `quality/loop.mjs` é semeado junto com o núcleo.

## Comandos

```bash
node quality/loop.mjs                          # ticks automáticos até pronto/bloqueada/teto
node quality/loop.mjs --tick                   # um passo por chamada (agente controla o ritmo)
node quality/loop.mjs --status                 # mapa atual: etapas, estado, ticks
node quality/loop.mjs --manifesto meu.json     # etapas do hospedeiro
node quality/loop.mjs --teto 12                # sobrescreve o teto de ticks
node quality/loop.mjs --reset                  # estado volta ao inicial
node quality/loop.mjs --json                   # saída JSON (estado + decisão)
```

Exit: `0` pronto/passos dados · `1` teto ou bloqueada · `2` uso/manifesto inválido.

## Modos de falha

- **Comando inexistente**: `run()` devolve `missing` → tick conta como verificação falha → o resumo mostra `exit null`; o mapa continua honesto.
- **Etapa bloqueada**: o loop NUNCA inventa correção nem estica tentativas — para e nomeia a pendência (mesma regra de "bloqueio: nunca encerre calado" do ciclo de entrega).
- **Estado corrompido**: `carregarEstado` cai no estado inicial sem lançar.

## Testes

`quality/test/loop.test.mjs` — decisão pura (ordem do manifesto, pulo de convergidas, bloqueada, teto), ciclo completo verificar→corrigir com executor fake, persistência/reset, e o CLI ponta a ponta (`pronto`, `bloqueada`, `teto`, `--tick`/`--status`, `--reset`, manifesto ilegível → exit 2).
