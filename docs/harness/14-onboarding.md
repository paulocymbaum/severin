---
titulo: Onboarding — adaptar o harness ao projeto
atualizado: 2026-12-11
fontes: [.claude/skills/onboarding-assessment/SKILL.md, scripts/harness-init.mjs, quality/lib/profile.mjs, quality/lib/recursos.mjs]
---

# 13. Onboarding — o harness aprende o projeto

> Instalou o harness? A próxima ação é a **skill `onboarding-assessment`**: ela lê o repositório,
> entrevista o dono, pede os documentos mínimos e gera o plano que adapta perfil, camadas,
> runners, fronteiras e skills de domínio ao projeto. O harness se adapta ao projeto — nunca o contrário.

## Exemplo SaaS

```mermaid
flowchart LR
  INIT[harness-init<br/>stub: perfil + PROJETO.md] --> RECON[Fase 1<br/>recon objetivo]
  RECON --> ENT[Fase 2<br/>entrevista em blocos]
  ENT --> DOC[Fase 3<br/>documentos mínimos]
  DOC --> PLANO[Fase 4<br/>PLANO-ADAPTACAO.md<br/>dono aprova]
  PLANO --> EXEC[Fase 5<br/>etapa a etapa<br/>bateria verde]
```

## Artefatos

| Arquivo | O que é |
|---|---|
| `quality/onboarding/RESUMO-RECON.md` | inventário do repo com evidências (stacks, comandos, riscos) |
| `quality/onboarding/documentos/` | visão, arquitetura, glossário, política de dados, contratos |
| `quality/onboarding/PLANO-ADAPTACAO.md` | perfil alvo (DIFF do stub), gates reprova/avisa, skills de domínio, etapas, pendências |
| `quality/semeadura.json` (no repo do hospedeiro) | o que o `harness-init` gravou: versão do harness + arquivos/diretórios semeados. Commit junto com o seed — é a fonte de `chiros-swe-loop-harness --version` no host e da isenção do material do harness nos gates de código (doc 10) |
| `~/.config/chiros-swe-loop-harness/recursos.json` | capacidade da MÁQUINA medida na instalação + modo de recursos (`eco|padrao|desempenho`); o `harness-init` cria se não existir e o `doctor` mostra o orçamento com a origem de cada número (ADR-0005) |

## O que o plano produz (mapa → perfil schema v1)

| Resposta do assessment | Campo do perfil / artefato |
|---|---|
| camadas reais do projeto | `layers` (globs reais do recon) |
| comandos canônicos por stack | `runner<Ts/Dotnet/Go/Rust/Cpp/Java/Flutter>` (`root`, `solution`, `testFilter`, `env`) |
| fronteiras proibidas | `boundaries` → gate `fronteiras` determinístico |
| dados sensíveis / PII | packs + `pii.publicLayers` |
| criticidade e custo | `riskMatrix` + tabela de custo (`cost-table`) |
| tracker / branches / homologação | `tracker`, `gitflow`, `homologacao` |
| idioma das saídas e dos prompts | `locale` (`en` default, `pt-BR`, `es`; `harness-init --locale` semeia — o session-start pede que os agentes respondam no idioma escolhido) |
| "main recebe merge direto do agente?" (opt-in) | `gitflow.mergeEmMain` (booleano; ligado por `harness-init --merge-em-main` ou pela resposta do bloco 7; desligado o hook nega com a mensagem que ensina a habilitar) |
| "o agente pode empurrar main?" (opt-in trunk sem esteira) | `gitflow.pushMain` (booleano, só de perfil — sem flag de instalador; com ligado o push de main sai com audit trail no transcript; force/delete de main continuam negados) |
| áreas de domínio | `prompt.domainSkills` / `prompt.domainRules` + skills no hospedeiro |

## Por sintoma

"Harness instalado, e agora?" → esta página · "perfil divergiu do projeto" → re-rodar a skill · "dono não sabe responder" → registrar `a definir` com default do harness (a entrevista nunca trava).

## Manutenção

A skill é a fonte (`atualizado` nela). Mudou o schema do perfil (`quality/lib/profile.mjs`)? Atualize a seção "O que o plano produz" aqui e no template da Fase 4.
