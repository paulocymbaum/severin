---
titulo: Agentes e skills de processo
atualizado: 2026-12-11
fontes: [.claude/agents, .claude/hooks/handoff-subagente.mjs, quality/delivery/handoff.mjs, .claude/skills, .claude/rules/delegacao-de-subagentes.md, quality/lib/opencode-bridge.mjs, quality/lib/opencode-sessao.mjs, quality/lib/skills-index.mjs, quality/test/opencode-ponte.test.mjs, quality/test/opencode-sessao.test.mjs, quality/test/skills-projecao.test.mjs, AGENTS.md]
---

# 11. Agentes e skills de processo

## Propósito

Papéis delegáveis com restrição de ferramentas — **quem especifica não implementa, quem escreve o gate não implementa** — e skills que orquestram o ciclo pela sessão principal (subagente não dispara subagente). Cada delegação leva caminho completo, ids exatos, `git status` e a evidência de falha anterior; nenhum subagente herda o contexto da sessão.

## Quando dispara

No Claude Code, invocação explícita (`Agent tool` com `subagent_type=…`) nos pontos do ciclo (doc 07) ou nas rodadas de tarefa grande. Nos demais hosts não há subagente de papel: a sessão principal executa o papel lendo o arquivo (seção *Delegação por host*, abaixo). Skills de processo carregam pela descrição quando o pedido casa.

## Os 8 agentes (`.claude/agents/*.md`)

| Agente | Fase | Escreve | Nunca faz | `tools:` |
|---|---|---|---|---|
| `planejador` | rodada A de tarefas grandes | plano (ordem, `depends_on`, arquivos, risco) — devolve, não grava | editar arquivos | Read, Grep, Glob, Bash |
| `investigador-de-spec` | A | `specs/<ID>.md` com `Status: ready` | código de produção, gates, marcar done | + Write, Edit |
| `eval-gate-author` | B | gate tests em `quality/test/delivery/` + prova de falha `--baseline` | implementar produção, baixar critério de aceite | + Write, Edit |
| `implementador` | C | código e testes da tarefa (só o escopo) | editar spec/gate, marcar done por conta própria, mexer em mudança alheia | + Write, Edit |
| `eval-gate-fixer` | D | menor correção na causa + regressão | afrouxar asserção, forjar evidência manual | + Write, Edit |
| `avaliador-de-entrega` | E | laudo final (pronto / reparos / bloqueio) | editar código | Read, Grep, Glob, Bash |
| `revisor-de-dominio` | E (antes do PR) | relatório de domínio contra AGENTS.md + skills | editar arquivos | Read, Grep, Glob, Bash |
| `documentador` | F | docs de domínio + `entrega.md` | editar fora de `.md` | Read, Grep, Glob, Edit, Write, Bash |

O campo `tools:` não restringe caminhos — a restrição por fase é garantida pelo estado do `backlog.json` (doc 07) e pelos guardas; a identidade do agente é orientação.

## Delegação por host

Subagente de papel existe só no Claude Code. De um host para outro muda quem executa o papel e como o handoff é gravado (regra `.claude/rules/delegacao-de-subagentes.md`):

| Host | Quem executa o papel | Handoff |
|---|---|---|
| Claude Code | subagente (`Agent tool`, `subagent_type=<papel>`) | hook `SubagentStop` valida e grava |
| Cline (extensão VS Code/JetBrains) | sessão principal, lendo `.claude/agents/<papel>.md` | `node quality/delivery/handoff.mjs gravar <arquivo.md>` |
| Cline CLI e Desktop | sessão principal — **não** usar `spawn_agent`: é subagente genérico, sem arquivo de papel e sem hook, e pode disparar outros | idem |
| OpenCode | sessão principal: ele descobre `.claude/skills`, não `.claude/agents`; a config gerada nega `subagent` | idem |
| Codex, VS Code, Kiro, demais | sessão principal | idem |

No Claude Code vale o teto da regra (item 6): no máximo 3 subagentes simultâneos, um por tarefa — a skill o repete onde delega o investigador "para cada tarefa pendente", e o EG-AGENTES confere o número. No OpenCode o `subagent` é negado pela config gerada (seção abaixo), então o teto não se aplica.

Limites conhecidos (dez/2026, documentação oficial de cada fornecedor):

- **Codex** tem hooks com `SubagentStop` por `agent_type` em `.codex/hooks.json` (projeto confiável), mas a doc limita o timeout de command hooks a 1–3 s e exige confiança revisada. Adapter nativo só com o Codex instalado para validar; a decisão está na nota do host em `quality/lib/hosts.mjs`.
- **VS Code (Copilot)** tem Agent Hooks (um hook `Stop` com escopo de agente é tratado como `SubagentStop`); **Kiro** tem hooks de projeto em `.kiro/hooks/*.json`. Sem adapter nativo nesta versão.
- **OpenCode V2**: o plugin do harness foi conferido contra o loader e a API publicados no repositório do OpenCode (`Plugin.define` é identidade; o handler de `execute.before` recebe um evento mutável e bloqueia com `throw`; todo `.js` em `.opencode/plugin/` ou `.opencode/plugins/` é plugin e precisa de `default` com `id` + `setup`) **e validado no binário real** (opencode v2.5.1, o CLI que acompanha o Desktop): o plugin aparece como `active` na lista de plugins, e um `git commit` em `main` pedido a um agente volta para o modelo como `BLOQUEADO pelo harness do projeto: Commit direto em main é proibido`. Lá o plugin roda em **Bun**, onde `process.execPath` é o próprio binário do OpenCode: a ponte resolve o Node (>= 22) por `HARNESS_NODE`, PATH, caminhos fixos e nvm. Spawnar `process.execPath` — como a ponte fazia até a v0.9.6 — carrega o plugin, registra os hooks e nunca bloqueia. A ponte está em **paridade com o Claude Code** para busca e grafo: `grep`/`glob` da V2 passam pelo despachante (guarda de busca), e toda edição roda o `post-edit` **e** o `post-edit-graphify` — sem a paridade do grafo, uma sessão longa do OpenCode deixa o grafo velho e o graphify passa a responder um mundo sem os símbolos novos (doc 04, cobertura por host). O servidor **recarrega o plugin sozinho** quando muda um arquivo do grafo de dependências dele (medido no 2.5.1: `loading plugin` no log do servidor a cada edição da ponte) — a ponte nova vale na tool seguinte, sem reiniciar a sessão. Por isso a ponte tem que ficar executável a cada gravação: um estado intermediário quebrado falha o hook da próxima tool.
- No Claude Code um papel só dispara subagente com `Agent`/`Task` no `tools:` dele (nenhum papel do ciclo tem); a delegação automática é decidida pela `description`. Bloquear um agente específico na sessão principal é `permissions.deny`.

### Hosts sem adapter: estado medido e como desbloquear

Adapter nasce com o payload validado no host instalado — nunca especulado. Estado em 2026-12-11 (instalações desta máquina):

| Host | O que foi medido | O que falta |
|---|---|---|
| Cursor 3.24 | o workbench traz a maquinaria de hooks do Claude Code (`preToolUse`, `stop`, `subagentStop` e o protocolo `decision: block` → `followup_message`) | conferir numa sessão de agente que o import de `.claude/settings.json` está ligado por padrão e bloqueia um commit em `main` (ADR-0001) |
| Kiro 0.6.0 (agente 0.1.1, build de 16/11/2025) | o pacote só reconhece o caminho `.kiro/hooks/`; não executa hooks | uma versão do Kiro que execute hooks e uma sessão real |
| VS Code 1.150 | sem a extensão do Copilot Chat instalada (só `websearchforcopilot`) | instalar o Copilot Chat e rodar uma sessão de agente com Agent Hooks |
| Codex, Kimi Code CLI | não instalados | instalar e capturar o payload |

**Como capturar o payload (a sua parte):** aponte um hook de comando do host para `node quality/hooks/capturar-payload.mjs <host> [evento]`, rode **uma** sessão de agente que edite um arquivo e termine, e envie `quality/.state/hooks-captura/<host>.jsonl`. O arquivo fica fora do git e carrega trechos de código e comandos da sessão — apague depois de enviar. Com o payload em mãos, a ponte nova nasce com teste sobre o dado real, como `cline-bridge.mjs` e `opencode-bridge.mjs`.

### Skills por host

As skills moram em `.claude/skills/<tema>/SKILL.md` (instaladas em todo host) e cada host toma conhecimento delas de um jeito:

| Host | Como a skill chega ao modelo | De onde vem |
|---|---|---|
| Claude Code, OpenCode | loader nativo: descrição no contexto, corpo sob demanda | `.claude/skills/` |
| Cline | índice sempre no contexto: o modelo abre o `SKILL.md` indicado | `.clinerules/80-skills-e-agentes.md` (`sync-clinerules`) |
| Cursor, VS Code (Copilot), Kiro, Antigravity, JetBrains | índice no fim do carrier: o modelo abre o `SKILL.md` indicado | `carrierFor` + `secaoDeSkills` (`init` / `sync-skills`) |
| Codex, Kimi Code CLI | `AGENTS.md` §7 aponta para a tabela "Skills de processo" deste doc | mantida à mão (gate de sincronia) |

Uma fonte, N projeções (ADR-0006): o índice gerado dos frontmatters por `quality/lib/skills-index.mjs` leva a **matriz de decisão** curada no doc 11 (`lerSkillsComMatriz` — a coluna "Quando abrir" que o carrier e o `.clinerules/80` mostram é a mesma em todas as IDEs). O `init` grava os carriers com o índice; `node quality/agents/sync-skills.mjs` põe em dia o hospedeiro que acrescentou ou mudou uma skill (`--check` reprova divergência; `chiros-swe-loop-harness sync` roda os dois syncs). O gate `quality/test/skills-projecao.test.mjs` reprova skill sem `name`/`description`, sem linha no doc 11, sem a licença MIT junto às skills vendidas e host novo sem projeção declarada.

### OpenCode: config gerada (`.opencode/opencode.jsonc`)

O `init --hosts opencode` gera `.opencode/opencode.jsonc` (`quality/lib/opencode-config.mjs`). O OpenCode **não lê** `.claude/rules/` nem `.claude/agents/`: só `AGENTS.md`/`CLAUDE.md` e o array `instructions` da config (conferido no binário v2.5.1 e no fonte dessa tag, `packages/core/src/instruction-discovery.ts`). Sem a config, o hospedeiro roda com AGENTS.md e as skills, mas sem as regras do núcleo.

| Chave | O que garante | De onde vem a exigência |
|---|---|---|
| `instructions: [".claude/rules/*.md"]` | as regras do núcleo entram no contexto | paridade com o Claude Code (`.claude/rules/`) e o Cline (`.clinerules/`) |
| `read *.env` e `read *.env.*` → `deny` (`.env.example` segue legível) | segredo não é lido, nem com `--auto` | `permissions.deny: Read(.env)` de `.claude/settings.json`; na V2 do OpenCode o padrão é só `ask` |
| `subagent *` → `deny` | papel do ciclo não vira subagente genérico | regra `delegacao-de-subagentes`; sem a regra, `build` e `plan` herdam `* → allow` |
| `agents.general` e `agents.explore` com as mesmas regras de `.env` | o `read * → allow` dos subagentes embutidos não libera o `.env` | regra do agente é anexada depois da do projeto |

- **Arquivo alheio nunca é substituído.** Se `.opencode/opencode.jsonc` já existe sem o marcador `// chiros-swe-loop-harness:`, o init o preserva e imprime o que acrescentar à mão. O arquivo do harness só é regravado para completar regra que falta, preservando chaves acrescentadas depois. Configuração própria do projeto vai em `opencode.jsonc` na raiz (o OpenCode combina os dois documentos).
- **Formato V2** (`permissions` em lista, ação `subagent`). A V1 usa `permission`/`task`: não é emitido — lá `.env` já é negado por padrão e `instructions` é o mesmo; para negar subagente na V1, acrescente `"permission": { "task": "deny" }` à mão.
- **Sair do deny de subagente:** apague o arquivo (o init só o recria quando roda de novo) ou troque o caminho em `quality/hosts.json` (`"opencode": { "config": "<caminho>" }`).
- **Conferir no OpenCode instalado, sem gastar modelo:** `opencode debug config` lista o arquivo como fonte; `opencode debug agents` mostra, em cada agente, a última regra que casa para `subagent` e `read *.env`. Medido na v2.5.1: `deny` em `build`, `plan`, `general` e `explore`.

### OpenCode: o que a ponte roda

`quality/lib/opencode-bridge.mjs` usa o mesmo protocolo de hooks do Claude Code e o mesmo roteamento nos dois formatos (V1 `server()` e V2 `Plugin.define`). Cobertura medida em `quality/test/opencode-ponte.test.mjs`:

| Evento | Ferramenta do OpenCode | Hook do núcleo |
|---|---|---|
| antes | shell | `pre-bash-dispatch.mjs` — evidência antes de commit/push, gitflow, guarda de busca |
| antes | grep, glob (V2) | o mesmo despachante, como Grep/Glob — **só a negação** vira `throw`; a dica do modo suave não tem canal aqui |
| antes | edit, write, patch | `guarda-backlog.mjs`, só quando o caminho é um `docs/entregas/<slug>/backlog.json` |
| depois | edit, write, patch | a esteira inteira do Claude Code, uma vez por arquivo criado ou atualizado (o patch traz vários em `patchText`; arquivo apagado não roda), na ordem do Cline: `post-edit.mjs` → `regras-de-dominio.mjs` → `sync-spec-jira.mjs` → `guarda-entrega.mjs` → `post-edit-graphify.mjs`; cada hook recebe o payload real da edição (as regras de domínio leem o texto novo, não o arquivo do disco) |
| depois | shell | `post-search-graphify.mjs` (comando `graphify`: abre a janela da guarda de busca) e `post-bash-gitflow.mjs` (comando `git`: runbook de conflito) |
| sessão | hook `context` | `session-start.mjs` — o contexto do harness entra no `system` da sessão, uma vez por sessão (o SessionStart do Claude Code) |
| sessão | hook `experimental.idle` | `stop.mjs` + `lembrar-documentacao.mjs` entre turnos (o Stop do Claude Code): bloqueio continua a sessão por `session.synthetic` com os motivos; aviso vira lembrete no próximo contexto |

- **Patch** (`*** Add File`, `*** Update File`, `*** Delete File`): cada bloco de mudança vira um par antigo/novo com as linhas de contexto que vêm antes — é o que a guarda do backlog lê como `MultiEdit`. Se o par não casa com o texto do arquivo, a guarda não conclui nada e a edição segue (falha aberta).
- **Hooks de `.claude/hooks/` em todo host:** a ponte chama `regras-de-dominio.mjs` e `sync-spec-jira.mjs` na esteira de edição, e o ciclo de vida do Cline chama `lembrar-documentacao.mjs` no fim da tarefa — por isso o `init` instala `.claude/hooks/` na **base do núcleo**, não só na integração do Claude Code. Numa instalação anterior a essa versão esses arquivos podem faltar: a ponte pula o hook ausente (falha aberta, sem gastar processo); rode o `init` de novo para completar.
- **Paridade provada por gate:** `quality/test/opencode-ponte.test.mjs` confere que o conjunto de hooks que a ponte roda numa edição é exatamente o do `PostToolUse` de edição do `.claude/settings.json`.
- **Veredito no modelo (ADR-0004):** o veredito — inclusive a reprovação do pós-edição — entra como uma parte de texto a mais no **conteúdo** da tool (é o que o modelo lê; teto de 2 000 caracteres) e no *metadata* (o que a interface mostra). Medido no 2.5.1: o resultado da tool é `{ output, content, metadata }` e o modelo recebe `content`. Os eventos de sessão existem (`context` e `experimental.idle`, em `quality/lib/opencode-sessao.mjs`) e rodam sem bloquear o servidor. `SubagentStop` não tem equivalente: fora do Claude Code a sessão principal executa o papel (ADR-0003).

## Handoff de subagente

```mermaid
sequenceDiagram
  participant S as Sessão principal
  participant A as Subagente
  participant H as handoff-subagente.mjs (SubagentStop)
  participant D as docs/entregas/<slug>/handoffs/
  S->>A: delegação (caminho, ids, git status, falhas anteriores)
  A-->>A: trabalho + resposta final
  A->>H: resposta com bloco "## HANDOFF"
  H->>H: valida o bloco (quality/delivery/handoff.mjs)
  alt válido
    H->>D: grava o handoff + imprime fatos (systemMessage)
    H-->>S: segue
  else inválido
    H-->>S: valida e corrige o bloco antes de encerrar
  end
```

## Roteiro de entrada — qual skill abrir?

A matriz decide; o roteiro aponta a porta. Situação → primeira skill a abrir (as tabelas abaixo refinam):

| Situação | Comece por |
|---|---|
| Entrega ou tarefa do `backlog.mjs` | `entrega-em-ciclo` → `implementar-tarefa` → fecho com `documentar-entrega` |
| "Onde está X?" ou o impacto de uma mudança | `busca-de-codigo` (antes de Grep/Glob) |
| Construir/alterar UI, animação, gesto, mobile web | conjunto de frontend (abaixo) — `ask-emil` roteia; auditando o todo, `frontend-ui-ux` |
| Bug, erro, regressão | `triage-bug` |
| Gates reprovaram ou o dono pediu qualidade | `avaliar-qualidade` |
| Filosofia/craft de UI sem skill mais estreita | `emil-design-eng` |
| Segurança, Rust, portas, números, branches, ideias | `security-review` · `rust-review` · `liberar-portas` · `prova-dados` · `gitflow` · `brainstorm-ideias` |

## Skills de processo (quando cada uma dispara)

A coluna "Quando abrir" desta seção e da de frontend é o que as projeções levam a todo host
(`.clinerules/80`, carrier, doc 11 via AGENTS.md) — edite aqui e rode `sync`.

| Skill | Quando abrir | Papel e não confundir |
|---|---|---|
| `entrega-em-ciclo` | iniciar/continuar entrega do `backlog.mjs` | orquestra as fases 0/A–F + homologação (doc 07); não executa tarefa direto — isso é `implementar-tarefa` |
| `implementar-tarefa` | executar UMA tarefa do backlog (spec pronta) | ler spec → `mark in_progress` → implementar → gates → `mark done` |
| `revisar-entrega` | todas as tarefas `done`, antes de documentar | eval de cada ID + integridade + gates do diff; não confundir com `avaliar-qualidade` (relatório pontual de uma mudança) |
| `product-owner` | triagem/priorização do roadmap | escolhe o próximo alvo, abre o backlog, espelha no Jira; não implementa |
| `documentar-entrega` | concluir tarefa/entrega, `lembrar-documentacao` bloqueou | docs de domínio + `entrega.md` + fluxogramas; antes disso, `revisar-entrega` |
| `avaliar-qualidade` | gates reprovaram, dono pediu qualidade, antes de commit | rodar gates e reportar no formato do relatório (doc 10); a entrega inteira é `revisar-entrega` |
| `busca-de-codigo` | achar onde algo está ou o impacto de uma mudança — antes de Grep/Glob | `graphify query/path/explain/affected`; qual teste cobre é `mapear-testes` |
| `mapear-testes` | quais testes cobrem esta mudança, antes de refatorar, onde nasce um teste novo | sufixo + grafo → subconjunto e lacunas; não confundir com `busca-de-codigo` (achar código) |
| `modo-conciso` | "modo conciso"/"caveman"; "modo normal" desliga | respostas curtas sem perder precisão |
| `liberar-portas` | porta ocupada, "address already in use", antes de subir serviço local | encerra processos com segurança (`scripts/dev/liberar-portas.mjs`) |
| `brainstorm-ideias` | ideias novas/feature não priorizada | documenta no `docs/parking-lot/`; não implementa |
| `gitflow` | criar/mesclar/publicar branches, conflitos, dúvida de taxonomia | matriz, receitas, versionamento (doc 05); os hooks negam o desvio |
| `escopo-v0` | pedido grande demais, "V0/MVP", cortar escopo | menor incremento fim-a-fim com gates verdes; V1/V2 para o backlog ou parking lot |
| `frontend-ui-ux` | criar/alterar tela, componente, rota ou estilo; revisar UI; bug de interface | heurística com evidência `arquivo:linha`; craft de construção é o conjunto de frontend (abaixo), motion é `review-animations` |
| `security-review` | revisão de segurança, segredos, dependências, hooks, antes de release | relatório por severidade, multi-camada e multi-stack |
| `rust-review` | escrever/revisar/criticar Rust | cada achado cita a regra quebrada e o fix concreto |
| `triage-bug` | bug, erro, "não funciona", regressão após release | reproduz mínimo → classifica → isola pelo grafo → corrige em `fix/` com teste que reprova primeiro |
| `retrospectiva` | encerramento de entrega grande, incidente, "lições aprendidas" | lições dos artefatos do ciclo → ação com destino (gate, doc, ADR, card) |
| `prova-dados` | citar números de relatório/release ou auditar afirmações de dados | fonte + hash da árvore + comando re-executável; auditor `scripts/prova-dados.mjs` |
| `onboarding-assessment` | primeira sessão pós-`init`, re-init, "assessment" | entrevista o dono → `quality/onboarding/PLANO-ADAPTACAO.md` (doc 14); nada executa sem aprovação |

Skills de **domínio** (modelo-de-contas, identidade-e-privacidade, eventos, mapa-multimodal, ui-fluxo, contratos-backend, analytics-negocios) carregam quando o código tocado é do tema — não são deste doc (ver doc 01).

## Skills de frontend e UI/UX (vendored de emilkowalski/skills)

O conjunto de craft de interface de [Emil Kowalski](https://github.com/emilkowalski/skills) vem intacto do upstream, em inglês — **não edite aqui**: atualize re-vendando pelo SHA (`8191efe18fc813cc77854c0b7dc10960d18130fa`, MIT — `emilkowalski-LICENSE` junto às skills). `ask-emil` é o roteador: descreva a situação e ele aponta a skill (ou a sequência). A `frontend-ui-ux` deste núcleo continua sendo a auditoria por heurística — o conjunto abaixo é o craft de construir, e o `review-animations` complementa nas animações.

| Skill | Quando abrir | Papel e não confundir |
|---|---|---|
| `emil-design-eng` | acabamento/polimento de UI sem skill mais estreita: press/hover, popover origin, timing de tooltip, transições vs keyframes | a filosofia-mãe do conjunto; auditando UI pronta, `frontend-ui-ux` |
| `animate` | construir UMA animação nova do zero (curva, duração, propriedades, saída) | escreve a implementação; o que existe é `review-animations`, onde vale animar é `find-animation-opportunities` |
| `animate-expo` | animação/gesto em React Native/Expo (gestos, sheets, haptics, transições) | Reanimated + Gesture Handler + expo-haptics; motion fora da thread JS; web usa `animate` |
| `review-animations` | revisar motion existente de forma estrita (PR/diff) | as regras dele; auditoria do codebase inteiro é `improve-animations`; heurística geral é `frontend-ui-ux` |
| `improve-animations` | auditar TODAS as animações do projeto e priorizar | auditoria + planos autocontidos para outros agentes; read-only; um diff é `review-animations` |
| `find-animation-opportunities` | decidir onde vale animar antes de construir | propõe motion com valores exatos e rejeita o que não vale; read-only |
| `remove-animations` | app "lento", com animation demais ("feels over-animated") | encontra e remove o motion desnecessário; só subtrai, nunca adiciona |
| `choreograph` | vários elementos animam juntos (stagger, entrada de grupo, view swap, morfismo) | quem lidera, quem segue, o que corre em paralelo e o que não se move |
| `animation-performance` | animação cortando frames/janky | composite-only, motion fora da main thread, GPU; a causa antes do sintoma |
| `animation-vocabulary` | "como se chama aquele efeito?" | glossário de busca reversa: do efeito descrito ao termo exato; não projeta nem implementa |
| `apple-design` | padrão Apple em gestos, springs, materiais, tipografia | princípios das talks de WWDC traduzidos para a web |
| `gestures` | drag/swipe/sheet/snap points que segue o dedo 1:1 | velocidade do release, rubber-banding, agarrável no meio da animação |
| `pick-ui-library` | antes de criar componente de UI ou instalar pacote de UI | bibliotecas que o autor usa e confia; evita hand-roll e pacote abandonado |
| `prototype` | explorar alternativas visuais de uma peça de UI | várias versões + switcher para comparar antes de escolher |
| `mobile-native` | web app em celular parece site, não app (hover sticky, 100vh, zoom de input, safe areas) | os fixes de natividade; motion é `animate`, RN é `animate-expo` |
| `break-ui` | estressar a UI pronta com pior caso de dados | renderiza e reporta cada quebra com o fix; crítica visual é `emil-design-eng` |
| `fix-layout-shift` | conteúdo salta (CLS), botão se move antes do clique | conexão lenta + registro por shift, corrige a causa, não o sintoma |
| `interrupt-ui` | animação salta/reinicia/ignora cliques quando interrompida | interrompe cada animação no meio e corrige a causa |
| `learn-taste` | fecho de sessão de UI, para consolidar correções feitas | vira regras com motivo no `DESIGN.md` do hospedeiro |
| `ask-emil` | "qual skill do conjunto usar?" | roteador: aponta a skill ou a sequência, da ideia ao ship |
| `ask-sonner` | trabalhar com Sonner (toasts React) | setup, styling, receitas e fixes da biblioteca de toast do autor |
| `write-swift` | escrever/revisar/migrar Swift (iOS) | Swift moderno: value types, Swift 6 e concorrência, generics, Swift Testing |

## Modos de falha e runbook

- **Subagente encerrou sem HANDOFF válido:** o hook devolve o erro — o subagente corrige o bloco e encerra de novo; a sessão não segue sem o handoff gravado.
- **Subagente marcou `done` sozinho:** não é possível pelo desenho — só a sessão principal roda o `mark`; se um relatório afirma `done` sem o CLI, não é verdade.
- **Delegação sem contexto suficiente:** recomeçar com caminho completo + ids + `git status` + evidência de falha anterior; subagente não adivinha.
- **Skill citada no fluxo não existe:** verificar `.claude/skills/` (índice vivo no AGENTS.md §7) e corrigir o ponteiro.
- **Papel citado não existe (ou o hook não o aceita):** o gate EG-AGENTES reprova — criar o papel em `.claude/agents/` ou tirar a citação; as quatro listas (skills/docs, arquivos, matcher do settings, `AGENTES` do hook) são o mesmo conjunto.
- **Subagente genérico fez papel do ciclo:** não há handoff gravado; refaça o papel pela sessão principal (ou pelo `Agent tool` no Claude Code) e grave com `handoff.mjs gravar`.
- **Plugin do OpenCode ativo, mas nada é bloqueado:** a ponte não achou o Node (>= 22) — PATH sem `node`, sem nvm e sem `HARNESS_NODE`. Ela avisa uma vez no stderr do servidor e fica em falha aberta; aponte `HARNESS_NODE` e recarregue o plugin.
- **Sessão do OpenCode sem o contexto do harness, ou o Stop não roda entre turnos:** `touch quality/.state/opencode-medicao` e ler `quality/.state/opencode-medicao.log` — `contexto` (injetado), `fim-do-turno` (quantos bloqueios), `continuado`, `hook-registrado` / `hook-recusado`. Hook recusado (é API experimental) é falha aberta: um aviso no stderr do servidor e os gates ficam pelo CLI.
- **A sessão do OpenCode continuou sozinha depois da resposta:** é o bloqueio do Stop — gates reprovados ou documentação pendente. O motivo chega como mensagem sintética; as travas são as do `stop.mjs` (2 por estado, 5 por sessão).

## Testes que provam o comportamento

`node --test quality/test/delivery/agentes.test.mjs` (frontmatter válido, comandos citados existem, todo `subagent_type` citado tem arquivo, nenhum papel lista `Agent`/`Task`, matcher do settings == arquivos == `AGENTES` do hook) · `node --test quality/test/delivery/handoff.test.mjs` (validação do bloco, hook `SubagentStop` e o comando `gravar`; fallback: `quality/delivery/handoff.mjs --help`). OpenCode: `node --test quality/test/opencode-ponte.test.mjs` (roteamento das tools, veredito no conteúdo) e `node --test quality/test/opencode-sessao.test.mjs` (contexto uma vez, Stop, continuação e lembrete).

## Fontes

- [.claude/agents/](../../.claude/agents) · [handoff-subagente.mjs](../../.claude/hooks/handoff-subagente.mjs) · [handoff.mjs](../../quality/delivery/handoff.mjs)
- [.claude/skills/](../../.claude/skills) · índice vivo: [AGENTS.md §7](../../AGENTS.md)
- [opencode-bridge.mjs](../../quality/lib/opencode-bridge.mjs) · [opencode-sessao.mjs](../../quality/lib/opencode-sessao.mjs) · [skills-index.mjs](../../quality/lib/skills-index.mjs)

