<!-- GERADO por quality/agents/sync-clinerules.mjs. Não edite aqui. -->

# Skills e agentes do harness (Claude Code ↔ Cline)

Um conteúdo, dois hosts: o Claude Code carrega estes arquivos automaticamente; no Cline,
LEIA o arquivo indicado antes de editar o domínio correspondente (AGENTS.md §7).
Os papéis são subagentes só no Claude Code: no Cline a sessão principal executa o papel lendo o arquivo
e grava o handoff com `node quality/delivery/handoff.mjs gravar <arquivo.md>` (regra `70-delegacao-de-subagentes`).

## Skills — leia `.claude/skills/<tema>/SKILL.md` antes de editar o domínio

| Tema | Quando ler |
|---|---|
| animate | construir UMA animação nova do zero (curva, duração, propriedades, saída) |
| animate-expo | animação/gesto em React Native/Expo (gestos, sheets, haptics, transições) |
| animation-performance | animação cortando frames/janky |
| animation-vocabulary | "como se chama aquele efeito?" |
| apple-design | padrão Apple em gestos, springs, materiais, tipografia |
| ask-emil | "qual skill do conjunto usar?" |
| ask-sonner | trabalhar com Sonner (toasts React) |
| avaliar-qualidade | gates reprovaram, dono pediu qualidade, antes de commit |
| brainstorm-ideias | ideias novas/feature não priorizada |
| break-ui | estressar a UI pronta com pior caso de dados |
| busca-de-codigo | achar onde algo está ou o impacto de uma mudança — antes de Grep/Glob |
| choreograph | vários elementos animam juntos (stagger, entrada de grupo, view swap, morfismo) |
| cli-and-hub *(overlay)* | CLI Severin (apps/cli) e hub daemon (@cline/cline-hub / sdk/packages/core/src/hub) — rodar de fonte, credenci… |
| documentar-entrega | concluir tarefa/entrega, `lembrar-documentacao` bloqueou |
| emil-design-eng | acabamento/polimento de UI sem skill mais estreita: press/hover, popover origin, timing de tooltip, transições vs keyframes |
| entrega-em-ciclo | iniciar/continuar entrega do `backlog.mjs` |
| escopo-v0 | pedido grande demais, "V0/MVP", cortar escopo |
| find-animation-opportunities | decidir onde vale animar antes de construir |
| fix-layout-shift | conteúdo salta (CLS), botão se move antes do clique |
| frontend-ui-ux | criar/alterar tela, componente, rota ou estilo; revisar UI; bug de interface |
| gestures | drag/swipe/sheet/snap points que segue o dedo 1:1 |
| gitflow | criar/mesclar/publicar branches, conflitos, dúvida de taxonomia |
| implementar-tarefa | executar UMA tarefa do backlog (spec pronta) |
| improve-animations | auditar TODAS as animações do projeto e priorizar |
| interrupt-ui | animação salta/reinicia/ignora cliques quando interrompida |
| learn-taste | fecho de sessão de UI, para consolidar correções feitas |
| liberar-portas | porta ocupada, "address already in use", antes de subir serviço local |
| llms-providers *(overlay)* | Como trabalhar com providers, modelos e catálogos em @cline/llms (sdk/packages/llms) — arquivos gerados, rege… |
| mapear-testes | quais testes cobrem esta mudança, antes de refatorar, onde nasce um teste novo |
| mobile-native | web app em celular parece site, não app (hover sticky, 100vh, zoom de input, safe areas) |
| modo-conciso | "modo conciso"/"caveman"; "modo normal" desliga |
| onboarding-assessment | primeira sessão pós-`init`, re-init, "assessment" |
| pick-ui-library | antes de criar componente de UI ou instalar pacote de UI |
| product-owner | triagem/priorização do roadmap |
| prototype | explorar alternativas visuais de uma peça de UI |
| prova-dados | citar números de relatório/release ou auditar afirmações de dados |
| remove-animations | app "lento", com animation demais ("feels over-animated") |
| retrospectiva | encerramento de entrega grande, incidente, "lições aprendidas" |
| review-animations | revisar motion existente de forma estrita (PR/diff) |
| revisar-entrega | todas as tarefas `done`, antes de documentar |
| rust-review | escrever/revisar/criticar Rust |
| sdk-architecture *(overlay)* | Mapa de camadas, direção de dependência e comandos por pacote do monorepo Severin/Cline SDK. |
| security-review | revisão de segurança, segredos, dependências, hooks, antes de release |
| triage-bug | bug, erro, "não funciona", regressão após release |
| vscode-extension *(overlay)* | Desenvolvimento na extensão VS Code do Severin (apps/vscode) — codegen de protos, build do webview e do bundl… |
| write-swift | escrever/revisar/migrar Swift (iOS) |

## Agents — leia `.claude/agents/<papel>.md` antes de delegar/imitar o papel

| Papel | Quando usar |
|---|---|
| avaliador-de-entrega | Fase E do ciclo de entrega (avaliação final). |
| documentador | Atualiza a documentação do Exemplo SaaS depois de uma implementação. |
| eval-gate-author | Fase B do ciclo de entrega. |
| eval-gate-fixer | Fase D do ciclo de entrega. |
| implementador | Fase C do ciclo de entrega. |
| investigador-de-spec | Fase A do ciclo de entrega. |
| planejador | Rodada A de tarefas grandes no Exemplo SaaS. |
| revisor-de-dominio | Fase E do ciclo de entrega, antes do laudo final. |
