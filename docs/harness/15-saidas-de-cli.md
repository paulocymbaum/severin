---
titulo: Saídas de CLI — help, erro de uso, exit code e linha de veredito
atualizado: 2026-12-11
fontes: [quality/lib/cli.mjs, quality/lib/report.mjs, quality/test/saidas-cli.test.mjs, quality/test/saidas-gates.test.mjs, bin/chiros-swe-loop-harness.mjs]
---

# 15. Saídas de CLI — help, erro de uso, exit code e linha de veredito

> Todo CLI do harness responde `--help` no stdout com exit 0, recusa pedido inválido no stderr com exit 2
> **antes de executar qualquer coisa**, e imprime cada veredito com `arquivo:linha` na frente da linha.
> A regra mora em `quality/lib/cli.mjs` (CLIs) e `quality/lib/report.mjs` (vereditos) e é fechada por teste
> ponta a ponta: CLI novo entra na lista de `quality/test/saidas-cli.test.mjs` e ganha os dois contratos.

## Por que

O inventário de 2026-12 (branch `feat/saidas-de-cli`) achou 23 CLIs que leem `process.argv`. Só 4 respondiam
`--help`; os outros tratavam a flag de três maneiras, todas ruins:

- **Ignorada, e o script executava**: `seed-harness-cards --help` criava cards no Jira de verdade,
  `test-integracao --help` rodava a integração real, `sync-clinerules --help` regravava `.clinerules/`,
  `perf-compara --help` rodava o bench.
- **Tomada como argumento posicional**: `harness-init --help` criava um diretório chamado `--help`;
  `graphify-build --help` iniciava a extração do grafo.
- **Engolida com saída enganosa**: `validate-testes --help` respondia "Nenhum arquivo de teste encontrado."
  com exit 0.

Erro de uso ora saía no stdout, ora no stderr; o exit era 1 num script e 2 no outro para o mesmo erro. E os
vereditos dos gates escondiam a localização: o gate sabia a linha e não a passava, e o texto da mensagem
repetia o caminho no meio da frase em vez de abrir a linha com ele.

## A convenção

| Exit | Quando | Onde vai |
|---|---|---|
| `0` | pedido atendido — inclui `--help` e `-h` | resultado e help no **stdout** |
| `1` | executou e falhou, ou o veredito é negativo (gates reprovados, validação, registro não encontrado, credencial ausente, exceção) | motivo no **stderr** |
| `2` | pedido inválido — **não executou**: argumento ausente, comando ou flag desconhecida, valor fora da lista, flags incompatíveis, caminho de entrada inexistente ou ilegível, diretório sem `backlog.json` | motivo + linha `Uso:` no **stderr** |
| `3+` | código próprio do CLI, documentado no `--help` (ex.: `backlog next` → `3` = travada) | conforme o CLI |

Regras que valem para todos:

1. **Com exit diferente de 0 o stdout fica vazio.** Ele é da máquina (`--json`, veredito, tabela).
2. **`--help` é a primeira coisa checada**, antes de carregar `.env`, criar diretório ou chamar serviço.
3. **Erro de uso nomeia o problema** na primeira linha e aponta para `--help`; não despeja o help inteiro.
4. **Hooks não seguem esta tabela.** `exit 2` de hook é o protocolo do host (bloqueio) — doc 03.

Hooks do Claude Code e do Cline continuam com `exit 2` = bloqueio; o que mudou para eles é a linha de
veredito (abaixo).

## Help

`--help` e `-h` valem em qualquer posição da linha de comando e devolvem o mesmo texto:

```text
Uso: node quality/delivery/eval.mjs <dir> <task-id> [--baseline]

Roda os gates gravados na tarefa do backlog de entrega, sem shell (executa os comandos diretamente).

Opções:
  --baseline  prova de falha: registra quantos gates falham ANTES de implementar (qualquer resultado sai 0)

Códigos de saída:
  0  todos os gates passaram (com --baseline, sempre)
  1  algum gate falhou, ou a tarefa não foi encontrada
  2  pedido inválido: argumento ausente, flag desconhecida, diretório sem backlog.json
```

Um CLI com várias formas de chamar lista uma linha por forma, alinhadas sob o `Uso:`. Toda seção é opcional
menos `Códigos de saída`: **todo help diz o que cada exit significa**.

## Erro de uso

Três linhas, no stderr, e exit 2:

```text
✗ nível inválido: "rápido". Valores: rapido, rotina, completo
Uso: node quality/run.mjs [--risk] [--tier rapido|rotina|completo] [--relatorio] [--files a,b] [--base <ref>] [--session <id>] [--pacote] [--fix] [--json]
Use --help para ver todas as opções.
```

A primeira linha sempre diz **o que** está errado e, quando faz sentido, **quais são os valores aceitos**.

## Linha de veredito

```
<ícone> <STATUS>   [gate] arquivo:linha: mensagem
```

```text
❌ REPROVADO [optional-chaining] quality/lib/anti-loop.mjs:12: optional chaining (`?.`) funde funções na medição do lizard — use forma explícita (a && a.b): return raiz?.sessao ? raiz : {};
⚠️ ALERTA    [complexidade] quality/lib/report.mjs:42: renderLine tem complexidade ciclomática 12 (meta 10). Considere simplificar.
✅ APROVADO  [tamanho] quality/lib/hosts.mjs: 221 linhas não vazias (limite 400).
```

- A localização é do **renderizador** (`renderLine`): quem sabe a linha repassa `line` em `params`, e o
  modelo do catálogo **não** carrega o caminho do próprio arquivo. O terminal do IDE transforma
  `arquivo:linha` em link.
- Com reprovação, o relatório do nível fecha com a contagem por gate e o comando de reexecução:

```text
Resultado (nível rápido): 52 reprovado(s), 506 aprovado(s), 187 alerta(s). Corrija os itens reprovados antes de concluir.
Reprovados por gate: optional-chaining (52).
Depois de corrigir, rode de novo: node quality/run.mjs --tier rapido
```

- **Chave fora do catálogo não derruba o relatório**: vira uma linha visível com o mesmo status
  (`Mensagem ausente no catálogo (<chave>)`). Antes, `camada.unmeasured`, `lint.fail`, `vet.pass` e
  `vet.fail` não existiam e faziam o `run.mjs` abortar com stack trace justamente nos caminhos de falha.

## Tabela por CLI

Em todos: `0` atendido · `1` falhou ou veredito negativo · `2` pedido inválido. O texto completo de cada um está no próprio `--help`.

| CLI | Uso (resumo) | Código próprio |
|---|---|---|
| `bin/chiros-swe-loop-harness.mjs` | `init <destino>` · `sync [destino]` · `doctor [destino] [--sem-cache] [--recalcular-recursos]` · `hosts [destino] [--json]` · `tools [destino] [--install] [--json]` · `--version` (no pacote: nome e versão; num hospedeiro semeado: `chiros-swe-loop-harness <versão que semeou>`, de `quality/semeadura.json` — nunca a versão do projeto do dono) | sem argumentos: help, exit 0 |
| `bin/chiros-swe-loop-harness.mjs doctor` — bloco **versão** | `✓ harness v1.1.2 em dia com o pacote em execução` · `⚠ host desatualizado: semeado com v1.1.0, pacote em execução v1.1.2 — rode: npx -y chiros-swe-loop-harness@1.1.2 init .` · `⚠ harness semeado por versão anterior a v1.1.2 (sem quality/semeadura.json)` · `· versão: não é um hospedeiro do harness` | offline por padrão; `--registro` compara também com a última versão no npm (rede; `npm` inacessível = "não auditado"). Avisos não mudam o exit (diagnóstico); num destino sem `quality/lib` nada é gravado nele (cache em `~/.config/chiros-swe-loop-harness`) |
| `bin/chiros-swe-loop-harness.mjs doctor` — bloco **recursos** (ADR-0005) | `✓ recursos: RAM 18,9 GB total / 13,8 GB livre · 16 CPUs · cgroup do pai: ilimitado` · `modo padrao → teto 3862 MB · CPU 400% · 4 grupos · heap 643 MB · self-tests conc. 5 · fator de tempo 2` · `escopo cgroup: disponível (teto duro por run)` · `origem: memoriaMaxMB=derivado, … · política: fração de memória 0.2, de CPU 0.25` · `arquivo local: ~/.config/chiros-swe-loop-harness/recursos.json (modo padrao; recalcular: doctor --recalcular-recursos)` | o `init` grava o arquivo local se não existir e nunca sobrescreve a escolha do dono |
| `bin/chiros-swe-loop-harness.mjs tools` (ADR-0009) | plano das ferramentas que os gates precisam (perfil do destino + gatilhos de arquivo + `quality/config/ferramentas.json`); `--install` instala só as faltantes; `--json` devolve `{ destino, ferramentas, faltantes, resultados }` | exit **0 só se, ao fim do comando, toda ferramenta derivada está presente** (sem `--install`: o plano; com: o resultado — `manual` e `falhou` continuam faltando) · `1` também quando o registro está ausente ("não auditado") · `2` quando o destino não é um hospedeiro (sem `quality/`) |
| `quality/run.mjs` | `--risk` · `--tier <nível>` · `--relatorio` · `--fix` (+ `--files`, `--base`, `--session`, `--pacote`, `--json`, `--migration-override`) | — |
| `quality/version/notas-de-release.mjs` | `--versao <0.13.0> [--anterior <v0.12.0>] [--repo <slug>] < commits` | — |
| `quality/version/publish-level.mjs` | `[--arquivos <lista>] < commits` — nível de bump do pacote (`major`, `minor`, `patch` ou `nenhuma`) | — |
| `quality/baseline.mjs` | `--write` ou `--check` (+ `--full`, `--json`, `--migration-override`) | — |
| `quality/loop.mjs` | `[--manifesto <arquivo>] [--tick \| --status \| --reset] [--teto <n>] [--json]` | — |
| `quality/delivery/adr.mjs` | `novo "<título>"` · `status <ADR-NNNN> <status>` · `listar` | — |
| `quality/delivery/backlog.mjs` | `init` · `status` · `next` · `render` · `validate` · `mark` · `homologar`, sempre com `<dir>` | `3` = `next` travada |
| `quality/delivery/compactar-entregas.mjs` | `<dir> [--archive-evidence]` | — |
| `quality/delivery/eval.mjs` | `<dir> <task-id> [--baseline]` | — |
| `quality/delivery/handoff.mjs` | `validate <arquivo.md>` · `gravar <arquivo.md>` · `fatos <dir> [ID]` | — |
| `quality/delivery/integridade.mjs` | `<dir>` | — |
| `quality/delivery/overflow-roadmap.mjs` | `<slug> [--dry-run] [--remove-evidence] [--force]` | — |
| `quality/delivery/test-hygiene.mjs` | `[<alvo>...] [--tests-only \| --deps-only]` | — |
| `quality/delivery/validate-testes.mjs` | `[<glob>...]` | — |
| `quality/agents/graphify-build.mjs` | `[--update]` | — |
| `quality/agents/sync-clinerules.mjs` | `[--check]` | — |
| `quality/agents/sync-skills.mjs` | `[--check]` | — |
| `quality/hooks/capturar-payload.mjs` | `<host> [evento]` (lê o stdin do hook do host) | — |
| `scripts/harness-init.mjs` | `<destino> [--nome <projeto>] [--hosts <a,b,all>] [--locale <en|pt-BR|es>] [--merge-em-main] [--reset-perfil]` | re-init PRESERVA o perfil do dono (mescla só `locale`/`mergeEmMain` da invocação; `--reset-perfil` sobrescreve de propósito). **Nunca substitui arquivo do dono:** `.gitignore` e `.claude/settings.json` são MESCLADOS (permissões, hooks e chaves suas intactos; entradas do harness repostas em dia — `quality/lib/claude-settings.mjs`). Grava `quality/semeadura.json` — versão do harness que semeou + arquivos/diretórios gravados; **commit junto com o seed**; idioma padrão = o do AMBIENTE (LANG), não mais en fixo; **remove o seed ANTIGO** que o núcleo não semeia mais (self-tests velhos quebravam contra o lib novo — arquivo do dono fica): do repo-fonte compara com a árvore; **do PACOTE npm (npx), compara pelo manifesto publicado `quality/config/material-legado.json`** (regenerar: `node scripts/dev/material-legado.mjs`; drift barrado no package.test.mjs) — sem fonte a limpeza é pulada com aviso, nunca crasha (statSync sem guarda derrubava o init em hosts pré-v1.1.2 antes do semeadura.json; JARBAS, 2026-12-21) (é o que `--version` mostra no host e o que isenta o material do harness dos gates de código) |
| `scripts/prova-dados.mjs` | sem argumentos (inventário) · `--atual` · `--hash <h>` (+ `--tier`, `--scope`, `--json`, `--strict`) | — |
| `scripts/test-map.mjs` | `<arquivo|diretório>...` ou `--diff [base]` (+ `--json`, `--strict`, `--sem-grafo`, `--sem-cache`) | — |
| `scripts/tracker/seed-harness-cards.mjs` | `[--dry-run]` | — |
| `scripts/tracker/sync-context.mjs` | `<dir> <taskId>` ou `<dir> --all \| --epic \| --audit` (+ `--status`, `--feature`, `--versao`, `--categoria`) | — |
| `scripts/tracker/test-integracao.mjs` | `[--limpar]` | — (só no repositório: executa a suíte de integração que não vai ao hospedeiro) |
| `scripts/dev/liberar-portas.mjs` | `<porta|inicio-fim>... [--dry-run] [--force] [--wait <ms>]` | `3` = só contêiner (`docker-proxy`) |
| `scripts/perf-compara.mjs` | `[--arquivos N]` | — (só no repositório: bench do motor) |

`scripts/tracker/test-funcional.mjs` e `scripts/tracker/ensure-statuses.mjs` não leem argumentos: não estão na lista.

## Como ligar um CLI novo

```js
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, lerPosicionais, primeiroMotivo } from '../lib/cli.mjs';

const AJUDA = textoAjuda({
  programa: 'node quality/x.mjs', usos: '<dir> [--json]', descricao: '…', opcoes: [['--json', '…']],
  codigos: [['0', '…'], ['1', '…'], ['2', '…']],
});

const argv = process.argv.slice(2);
if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
const { motivo, dados: [dir] } = lerPosicionais(argv, { obrigatorios: ['<dir>'], aceitas: ['--json'] });
const problema = motivo || primeiroMotivo([[dir && !fs.existsSync(dir), `diretório não encontrado: ${dir}`]]);
if (problema) usoInvalido(problema, AJUDA);
```

- `textoAjuda` monta o help; seção vazia não aparece.
- `lerPosicionais` é para o CLI de posicionais (`<dir> <id> [flags…]`); `problemasComuns`, para o CLI só de flags
  ou por comando (com a tabela de flags aceitas em cada um).
- `primeiroMotivo` devolve a mensagem da primeira regra violada numa tabela `[condição, motivo]`.
- `temChave(COMANDOS, cmd)` no despacho por nome: `COMANDOS['constructor']` não pode virar comando.
- `rodarCli(main)` fecha o ciclo: o código devolvido é o exit; exceção vira motivo no stderr e exit 1
  (a pilha só com `QUALITY_STACK=1`).
- **Função legada não cresce** — o ratchet de complexidade reprova. Help e validação entram em funções novas,
  fora do `main` que já existia.
- Para o CLI entrar na garantia, acrescente o caminho em `CLIS`, em `quality/test/saidas-cli.test.mjs`.

## O que mudou de comportamento

Além do formato, estes contratos antigos mudaram. Todos têm teste.

| Onde | Antes | Agora |
|---|---|---|
| `--help` em `harness-init`, `seed-harness-cards`, `test-integracao`, `sync-clinerules`, `perf-compara`, `graphify-build` | executava o script: criava um diretório `--help`, criava cards no Jira, rodava a integração real, regravava `.clinerules/`, extraía o grafo, rodava o bench | help no stdout, exit 0, sem efeito colateral |
| `validate-testes --help` | "Nenhum arquivo de teste encontrado." com exit 0 | help, exit 0 |
| `test-hygiene --tests-only --deps-only` | não varria nada e respondia "nenhum problema encontrado" com exit 0 | exit 2 (as flags são exclusivas) |
| `run.mjs --relatorio --migration-override` | a flag era ignorada em silêncio | exit 2 |
| `run.mjs` sem argumentos, ou com flag ou nível desconhecido | help no stdout (exit 0 ou 2) | motivo no stderr, exit 2 |
| erro de uso em `adr`, `backlog`, `eval`, `integridade`, `compactar-entregas`, `overflow-roadmap`, `sync-context`, `harness-init`, `liberar-portas` | exit 1 | exit 2 |
| `adr status` com valor fora da lista; `backlog mark --status` fora da lista; `mark --status blocked` sem `--motivo` | exit 1 | exit 2 |
| `sync-clinerules --check` com divergência | exit 2 | exit 1 (veredito negativo de um verificador) |
| `graphify-build` sem o graphify no PATH | exit 2 | exit 1 |
| `liberar-portas` com contêiner na porta | exit 2 | exit 3 |
| `prova-dados` sem argumentos | avaliava a árvore atual | inventário das evidências (o que a skill e o cabeçalho sempre disseram) |
| `chiros-swe-loop-harness init --nome X` sem destino | o valor de `--nome` era tomado como destino | exit 2 |
| `adr`/`backlog`/`handoff`/`chiros-swe-loop-harness` com `constructor` ou outra chave do protótipo no lugar do comando | executava a função herdada | "comando desconhecido", exit 2 |
| exceção não tratada em qualquer CLI | stack trace e exit 2 | motivo no stderr e exit 1 |

## Vereditos: o que mudou

| Onde | Antes | Agora |
|---|---|---|
| Linha de veredito com arquivo | `❌ REPROVADO [fronteiras] Importação proibida em lib/a.dart:1: …` | `❌ REPROVADO [fronteiras] lib/a.dart:1: Importação proibida: …` |
| Segredos, optional chaining e pins de actions | não repassavam a linha | `arquivo:linha` (o gate já percorria as linhas) |
| Chave fora do catálogo (`camada.unmeasured`, `lint.fail`, `vet.pass`, `vet.fail`) | `Mensagem ausente no catálogo` como exceção: o `run.mjs` abortava | linha visível com o mesmo status; o relatório continua |
| Formato e supply chain nas stacks que não são Dart | `— está formatado (dart format).` e `Rode: dart format —` para .NET, C++, Go e Rust | a ferramenta certa: `cargo fmt sem pendências em Rust.`, `gofmt reprovou 2 arquivo(s) Go: a.go, b.go…` |
| `osv.*` | `—: vulnerabilidade(s) … (osv-scanner exit 1)` mesmo quando quem rodou foi `cargo audit` | `cargo audit: vulnerabilidade conhecida nas dependências (Rust) — atualize as versões.` |
| Testes C++ (`ctest`) sem `detail` | `Testes de C++ reprovados (—).` | `Testes de C++ reprovados (suite).` |
| Fechamento do relatório com reprovação | só o sumário | sumário + `Reprovados por gate: …` + `Depois de corrigir, rode de novo: …` |

## Testes

| Arquivo | Fecha o quê |
|---|---|
| `quality/test/cli.test.mjs` | o helper: formato do help, erro de uso, flags, posicionais, e os exit codes em processo filho real |
| `quality/test/saidas-cli.test.mjs` | os 23 CLIs, ponta a ponta em processo real: `--help`/`-h` e flag inválida, sem efeito colateral |
| `quality/test/saidas-gates.test.mjs` | a linha de veredito: localização na frente, sem repetição, chave ausente não aborta, gates repassando a linha, fechamento por gate |
| `quality/test/messages.test.mjs` | o catálogo cobre toda chave usada no núcleo (varredura recursiva, inclusive `lib/runners`) e todo placeholder tem valor no call site |
