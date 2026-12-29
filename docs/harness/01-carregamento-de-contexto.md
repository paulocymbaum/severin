---
titulo: Carregamento de contexto
atualizado: 2026-12-11
fontes: [AGENTS.md, CLAUDE.md, .clinerules, quality/agents/sync-clinerules.mjs, quality/lib/skills-index.mjs, quality/agents/sync-skills.mjs, .claude/rules, .claude/skills]
---

# 1. Carregamento de contexto

## Propósito

O contexto fixo de toda sessão é **mínimo e igual para os dois hosts**; o conhecimento de domínio entra **sob demanda**. O núcleo vale para toda tarefa (AGENTS.md), os temas carregam quando aparecem (skills), as regras permanentes são espelhadas para o Cline por geração (`.clinerules/`), e decisões operacionais viram regras curtas em `.claude/rules/`.

## Quando dispara

Abertura da sessão pelo host: Claude Code lê `CLAUDE.md` (que importa `@AGENTS.md`); o Cline lê o diretório `.clinerules/` (não resolve `@import`). Skills carregam pela descrição quando o tema da tarefa toca nelas (ou sob pedido: `/skill`).

## Peças e arquivos

| Peça | Conteúdo | Como chega ao agente |
|---|---|---|
| `AGENTS.md` (raiz) | Núcleo: missão, princípios, restrições, critérios de qualidade, formato de entrega, índice de módulos (§7) | Contexto fixo (Claude via `CLAUDE.md`; Codex e outros leem direto) |
| `CLAUDE.md` | `@AGENTS.md` + regras específicas do Claude Code (skills, agentes, hooks, ponteiro para README_AGENT_WORKFLOW) | Contexto fixo |
| `.claude/rules/*.md` (8) | Regras sempre ativas: economia-de-tokens, autofix-gates, comandos-curtos, deploy-actions-billing, gitflow-branches, backlog-e-gates, layering, fluxogramas | Claude Code: carga automática; **fonte única** — o espelho do Cline é gerado |
| `.clinerules/*.md` (5, gerado) | Espelho das regras sempre ativas para o Cline (prefixo numérico = ordem de leitura) | Contexto fixo do Cline |
| `.claude/skills/<tema>/SKILL.md` | Skills de **processo** do núcleo (tabela completa no doc 11); as de **domínio** pertencem ao hospedeiro (`prompt.domainSkills` do perfil) | Claude Code e OpenCode: descrição no contexto, corpo + `references/` sob uso (progressive disclosure); demais hosts: índice gerado (seção abaixo) |
| `.claude/agents/*.md` (8) | Papéis delegáveis com `tools:` restritas (doc 11) | Invocação por subagente |
| Prompt da tarefa | Escopo atual, arquivos-alvo, aceites | A cada pedido |

## Exemplo SaaS passo a passo (espelho das regras)

```mermaid
flowchart TD
  SRC["fonte única<br/>.claude/rules/*.md"] --> GEN["sync-clinerules.mjs<br/>(node quality/agents/sync-clinerules.mjs)"]
  GEN --> OUT[".clinerules/10-economia-de-tokens.md …<br/>cópia gerada com prefixo numérico"]
  GEN -- "--check" --> CK["só verifica: exit 1 se a<br/>cópia divergir da fonte (CI/testes)"]
  OUT --> CL["Cline lê no início da sessão"]
  SRC --> CC["Claude Code lê a fonte direto"]
```

Regra de ouro: **editar só a fonte** em `.claude/rules/` (o topo do espelho diz "GERADO por sync-clinerules.mjs; não edite aqui"); depois `node quality/agents/sync-clinerules.mjs` (o `--check` reprova divergência). O hook `post-edit` roda a checagem quando uma fonte é editada.

**Skills nos hosts sem loader nativo:** o Claude Code e o OpenCode descobrem `.claude/skills/` sozinhos; os demais só abrem o que sabem que existe. O índice "skill → quando abrir" é **gerado** dos frontmatters (`quality/lib/skills-index.mjs` — a mesma fonte do `.clinerules/80`) e projetado no carrier de cada host (Cursor, VS Code, Kiro, Antigravity, JetBrains); quem só lê `AGENTS.md` (Codex, Kimi) é apontado para a tabela do doc 11. O `init` grava os carriers já com o índice; `node quality/agents/sync-skills.mjs` (`--check` reprova divergência) põe em dia o hospedeiro que acrescentou ou mudou uma skill — `chiros-swe-loop-harness sync` roda os dois syncs. Gate: `quality/test/skills-projecao.test.mjs`.

## Perfil do projeto (R1 — harness agnóstico)

O **dado que varia por projeto** (camadas/stacks, globs de gerados e testes, enums canônicos de domínio, política PII via packs, locale, matchers de docs e de features, termos protegidos de grafia (`grafia`) e o bloco `pokayoke` dos gates G10–G35) vive no **perfil**: `quality/profile/<nome>.json`, schema v1 validado por `quality/lib/profile.mjs`; gate: `quality/test/profile.test.mjs`. Packs de política ficam no core (`quality/packs/`, p.ex. `pii-br`) e são ativados pelo campo `packs` do perfil. Descoberta: env `HARNESS_PROFILE` → único perfil no diretório → defaults genéricos vazios. Erro de schema **nunca derruba hooks** (falha aberta); o gate é quem reprova. Visão completa: [docs/parking-lot/harness-agnostico.md](../parking-lot/harness-agnostico.md).

**Overlay de prompts (R2):** o perfil do hospedeiro declara `prompt.overlay` — a **fonte viva do produto do host** (exemplo completo: [quality/examples/exemplo-saas/](../../quality/examples/exemplo-saas/README.md), com missão/estado/restrições do Exemplo SaaS) — e `prompt.domainSkills`/`prompt.domainRules` (skills e regras de domínio que pertencem ao projeto, não ao núcleo). O `sync-clinerules.mjs` espelha o overlay para `.clinerules/85-projeto.md` **só quando o perfil declara overlay** (o núcleo deste repo não declara nenhum) e marca no índice (80) quais skills são de overlay.

**Hosts de agente (R-distribuição):** o registro em [quality/lib/hosts.mjs](../../quality/lib/hosts.mjs) define a integração por host — hooks nativos (claude-code: `.claude/`; cline: `.clinerules/hooks/`), **plugin** (opencode: `.opencode/plugins/chiros-swe-loop-harness.js` — forma dupla V2/V1 sobre `quality/lib/opencode-bridge.mjs`: shell e busca pelo despachante e edições pela esteira inteira do Claude Code, mais a config gerada `.opencode/opencode.jsonc` — `quality/lib/opencode-config.mjs`: regras de `.claude/rules` no contexto e leitura de `.env` e subagente negadas) ou **carriers de instruções** (vscode/copilot: `.github/copilot-instructions.md`; antigravity: `.antigravity/rules/`; kiro: `.kiro/steering/`) e leitura de `AGENTS.md` (codex, kimicode) ou **carrier + Run Configurations** (jetbrains: `.junie/guidelines.md` para o Junie e `.idea/runConfigurations/Chiros_SWE_Loop_Harness_*.xml` para IntelliJ IDEA e Rider). Instalador: `harness-init --hosts a,b,all`; `chiros-swe-loop-harness doctor` lista o instalado. **Paths são sobrescritáveis pelo hospedeiro** em `quality/hosts.json` (estruturas proprietárias mudam sem tocar a lib) — resolver: `chiros-swe-loop-harness hosts [destino] --json`.

**Num IDE JetBrains (IntelliJ IDEA, Rider):**

1. Na raiz do projeto: `pnpm dlx chiros-swe-loop-harness init . --nome <projeto> --hosts jetbrains`. Some `claude-code` à lista se você usa o Claude Code dentro do IDE: o plugin lê os hooks de `.claude/settings.json` do projeto.
2. No IDE, menu **Run**: rode uma vez **"Chiros SWE Loop Harness · instalar hooks de git"**. Instala o `pre-commit` (gates rápidos) e o `pre-push` (guarda de identidade de `main`) — o IDE executa hooks de git por padrão, então commit e push passam a ser verificados sem nenhum passo a mais.
3. Gates a qualquer momento: **"Chiros SWE Loop Harness · rápido"** e **"Chiros SWE Loop Harness · rotina"**. A saída abre na janela Run, com `arquivo:linha:col` clicáveis.
4. Agentes: o Junie lê `.junie/guidelines.md` (gerado; traz o contrato via CLI e este mapa do IDE); `AGENTS.md` fica na raiz para os demais. **Não há hook de edição neste IDE** — o contrato é rodar o gate antes de encerrar a tarefa, e a diretriz diz isso ao agente.

O interpretador `sh` não está fixado nas configurações: no Windows, aponte o Git Bash uma vez em Settings ▸ Languages & Frameworks ▸ Shell Script. **Limite desta implementação:** não foi testada dentro do IDE. Os nomes dos campos vêm do `ShRunConfiguration.java` do IntelliJ, e `quality/test/hosts.test.mjs` reprova qualquer opção fora deles. O `.gitignore` do projeto não é tocado além do bloco do harness (doc 03); para compartilhar as Run Configurations com o time, o projeto precisa versionar `.idea/runConfigurations/`.

## Entradas, saídas e estado

- **Entrada:** nenhum dado dinâmico — tudo é arquivo versionado.
- **Saída:** contexto fixo do host + skills sob demanda; `.clinerules/` regenerado quando a fonte muda.
- **Estado:** nenhum (arquivos estáticos).

## Comandos

```bash
node quality/agents/sync-clinerules.mjs          # regenera .clinerules/*.md a partir de .claude/rules/
node quality/agents/sync-clinerules.mjs --check  # exit 1 se o espelho divergir
```

## Modos de falha e runbook

- **Editei `.clinerules/*.md` direto:** a próxima geração sobrescreve — a regra certa é editar `.claude/rules/` e sincronizar.
- **Regra nova precisa valer no Cline:** criar em `.claude/rules/` com o prefixo numérico desejado e rodar o sync.
- **Skill citada no AGENTS.md não existe:** o índice (§7) é ponteiro — corrigir a tabela, não criar skill vazia.
- **Contexto grande demais:** é sinal de que conteúdo saiu do núcleo — mover detalhe para skill/referência e deixar ponteiro (princípio do progressive disclosure).

## Paridade Claude Code ↔ Cline

| | Claude Code | Cline |
|---|---|---|
| Núcleo | `CLAUDE.md` (`@AGENTS.md`) | `.clinerules/` (cópia gerada das regras) |
| Skills | carregam pela descrição | o agente lê o `SKILL.md` do tema pela tabela §7 do AGENTS.md |
| Regras sempre ativas | `.claude/rules/*.md` (fonte) | `.clinerules/*.md` (espelho gerado) |

## Testes que provam o comportamento

O `--check` é a prova executável: `node quality/agents/sync-clinerules.mjs --check` (exit 1 = espelho divergente da fonte; exit 2 é só para pedido inválido — doc 15).

## Fontes

- [AGENTS.md](../../AGENTS.md) · [CLAUDE.md](../../CLAUDE.md) · [.claude/rules/](../../.claude/rules) · [.clinerules/](../../.clinerules)
- [sync-clinerules.mjs](../../quality/agents/sync-clinerules.mjs) · [.claude/skills/](../../.claude/skills)

