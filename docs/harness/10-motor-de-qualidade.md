---
titulo: Motor de qualidade (quality/run.mjs)
atualizado: 2026-12-11
fontes: [quality/run.mjs, quality/lib/tiers.mjs, quality/lib/recursos.mjs, quality/lib/admissao.mjs, quality/lib/vigia.mjs, quality/lib/limits.mjs, quality/config/resources.json, quality/hooks/git-pre-commit.mjs, QUALITY.md]
---

# 10. Motor de qualidade

## Propósito

O motor (`quality/run.mjs`) mede o diff com **gates determinísticos** (tamanho, complexidade, fronteiras, supressões, lint, tipos, testes, cobertura do diff), classifica o **risco** em dois eixos e escolhe o **nível de teste** exigido. É a base dos outros workflows do harness: os hooks (docs 02–04), o pre-commit e a entrega em ciclo (doc 07) só executam o motor — nunca replicam suas regras.

## Quando dispara

- Hook `post-edit.mjs` a cada edição (nível **rápido**, só o arquivo editado) — doc 03.
- `git commit` via pre-commit local (`git-pre-commit.mjs`) — ver [Pre-commit](#pre-commit-local).
- `Stop`/`TaskComplete` da sessão (`stop.mjs`, nível automático da matriz) — doc 02.
- Entrega em ciclo: gate "nível de qualidade" dentro do `eval-gates.json` — doc 07.
- Gêmeo local da release (`release-bump.mjs` roda `--tier completo --base remote`) — doc 06.

## Peças e arquivos

| Arquivo | Responsabilidade |
|---|---|
| `quality/run.mjs` | CLI: risco, níveis, relatório, evidência |
| `quality/lib/relatorio.mjs` | `--relatorio`: avaliação completa por camada; sem camada aplicável no perfil → **fallback de camada única** (`repo`, árvore inteira + suíte do harness); self-tests com concorrência presa aos workers |
| `quality/lib/tiers.mjs` | Gates por nível, orçamento de tempo (`rapido` 60 s, `rotina` 270 s, `completo` 1 800 s) e **pool de grupos de camada** (um subprocesso por grupo, até `workers` em voo) |
| `quality/lib/risk.mjs` | Classificação de risco (eixos quebra × custo) |
| `quality/lib/gates/fast.mjs` | Gates estruturais rápidos do arquivo editado |
| `quality/lib/gates/duplicacao.mjs` + `quality/lib/clones.mjs` + `quality/lib/residuos.mjs` | Gate de duplicação estrutural e resíduos de IA (lote): clone exato (sha1 do corpo normalizado) e tipo idêntico → REPROVADO; quase-clone (Jaccard ≥ 0,85 no grupo do longName), cópia renomeada (type-3, nome diferente), nome repetido (≥ 3 arquivos), export especulativo sem uso repo-wide, código morto comentado, stub pendente (`TODO:`/`FIXME:`), exceção engolida sem explicação e nome genérico de LLM → ALERTA. Reusa a medição lizard do lote (zero spawn extra); thresholds em `thresholds.duplicacao` |
| `quality/lib/runners/{flutter,backend,typescript,common,backend-env}.mjs` | Execução por stack (Flutter/Dart, .NET, TS/pnpm, Python/uv) |
| `quality/lib/scope.mjs` | Escopo do diff (`--files`, `--session`, `--base`) |
| `quality/lib/autofix.mjs` | Autocorreção leve de gate/teste (`--fix`) — doc 03 |
| `quality/lib/state.mjs` + evidência | Evidência por hash da árvore em `quality/.state/evidence/` |
| `quality/lib/saude.mjs` + `quality/saude.mjs` | **Somente no repositório** (não vai ao hospedeiro): saúde da suíte do núcleo — chunks por diretório, TAP agregado, re-run em isolamento, ratchet de instáveis (≥3/5 rodadas → doente); CLI `node quality/saude.mjs` (doente → exit 1) |
| `quality/lib/sanitize.mjs` | Remoção de segredos/caminhos absolutos dos relatórios |
| `quality/lib/messages.mjs` + `quality/messages.{en,pt-BR,es}.json` | Mensagens dos gates em três idiomas (en default, pt-BR, es); o idioma vem do perfil (`locale`), com override `HARNESS_LOCALE` — e o contexto de sessão pede que o agente responda no idioma escolhido |
| `quality/config/thresholds.json` | Limites estruturais (espelha QUALITY.md §3) |
| Matriz de risco no perfil do hospedeiro (`riskMatrix`) | Regras de risco (globs + regex, fonte autoritativa); fallback legado: `config/risk-matrix.json` |
| `quality/config/resources.json` | Política de recursos (frações e tetos) — os VALORES efetivos são derivados da máquina |
| `quality/lib/recursos.mjs` | Sonda de capacidade (RAM livre/total, CPUs, cgroup do pai) → orçamento derivado; arquivo local do dono (`~/.config/chiros-swe-loop-harness/recursos.json`); modos `eco|padrao|desempenho`; invariante `grupos × heap × 1,5 ≤ teto` |
| `quality/lib/admissao.mjs` | Vaga por run pesado na máquina (lease com pid vivo): sem vaga no prazo, degrada para eco com ALERTA; Stop espera por run do mesmo alvo (repo+hash) e reusa a evidência |
| `quality/lib/vigia.mjs` | Vigia destacado de órfãos: hook morto pelo host com marca presente → árvore do run morta (cgroup.procs do próprio escopo, ou árvore fotografada antes da morte); sem cgroup, mata o maior consumidor no teto de RSS |
| `quality/config/cost-table.json` | Preços de referência para o eixo de custo (R$) |
| `quality/lib/cost-job.mjs` | Gate de custo de Cloud Run Job agendado: task-timeout × tick → execuções em voo → vCPU-h/mês (QG-022) |
| `quality/lib/deploy-pendente.mjs` | Detector de deploy esquecido: homologação aprovada vs `deploy.md` (aviso no Stop, QG-027) |
| `quality/config/autofix.json` | Escopo da autocorreção (só código de gate/teste) |
| `quality/hooks/git-pre-commit.mjs` + `install.mjs` | Gates no `git commit` (substitui o CI `quality.yml`, desativado em 2026-10-31) |
| `quality/lib/gates/pokayoke/` + `docs/pokayoke-gates.md` | **Poka-yoke G10–G35**: 26 gates determinísticos mapeados das planilhas FMEA (frontend/backend-servidor) por modo de falha — rápido (G10–G20, código), rotina (G21–G25, G31–G32, G34–G35), completo (G26–G30 smoke, G33 artefato). Livro de regras anti-falso-positivo R1–R10, exceção auditável `pokayoke.allow` (lista no perfil, com prazo), veredito nasce em MEDIDA e vira BLOCK por `pokayoke.block` do perfil — e vale no wiring real para todos os gates, inclusive os de configuração; gate `grafia` (hygiene.mjs) reprova typo (distância de edição ≤ 2) dos termos protegidos pelo perfil — `grafia: ["pokayoke"]` neste repo; lista vazia no hospedeiro = gate desligado; baseline MEDIDA em `quality/.state/pokayoke/` + `node scripts/pokayoke-precision.mjs --status` (script do repositório do harness) |
| `quality/config/ferramentas.json` + `quality/lib/tools-dinamicas.mjs` + `chiros-swe-loop-harness tools [--install]` | **Ferramentas dinâmicas** (ADR-0009): plano mínimo = stacks do perfil do destino ∪ gatilhos de arquivo − instaladas; `node bin/chiros-swe-loop-harness.mjs tools [--install]` (comando autocontido com o bin que o init copia — o init NÃO altera o package.json do hospedeiro) instala só as faltantes (devDependency npm / uv / pip / cargo / go / manual), verifica versão mínima e grava `quality/.state/tools.json`; o lizard é resolvido pelo núcleo (`uvx --offline` com o pin de `quality/config/tools.json`). Exit 0 só com toda ferramenta derivada presente; registro ausente = "não auditado" |
| `quality/lib/profile-pokayoke.mjs` + `grafia` no perfil | Schema do bloco `pokayoke` (cada campo com forma: listas, regex que compila, versão x.y.z, URL) — config errada reprova na validação, nunca dentro do gate; `grafia` (lista de termos protegidos) alimenta o gate de grafia |
| `quality/semeadura.json` (do hospedeiro) + `ehSemeadoPeloHarness` (layers.mjs) | **Manifesto do que o init gravou no host**: versão do harness, arquivos e diretórios. Material do harness não é código do dono — os gates poka-yoke pulam esses arquivos e as métricas (complexidade, Halstead, duplicação, parâmetros, tamanho) só **reprovam no teto** neles (alerta de meta é ruído para quem não escreveu o código). Sem manifesto (repositório do harness) tudo é auditado. Arquivo medido sem nenhuma função é "medido, zero funções", nunca "não medido" |
| `quality/lib/debito-de-config.mjs` + seção no doctor | **Dívida de configuração**: código com banner AUTO-GENERATED fora do `generatedGlobs` (sugere o glob) e campos poka-yoke ausentes (smoke/artefato/authz — cada linha diz o campo que liga o gate ignorado). Defaults de gerados incluem skills vendidas (`**/.cursor/skills/**`, `**/.claude/skills/**`): dívida de terceiros não conta no ratchet do dono |
| `quality/lib/claude-settings.mjs` | Merge de `.claude/settings.json` do Claude Code: arquivo do dono intacto (chaves, escalares, hooks e permissões próprios), entradas do harness acrescentadas/repostas. Posse = caminho citado na entrada ∈ manifesto (ou item idêntico ao declarado); hook do dono em `.claude/hooks/` nunca é confundido com o do harness |
| `quality/lib/gates/hygiene.mjs` (G1 segredos) | Padrão de provedor (AWS, GitHub, GitLab, Slack, Google, OpenAI/Anthropic, Stripe, npm, JWT, chave privada…) = **fail**; atribuição genérica de literal longo a nome de segredo (`SECRET_KEY`, `accessToken`, `senha`…) = **warn**, nas linhas adicionadas de TODO arquivo vivo — inclusive `.md`/`.txt` e testes (com `GH_ACTIONS=false` este gate substitui o secret scanning do GitHub). Fixture evidentemente falsa passa: marcador em maiúsculas (`FAKE`, `EXAMPLE`, `MOCK`, `DUMMY`) ou token montado em runtime. Lista única de padrões (`SEGREDOS`), reusada pelo G33 |

## Exemplo SaaS passo a passo

```mermaid
flowchart TD
  I["node quality/run.mjs …"] --> M{"modo"}
  M -- "--risk" --> R["classifica o diff na matriz<br/>quebra × custo → nível exigido"]
  M -- "--tier N" --> T["roda os gates do nível<br/>nos arquivos do escopo"]
  M -- "--relatorio" --> F["todas as camadas (lento,<br/>só sob pedido explícito);<br/>sem camada aplicável → camada única"]
  R --> EV["grava evidência por hash<br/>quality/.state/evidence"]
  T --> EV
  EV -- "REPROVADO" --> U["agente corrige a causa<br/>(nunca afrouxa gate)"]
  EV -- "APROVADO" --> OK["evidência vale para<br/>o hash exato da árvore"]
```

O risco é o **máximo por eixo**: `breakage` casa por glob de caminho (migrations, regras Firestore, pagamentos, Terraform e workflows de deploy = **crítico**; módulos da API, `lib/core`, identidade/presença nas Functions = **alto**) e `cost` casa por regex no conteúdo adicionado (ex.: `--memory`, `tier=db-`, limites de quota = crítico/alto). **Job agendado de Cloud Run (QG-022):** `task-timeout ≥ intervalo do tick` ⇒ job nunca termina ⇒ **crítico** com a matemática (execuções em voo, vCPU-h/mês, R$ pelo `cost-table.json`); run-rate mensal acima de `thresholds.costJob.maxMonthlyBrl` ⇒ **alto**. Baixo/médio pedem **rápido** iterando e **rotina** entregando; alto pede **completo**; custo alto ou risco crítico pedem aprovação humana. `quality/**`, `.claude/**`, `**/*.md` e `docs/**` estão em `ignoreGlobs` — documentação não sobe risco.

## Entradas, saídas e estado

- **Entrada:** diff contra `--base` (padrão HEAD; `remote` = upstream de `origin/main`) ou escopo por `--files`/`--session`.
- **Escopo vazio:** árvore limpa no `rotina`/`completo` → ALERTA explícito (`escopo`/`scope.empty`) — aprovação sem medição é sinalizada, nunca silenciosa; o nível rápido não ganha alerta (caminho por arquivo dos hooks).
- **Saída:** relatório pt-BR no stdout (ou `--json`) com `APROVADO/REPROVADO/ALERTA/IGNORADO` por gate. `IGNORADO` = ferramenta ausente no ambiente (ex.: `osv-scanner ✘`) — **não é aprovação**.
- **Estado:** `quality/.state/evidence/` — a evidência vale **só para o hash exato da árvore**; editar depois invalida. É o que os hooks de commit/push/deploy conferem (docs 02 e 04).

## Comandos

```bash
node quality/run.mjs --risk                               # risco + nível exigido
node quality/run.mjs --tier rapido                        # iteração (hook de edição)
node quality/run.mjs --tier rotina                        # antes de concluir tarefa
node quality/run.mjs --tier completo --base remote        # entrega/release
node quality/run.mjs --relatorio                          # todas as camadas (lento)
node quality/run.mjs --tier completo --files a.ts,b.dart  # escopo por arquivo
node quality/run.mjs --fix                                # autocorreção de gate/teste
node quality/run.mjs --tier rotina --migration-override "motivo"  # modo migração
node quality/saude.mjs                                    # saúde da suíte (SÓ no repositório): ok/degradada/doente (doente → exit 1)
```

Limites estruturais (resumo de `thresholds.json`; catálogo completo em QUALITY.md §2–§3): arquivo ≤ 400 NLOC (+20 de tolerância); função com CC alvo 10 e teto 20 (C#/Python 15); função ≤ 60 NLOC (teto 120); ≤ 5 parâmetros; Halstead volume alvo 1500/teto 4000; cobertura do diff por camada (backend 85%, ocr 90%, demais 80–85%). Código **legado** tem tolerância própria (`legacyTolerance`) — o ratchet proíbe piorar, não exige consertar tudo de uma vez.

<a id="pre-commit-local"></a>

## Pre-commit local

`npm run hooks:install` grava `.git/hooks/pre-commit` → `git-pre-commit.mjs` (guarda de identidade de `main` + `run.mjs --fix` + `--tier rapido`; reprovado, bloqueia o commit) e `.git/hooks/pre-push` → `git-identity-guard.mjs` (push para `main` só da allowlist, semeada com o `user.email` do dono). Respeita `HARNESS_SKIP_QUALITY_GATES=1` para os gates e `git commit --no-verify` (bypass de emergência, não rotina).

## Variáveis de ambiente e configuração

| Variável | Efeito |
|---|---|
| `QUALITY_MEM_MAX_MB`, `QUALITY_CPU_QUOTA`, `QUALITY_WORKERS`, `QUALITY_NODE_HEAP_MB`, `QUALITY_GRUPOS`, `QUALITY_CONC_TESTES`, `QUALITY_TIME_FACTOR` | Sobrescrevem UM campo do orçamento derivado (origem vira `env` no `doctor`) |
| `QUALITY_MODO` e o arquivo local `~/.config/chiros-swe-loop-harness/recursos.json` | Modo `eco` (metade), `padrao` ou `desempenho` — criado pelo `init`/`doctor` com a capacidade medida; nunca sobrescrito por eles |
| `QUALITY_RESOURCES=off` | Desliga o teto (uso pontual); não desliga nenhum gate |
| `QUALITY_MAX_BUFFER_MB` | Teto da saída de cada filho lida em memória (padrão: 64 MB em modo limitado, 256 MB sem limites). Acima dele o `git diff` troca de caminho — por arquivo, ou hasheado de um arquivo temporário — e avisa; nunca segue com a saída truncada. Mude só para reproduzir o limite em teste |
| `HARNESS_SKIP_QUALITY_GATES=1` | Pula os gates do pre-commit |

O orçamento efetivo é **derivado da máquina** (ADR-0005): fração da RAM total contra fração do
disponível agora (o IDE guarda seu espaço), entre piso e teto da política, nunca acima do
`memory.max` herdado; `chiros-swe-loop-harness doctor` mostra a máquina, o orçamento e a origem de cada
número (`--recalcular-recursos` mede de novo). Runners de CI (`CI=true`) ganham perfis de
recursos sem escopo e com fator de tempo 1.

## Modos de falha e runbook

- **Gate REPROVADO no hook:** corrigir a causa apontada (`arquivo:linha:col`); nunca editar `quality/config/*`, `quality/messages.pt-BR.json` ou `quality/test/` para passar; supressão nova exige justificativa na entrega.
- **Aviso "o diff passa do teto do buffer do run()":** não é reprovação. A saída do `git diff` passou do teto lido em memória e o motor trocou de caminho sozinho — diff arquivo a arquivo, e hash da árvore lido do diff inteiro em arquivo temporário —, então o resultado continua completo e determinístico, só fica mais lento. Se aparecer sempre num repo, o diff é grande demais para a memória disponível: commitar em passos menores (assets binários em commit próprio) ou ampliar o limite de recursos.
- **Ferramenta ausente (`IGNORADO`):** não é aprovação; a entrega lista o que não foi medido.
- **Relatório vazio (perfil sem camadas aplicáveis):** o `--relatorio` cai no fallback de camada única (`repo`) — nunca sai com 0 seções; `--camadas` explícito mantém as seções vazias honestas.
- **Gate morto por memória (`tool.oom`):** o teto foi atingido de verdade. Suba a política em `quality/config/resources.json` (tetos) ou sobrescreva por máquina no arquivo local — nunca reduza o escopo do gate. Não usar `MemoryHigh`: sem swap ele estrangula em vez de encerrar.
- **ALERTA "máquina compartilhada" (`recursos.condividido`):** outra execução pesada segura a máquina e o run entrou em modo eco depois de esperar. Não é defeito do código; rode de novo quando a máquina abrir, ou aceite o ritmo menor.
- **Máquina travando mesmo assim:** rode `chiros-swe-loop-harness doctor` — confira o modo vigente, a origem de cada número e se o escopo cgroup está disponível. Máquina lenta de propósito: modo `eco` no arquivo local.
- **Pre-commit bloqueou:** o `--fix` pode ter normalizado arquivos (EOL, `dart format`, Biome seguro) — re-`git add` o que ele corrigiu antes de recommitar.
- **REPROVADO por job sempre em voo (QG-022):** reduza o `task-timeout`, afrouxe o tick do Scheduler ou justifique a sobreposição na entrega (fila com claim seguro); preços de referência em `quality/config/cost-table.json`, teto de run-rate em `thresholds.costJob`.

## Paridade Claude Code ↔ Cline

O motor é host-agnostic (um CLI). Muda só quem o chama e como o bloqueio chega: Claude recebe `exit 2` do hook; Cline recebe `contextModification`/`context` — doc 09.

## Testes que provam o comportamento

`node --test quality/test/hooks.test.mjs` (integração hook ↔ motor) e `node --test quality/test/autofix.test.mjs`; a suíte do motor vive em `quality/test/` NO REPOSITÓRIO (rode por arquivo, regra de comandos curtos) — hospedeiro não a recebe. Catálogo e limites completos: `QUALITY.md`.

**Divisão de responsabilidades (decisão do dono, 2026-12-19):** os self-tests do harness
(`quality/test/**`) ficam NO REPOSITÓRIO — o CI/runner do publish os executa; o hospedeiro
instalado recebe o MOTOR de gates + as validações do SISTEMA que o harness atua (runners por
stack do perfil, `test-map`, `prova-dados`, evidências), e NÃO recebe a suíte (`quality/test`,
`quality/integration`, `.claude/hooks/test`, os executores de teste do tracker e o CLI `saude`
ficam de fora — `BASE_EXCLUDES` no instalador; o gate `testes` simplesmente não existe num
hospedeiro sem suíte). As validações do sistema hospedeiro são as do PERFIL dele: lint/tipos/
testes por stack, fronteiras, PII, custo e os testes do próprio projeto hospedeiro. No
repositório, a suíte segue as regras da casa: skip com motivo, pins de idioma/política e
guardas (`testComGuarda`/`noRepoDoHarness`, `TEM_EXEMPLO`, tripwire `pins-ordem.test.mjs`).

## Fontes

- [quality/run.mjs](../../quality/run.mjs) · [QUALITY.md](../../quality/examples/exemplo-saas/docs/QUALITY.md)
- [thresholds.json](../../quality/config/thresholds.json) · [resources.json](../../quality/config/resources.json)
- [git-pre-commit.mjs](../../quality/hooks/git-pre-commit.mjs)


