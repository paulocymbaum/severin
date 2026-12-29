---
titulo: Busca de código e economia de tokens
atualizado: 2026-12-11
fontes: [quality/hooks/pre-bash-dispatch.mjs, quality/lib/search-guard.mjs, quality/lib/search-message.mjs, quality/lib/rtk-rewrite.mjs, quality/hooks/pre-bash-rtk.mjs, quality/hooks/pre-search-graphify.mjs, quality/hooks/post-search-graphify.mjs, quality/agents/graphify-build.mjs, quality/lib/opencode-bridge.mjs, quality/lib/cline-bridge.mjs, quality/lib/hosts.mjs]
---

# 4. Busca de código e economia de tokens

## Propósito

Em um repo de ~5,8 mil arquivos, busca bruta (`Grep`, `Glob **`, `grep -r`, `rg`, `find -name`) devolve páginas de ruído e custa tokens. O harness incentiva o **grafo do graphify** como primeira consulta, filtra a saída do shell com **rtk** e mantém o grafo atualizado após cada edição — tudo por hook, sem depender da memória do agente.

## Quando dispara

Tudo no `PreToolUse`/`PostToolUse` de `Bash`, `Grep`, `Glob` — concentrados no **despachante único** `pre-bash-dispatch.mjs` (um processo em vez de quatro: ~28 ms contra ~240 ms de CPU por chamada). Etapas em ordem, **a primeira decisão vence**, cada etapa com falha aberta (bug numa etapa nunca derruba as outras):

1. **Guarda de busca** (Grep, Glob e Bash) — graphify primeiro;
2. **Evidência de commit/push/deploy** (Bash) — doc 10 e abaixo;
3. **Gitflow** (Bash) — doc 05;
4. **Reescrita rtk** (Bash, só se ninguém decidiu antes).

**A mesma guarda vale nos hosts com adapter** — cada um roteia a própria ferramenta para os mesmos hooks: Claude Code (settings.json, `Bash|Shell|Grep|Glob`), Cline (`cline-pre-tool-use` para `execute_command`/`search_files`/`list_files`) e OpenCode (a ponte roteia `grep`/`glob` da V2 para o despachante e roda `post-search-graphify` depois de um comando graphify). O contrato completo por host — hooks, skills, regras e papéis — está no doc 11 (decisão no ADR-0006).

## Peças e arquivos

| Arquivo | Responsabilidade |
|---|---|
| `quality/hooks/pre-bash-dispatch.mjs` | Despachante: lê o payload uma vez e roda as 4 etapas em ordem |
| `quality/lib/search-guard.mjs` | Política pura da guarda de busca (modos, janela, isenções); `graphStatus`/`staleFiles` dizem quando o grafo envelheceu |
| `quality/lib/search-message.mjs` | Mensagem pt-BR da dica/negação — dica e bloqueio avisam quantos arquivos envelheceram depois do grafo |
| `quality/hooks/pre-search-graphify.mjs` / `post-search-graphify.mjs` | Pre (avalia) e Post (registra consulta bem-sucedida e abre a janela) |
| `quality/agents/graphify-build.mjs` | Build/update do grafo sob teto de memória/CPU, sem chave de API |
| `quality/hooks/post-edit-graphify.mjs` | Depois de editar código, atualiza o grafo em fundo (debounce de 10 min) — **em todos os hosts com adapter** |
| `quality/lib/opencode-bridge.mjs` | Ponte do OpenCode: shell e busca pelo despachante, pós-edição + grafo em cada arquivo, pós-bash (graphify/gitflow) |
| `quality/lib/rtk-rewrite.mjs` + `quality/hooks/pre-bash-rtk.mjs` | Reescrita de comandos ruidosos para `rtk <cmd>` |
| `quality/.state/graphify-guard.json` | Estado por sessão: última consulta bem-sucedida, dica já dada |

### Cobertura da busca por host

| Host | Guarda de busca (Grep→graphify) | Grafo atualiza nas edições | Como |
|---|---|---|---|
| Claude Code | ✔ | ✔ | hooks nativos no settings.json |
| Cline (extensão e CLI) | ✔ (`execute_command`/`search_files`/`list_files`) | ✔ | `.clinerules/hooks` → cline-bridge |
| OpenCode | ✔ (`grep`/`glob` da V2) | ✔ (esteira de edição completa na ponte) | `.opencode/plugins` → opencode-bridge |
| Cursor | ✔ | ✔ | importa os hooks do Claude Code de `.claude/settings.json` (Third-Party Imports, ADR-0001) |
| VS Code (Copilot), Kiro, Antigravity, Codex, Kimi, JetBrains | — (sem adapter de hooks no harness) | — | carrier aponta AGENTS.md — a regra de graphify primeiro chega pelo contexto; gates via CLI |

Adapter novo só com o host instalado para validar (o payload de hooks de cada vendor é dado, não código).

## Exemplo SaaS passo a passo

```mermaid
flowchart TD
  CMD["Bash / Grep / Glob"] --> D{"despachante<br/>pre-bash-dispatch"}
  D --> SG{"busca bruta sem<br/>consulta ao grafo na janela?"}
  SG -- "não / busca isenta (*.md, *.json…)" --> EV
  SG -- "strict + Claude" --> DENY["deny: consulta o grafo primeiro"]
  SG -- "soft (padrão)" --> NUDGE["dica UMA vez por janela<br/>e a busca segue"]
  DENY --> GQ["graphify query / explain /<br/>path / affected"]
  GQ --> OK["PostToolUse registra a consulta<br/>e abre a janela de 30 min"]
  OK --> EV{"Bash: commit, push ou deploy?"}
  NUDGE --> EV
  EV -- sim --> EVI{"evidência aprovada do nível<br/>exigido para o hash atual?"}
  EVI -- "não" --> BLK["bloqueia e indica o nível a rodar"]
  EVI -- sim --> GF
  EV -- não --> GF{"comando git mutante?"}
  GF -- sim --> GFLOW["matriz do gitflow (doc 05)"]
  GF -- não --> RTK["reescreve para rtk <cmd><br/>(se o comando é ruidoso)"]
  GFLOW --> RTK
```

**Janela de 30 minutos** (`WINDOW_MS` em `search-guard.mjs`): abre só depois de uma consulta ao graphify que **terminou com sucesso e trouxe resultado** (registrada pelo `post-search-graphify.mjs`; o Pre nunca registra — antes de rodar não dá para saber). Busca fora de código (`docs/`, `*.md`, `*.json`) é isenta; `Read` de arquivo específico nunca é tratado como busca.

**Modos** (`GRAPHIFY_HOOK_MODE` no ambiente **antes** de abrir o agente; `GRAPHIFY_HOOK_STRICT=0|1` também aceito): `soft` (padrão) dica única por janela e segue; `strict` nega a busca bruta no Claude Code até haver consulta — no Cline vira dica a cada busca, porque `cancel` lá **aborta a tarefa inteira**; `off` desliga. Sem grafo ou sem a CLI, nada acontece (falha aberta).

**Evidência antes de commit/push/deploy** (`pre-bash.mjs`): exige evidência aprovada do nível exigido para o hash exato da árvore (doc 10); `deploy` com risco alto/crítico e `commit` com risco crítico viram `ask` (confirmação humana); flags de custo no deploy (ex.: `--memory`) também pedem `ask`. O comando real é reconhecido também envolvido: `timeout 60 git push`, `sudo -u`, `nice`, `xargs`, `flock`, `env VAR=…`, `bash -lc "…"`, `eval`, subshell `(…)`, grupo `{ …; }` e `then`/`do`/`until`/`while`/`!` — sempre pela mesma função (`programas` em `quality/lib/shell.mjs`) que a guarda de gitflow lê. `echo "git push"`, `git status` e `--dry-run` não contam.

**Reescrita rtk:** no Claude Code o `pre-bash-rtk.mjs` delega ao `rtk hook claude`; no Cline CLI/SDK o mesmo hook reescreve via `overrideInput`; na extensão VS Code do Cline (sem reescrita) a regra é o agente prefixar sozinho (`rtk git status`, `rtk test <cmd>`…). Sem binário `rtk` ou com `RTK_DISABLED=1`, não faz nada.

## Comandos do grafo

```bash
graphify query "SplashScreen"                 # onde fica / como funciona
graphify path "A" "B"                          # como A chega em B
graphify explain "símbolo ou arquivo"          # o que é
graphify affected "símbolo"                    # o que quebra se mudar
node quality/agents/graphify-build.mjs         # primeiro build (sempre --code-only no extract solto)
node quality/agents/graphify-build.mjs --update  # depois de editar código
```

Consulte por **identificador exato**, não por frase. Em Dart o extrator não traz linha — localize com `rtk grep -n "<símbolo>" <arquivo>` ou `Read` curto.

## Modos de falha e runbook

- **Busca negada no modo strict:** rodar um `graphify query` bem-sucedido; a janela abre e a busca passa.
- **Dica repetindo a cada busca no Cline:** comportamento esperado do strict adaptado; use `GRAPHIFY_HOOK_MODE=off` se incomodar.
- **Grafo velho:** `--update` (o hook de edição faz sozinho em fundo); grafo ausente: build completo.
- **"Por que o agente usou Grep e não o graphify?"** — três causas reais, em ordem de frequência: (1) o **grafo estava velho** (sessão longa sem atualizar: graphify responderia um mundo sem os símbolos novos — grep era a escolha certa, e a dica do SessionStart aponta o `--update`, falha aberta); (2) o **plugin em execução era de uma versão anterior** — no 2.5.1 o servidor recarrega o plugin quando a ponte muda no disco (doc 11), mas um hospedeiro cujo `init`/upgrade não regravou a ponte continua na antiga: `chiros-swe-loop-harness init` põe a ponte em dia e a recarga é automática (sinal de que a ponte nova está ativa: o resultado da edição traz o bloco `[harness]`); (3) a busca era **por conteúdo** (regex, string literal) — aí grep é a ferramenta certa e a própria guarda libera depois de uma consulta ao grafo na janela. Diagnóstico: `node -e "import('./quality/lib/search-guard.mjs').then(m => console.log(m.graphStatus('.')))"` diz `ausente/velho/ok`.
- **rtk engoliu saída que eu precisava crua:** `rtk proxy <cmd>`; métricas: `rtk gain`; oportunidades perdidas: `rtk discover`.

## Testes que provam o comportamento

`node --test quality/test/search-guard.test.mjs` (modos e janela) · `node --test quality/test/hooks.test.mjs` (evidência do pre-bash e reescrita) · `node --test quality/test/shell-guard.test.mjs` (commit/push envolvido, nas duas guardas) · `node --test quality/test/opencode-ponte.test.mjs` (paridade da ponte do OpenCode: busca, pós-edição, grafo) · `node --test quality/test/graph-freshness.test.mjs` (lock do update por liveness).

## Fontes

- [pre-bash-dispatch.mjs](../../quality/hooks/pre-bash-dispatch.mjs) · [search-guard.mjs](../../quality/lib/search-guard.mjs) · [rtk-rewrite.mjs](../../quality/lib/rtk-rewrite.mjs)
- [opencode-bridge.mjs](../../quality/lib/opencode-bridge.mjs) · [cline-bridge.mjs](../../quality/lib/cline-bridge.mjs) · [hosts.mjs](../../quality/lib/hosts.mjs) (cobertura por host)
- Skill [busca-de-codigo](../../.claude/skills/busca-de-codigo/SKILL.md) · regra [economia-de-tokens](../../.claude/rules/economia-de-tokens.md)

