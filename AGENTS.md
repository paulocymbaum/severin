# AGENTS.md — chiros-swe-loop-harness

Orientação núcleo para agentes de código que trabalham em um hospedeiro gerenciado pelo **chiros-swe-loop-harness**. Só o essencial que vale para **toda** tarefa mora aqui; o conhecimento de domínio fica no **perfil do hospedeiro** (`quality/profile/`, campo `prompt.overlay`) e nos módulos indicados no §7.

O motor de qualidade é determinístico e o mesmo em qualquer IDE/agente: `node quality/run.mjs`. As regras vivem em gates testáveis (`quality/lib/gates/`), não em opinião. Contexto do workflow completo: `docs/harness/INDEX.md`.

## 1. Princípios

1. Motor de qualidade antes de opinião: se um gate reprova, conserte a causa — nunca contorne com supressões (`biome-ignore`, `eslint-disable`, `--no-verify`).
2. Conhecimento de domínio no perfil (o overlay que `prompt.overlay` indica, em `quality/profile/<nome>.json`), não espalhado em código.
3. Mudanças incrementais: preservar comportamento existente, documentar o que alterar.
4. Tipagem forte, organização por domínio, baixo acoplamento, legibilidade.
5. Centralize regras e enums; evite hardcode espalhado.
6. Nunca exponha dado sensível (CPF/CNPJ, token, credencial) em código, log, card ou commit.
7. Documente decisões arquiteturais como ADR (`node quality/delivery/adr.mjs` → `docs/decisions/`) e o restante no doc do domínio (`docs/`).

## 2. Estado atual

O estado vivo e a missão do produto ficam no perfil do hospedeiro: no começo da sessão, leia o overlay do projeto que o perfil indica (`quality/profile/<nome>.json`, campo `prompt.overlay`) — quando houver. O que está instalado e onde: `chiros-swe-loop-harness hosts` (`node bin/chiros-swe-loop-harness.mjs hosts` no repositório do harness; `npx chiros-swe-loop-harness hosts` num hospedeiro instalado).

## 3. Restrições

Não faça sem justificativa formal registrada (commit ou doc):

- apagar gates existentes para "simplificar";
- importar código de `.claude/hooks/` ou `.clinerules/hooks/` dentro de `quality/` (o núcleo nunca depende de hook de host);
- colocar dado pessoal (CPF/CNPJ, uid, e-mail, token) em card, commit, log ou título;
- acoplar o núcleo a uma única ferramenta de mercado (o harness é agnóstico).

## 4. Critérios de qualidade

Toda implementação busca tipagem forte, organização por domínio, baixo acoplamento, componentes reutilizáveis, legibilidade, documentação suficiente e compatibilidade gradual.

A qualidade é medida por gates determinísticos: rode `node quality/run.mjs --tier rapido` a cada edição e `--tier rotina` ao concluir. Nunca afirme que um gate passou se ele não rodou.

## 5. Exemplo SaaS de trabalho

1. Leia o perfil do hospedeiro (`quality/profile/<nome>.json`) e o overlay que ele indicar (`prompt.overlay`), e o índice do workflow (`docs/harness/INDEX.md`).
2. Descubra o código com o grafo quando disponível (`graphify query "<Identificador>"`); leia só o trecho apontado.
3. Implemente a menor mudança que fecha a tarefa; rode `node quality/run.mjs --tier rapido` após editar.
4. Documente: doc do domínio em `docs/`, entrega em `docs/entregas/` quando aplicável.
5. Commit na branch de trabalho correta (nunca direto em `main`/`release`/`develop`).

## 6. Entregável de tarefa grande

Ao final, informe: 1) arquivos criados; 2) arquivos alterados; 3) decisões principais; 4) pendências; 5) riscos; 6) próximos passos.

## 7. Módulos

> Índice completo: `docs/harness/INDEX.md` (um doc por workflow: hooks, gates, ciclo, tracker, release).

- **Qualidade**: `QUALITY.md` e `node quality/run.mjs` — níveis rápido/rotina/completo.
- **Gates**: `quality/lib/gates/` — uma regra testável por arquivo; registry e precedência em `quality/lib/`.
- **Perfil do hospedeiro**: `quality/profile/` — identidade do projeto, ativos e prompt overlay.
- **Hooks por agente**: Claude Code em `.claude/` (settings + hooks), Cline em `.clinerules/hooks/`, OpenCode em `.opencode/plugins/` (plugin na forma dupla V2/V1) — sempre ponte para o núcleo `quality/`. Codex, Kiro e VS Code já têm hooks de repositório, mas o harness ainda não tem adapter nativo para eles: vale o contrato abaixo (carrier + CLI). Adapter novo nasce do payload capturado com `quality/hooks/capturar-payload.mjs` (doc 11).
- **Carriers de instruções**: VS Code/Copilot (`.github/copilot-instructions.md`), Antigravity (`.antigravity/rules/`), Kiro (`.kiro/steering/`), Cursor (`.cursor/rules/chiros-swe-loop-harness.mdc`), JetBrains (`.junie/guidelines.md` + Run Configurations em `.idea/runConfigurations/`) — apontam para este arquivo e são **gerados por máquina** com `node bin/chiros-swe-loop-harness.mjs init --hosts` (não vivem no tree; nesta instalação os hosts ativos são Claude Code, Cline e OpenCode). O Cursor ainda importa os hooks do Claude Code de `.claude/settings.json` (Third-Party Imports; ADR-0001).
- **Skills**: `.claude/skills/<tema>/SKILL.md`. O Claude Code e o OpenCode as listam nativamente; nos demais hosts o índice gerado chega no carrier (ou no `.clinerules/80-skills-e-agentes.md` do Cline). Inclui o conjunto de frontend/UI-UX vendido de `emilkowalski/skills` (MIT, com a licença junto às skills). Matriz de decisão — quando abrir cada skill, igual em todas as IDEs: `docs/harness/11-agentes-e-skills.md`. Abra a skill antes de executar o que ela cobre.
- **Docs vivos**: `docs/harness/` — cada workflow com doc próprio.
- **Instalação/saúde**: `bin/chiros-swe-loop-harness.mjs` (`doctor`, `hosts`) — diagnostica o hospedeiro.

Os papéis de `.claude/agents/` são subagentes **só no Claude Code** (o hook `SubagentStop` grava o handoff). Em qualquer outro host, a sessão principal executa o papel: leia o arquivo do papel, siga-o e grave o handoff com `node quality/delivery/handoff.mjs gravar <arquivo.md>`. Não delegue papel do ciclo a subagente genérico (`spawn_agent` do Cline CLI/Desktop, `subagent` do OpenCode): ele não tem o arquivo de papel, não dispara o hook de handoff e pode disparar novos subagentes.

## 8. Busca, shell e resposta concisa (processo deste repo)

1. **Buscar com o grafo antes de busca bruta**: `graphify query "<Identificador>"` (e `explain`, `path`, `affected`) antes de `Grep`/`rg`/`find`. Detalhe: `.claude/skills/busca-de-codigo/SKILL.md`.
2. **Shell com `rtk`**: prefixe comandos ruidosos (`rtk git status`, `rtk test <cmd>`). O hook `quality/hooks/pre-bash-dispatch.mjs` dá dica sem bloquear — e o **Cline nunca cancela** a tarefa por causa dele.
3. **Resposta concisa**: sem preâmbulo nem recap; termos técnicos exatos. Detalhe: `.claude/skills/modo-conciso/SKILL.md`.

## 9. North Star

O harness é infraestrutura neutra de qualidade e workflow para agentes de código: o mesmo motor, os mesmos gates e o mesmo contexto de sessão em qualquer IDE ou CLI — e o conhecimento do projeto em um perfil que o time edita sem tocar em código.
