# Plano de adaptação do harness — severin

- Status: CONCLUÍDO (dono, 2026-12-29 — 13/13 etapas executadas; foto final: tier rotina em quality/reports)
- Fontes: `quality/onboarding/RESUMO-RECON.md` + entrevista 2026-12-29 (5 blocos) + documentos do repo (sdk/ARCHITECTURE.md, sdk/AGENTS.md, package.json, workflows CI)

## 1. Retrato atual

Fork autônomo do Cline (agente de código SDK/CLI/extensão VS Code/desktop), produto independente, sem sincronização upstream planejada. Monorepo Bun 1.4.2 / Node 22, 6 pacotes SDK (`shared → llms → agents → core`, mais `ui`) + apps (`cli`, `vscode`, `cline-hub`, `examples`). Biome 2.4.5, testes `bun -F <pkg> test` (+ vitest em casos pontuais), CI GH Actions upstream. Crítico baixo: ferramenta de desenvolvimento diária. Sem `.env`/PII no repo; chaves de provedor ficam locais. `node_modules` ausente (deps não instaladas). Harness v2.1.0 semeado (perfil stub), host OpenCode ativo, tier rápido verde (hash 7774fe2dd233).

## 2. Perfil alvo (DIFF do stub `quality/profile/severin.json`)

**2.1 Camadas (6, globs reais do recon):**

| id | nome | globs |
|---|---|---|
| `shared` | Shared contracts | `sdk/packages/shared/src/**` |
| `llms` | LLM providers | `sdk/packages/llms/src/**` |
| `agents` | Agent loop | `sdk/packages/agents/src/**` |
| `core` | Core runtime + hub | `sdk/packages/core/src/**` |
| `ui` | Shared UI components | `sdk/packages/ui/**` |
| `apps` | Host apps | `apps/cli/**`, `apps/vscode/src/**`, `apps/cline-hub/**`, `apps/examples/**` |

**2.2 Runners (runnerTs.workspaces[0]):**
- `root: "sdk/packages"`, `label: "SDK"`, `build: { tool: "bun", args: ["run","build:sdk"], cwd: "." }` (pré-requisito documentado: exports resolvem via `dist/`).
- `featureMatchers.ocrPackage: { re: "^sdk/packages/([^/]+)/", group: 1 }` → agrupa arquivos alterados por pacote; tsc por pacote tocado; vitest onde houver config (fail-open: pacote sem vitest = aviso, não reprova).
- Mapeamento de testes `bun -F <pkg> test` (maioria dos pacotes): fora do runner nativo → card de backlog (extensão de runner), não bloqueia onboarding. DoD cobre via disciplina.
- Apps: sem runner dedicado no onboarding (tsc por pacote cobre `sdk`; apps entram por gates estáticos + disciplina).

**2.3 Boundaries → GATE (reprovam, arquivos alterados; `dart: false`):**

| rule | applies (regex) | bad (URI de import) | internalBad |
|---|---|---|---|
| shared não sobe de camada | `^sdk/packages/shared/src/` | `^@cline/(llms\|agents\|core\|ui)/` | `(^|/)packages/(llms\|agents\|core\|ui)/` |
| llms → só shared | `^sdk/packages/llms/src/` | `^@cline/(agents\|core\|ui)/` | `(^|/)packages/(agents\|core\|ui)/` |
| agents → sem core/ui | `^sdk/packages/agents/src/` | `^@cline/(core\|ui)/` | `(^|/)packages/(core\|ui)/` |
| core → sem ui/apps | `^sdk/packages/core/src/` | `^@cline/(ui\|cli\|vscode\|code\|cline-hub)/` | `(^|/)packages/ui/\|^(cli\|vscode\|cline-hub\|apps)/` |
| ui → só shared | `^sdk/packages/ui/` | `^@cline/(llms\|agents\|core)/` | `(^|/)packages/(llms\|agents\|core)/` |

Direção canônica (sdk/AGENTS.md): `shared ← llms ← agents ← core ← apps`; apps podem importar tudo.

**2.4 generatedGlobs (append aos defaults):**
`sdk/packages/llms/src/providers/providers.generated.ts`, `sdk/packages/llms/src/catalog/catalog.generated.ts`, `apps/vscode/src/generated/**`, `apps/vscode/src/shared/storage/__tests__/*.ts` (sugestão do doctor).

**2.5 gitflow (trunk-based, opt-ins do dono LIGADOS):**
```json
"gitflow": {
  "permanent": ["main"],
  "parentOf": { "feat": "main", "fix": "main", "chore": "main", "hotfix": "main" },
  "mergeOk": { "main": ["feat","fix","chore","hotfix"], "feat": ["main"], "fix": ["main"], "chore": ["main"], "hotfix": ["main"] },
  "mergeEmMain": true,
  "pushMain": true
}
```
Nunca: `--force`, delete de main (sempre proibido pelo núcleo).

**2.6 tracker / locale / riscos / glossário:**
- `tracker.provider: "none"` (backlog local em `docs/entregas/`).
- `locale: "en"` (já semeado; confirmado).
- `riskMatrix`: default do núcleo (LOW correto para ferramenta de dev).
- `grafia: []` (glossário: skip, decisão do dono).
- `pokayoke`: `{}` (sem ambiente publicado; G26–G35 permanecem ignorados com aviso).
- `metrics`: defaults do núcleo (ratchet sobre HEAD — legado grandefathered).

**2.7 Recursos da máquina:** modo **`padrao`** (dono confirmou; hoje `eco`). Arquivo `~/.config/chiros-swe-loop-harness/recursos.json` (fora do repo). Anexo: medição doctor na Fase 0 (16 CPUs, 18,9 GB RAM, cgroup disponível).

## 3. Gates: reprovam / avisam / ficam para depois

- **Reprovam** (após o plano): fronteiras de camada (§2.3, mudanças novas), ratchet de tamanho/complexidade/Halstead sobre HEAD (defaults), supressões novas de lint/coverage, sintaxe, tipografia protegida desligada, tsc por pacote SDK tocado, lint Biome (hook autofix — erro novo vs HEAD).
- **Avisam** (fail-open): ferramenta ausente (`bun install` pendente), erro de tipo legado, pacote sem vitest, gates pokayoke sem ambiente.
- **Para depois** (com motivo): mapeamento `bun -F <pkg> test` no runner (card de backlog — exige extensão de runner com teste próprio); smoke/pokayoke (não há ambiente publicado); cobertura de diff por camada (defaults do núcleo referem camadas SaaS; inofensivo enquanto avisam).

## 4. Skills de domínio a criar (`.claude/skills/<nome>/SKILL.md`)

1. **sdk-architecture** — gatilho: mudanças em `sdk/packages/**` ou dúvida de camada/dependência. Conteúdo: mapa de camadas §2.1, direção de dependência, regra `build:sdk` antes de testar, comandos por pacote, roteamento de mudança (Change Routing do sdk/AGENTS.md), boundary names (RuntimeHost, Settings Mutation).
2. **llms-providers** — gatilho: providers/modelos/catálogos (`sdk/packages/llms/**`). Conteúdo: arquivos gerados e como regenerar (`build:models`), não editar `*.generated.ts` à mão, AGENTS.md do pacote llms, teste do pacote.
3. **vscode-extension** — gatilho: `apps/vscode/**`. Conteúdo: codegen `bun run protos`, build webview + esbuild, níveis de teste (unit/integration/e2e), armadilhas de ambiente (ripgrep bundled, `--no-sandbox`).
4. **cli-and-hub** — gatilho: `apps/cli/**`, `apps/cline-hub/**`, hub daemon. Conteúdo: `bun run cli` (daemon automático), `cli doctor`, credenciais de provider (fail-fast Unauthorized), tuistory para e2e de TUI, hub em `core/src/hub/`.

Cada skill nasce revisada pelo dono na execução (aprovação por skill).

## 5. Overlay `.claude/PROJETO.md` (rascunho completo)

````markdown
# PROJETO — Severin

## Produto
Severin é um agente de código autônomo distribuído como SDK (`@cline/*` → renome progressive para `@severin/*`), CLI, extensão VS Code e app desktop. Fork independente do Cline; não sincroniza upstream por padrão. Usuário principal: o dono; crítico baixo (ferramenta de desenvolvimento diária).

## Camadas e direção (GATE — violação reprova)
shared ← llms ← agents ← core ← apps (+ui → shared). `agents` stateless; `core` stateful (hub em `src/hub/`); apps têm UX/host. Fonte: `sdk/ARCHITECTURE.md`, `sdk/AGENTS.md`.

## Comandos canônicos (Bun 1.4.2 — NUNCA npm/pnpm/yarn no monorepo)
- build: `bun run build:sdk` (obrigatório antes de testar — exports resolvem `dist/`)
- tipos: `bun run types` · lint: `bun biome check sdk/ apps/cli/ apps/cline-hub/ apps/examples/`
- testes: `bun -F @cline/<pkg> test` (core/vscode: `test:unit`) · pacote tocado primeiro, suíte no fim

## Definição de pronto
Gates verdes (`node quality/run.mjs --tier rapido`) + testes do pacote tocado passando + Biome limpo (erro novo reprova). Documentar em `docs/` quando comportamento/arquitetura mudar.

## Proibido (sem aprovação explícita do dono)
- Editar `patches/`, `.github/workflows/*-publish*`, `LICENSE`/`SECURITY.md`
- Publicar pacotes (npm/bun) ou criar tags — release é manual (`sdk/scripts/release.ts` + CHANGELOG)
- Chamar API paga de LLM em teste (providers sempre mockados)
- Renomear símbolos/arquiteturais sem tarefa (epic `@severin` rename é entregue própria)
- Segredos: chaves de provedor vivem em config local fora do repo; nunca commitar

## Armadilhas conhecidas
- `dist/` ausente → erro de import `@cline/*` é setup, não bug (rodar `build:sdk`)
- `apps/vscode/src/generated/**` e `*.generated.ts` são gerados — regenerar, nunca editar
- Sem `node_modules`: rodar `bun install --frozen-lockfile` antes de qualquer teste
````

## 6. Etapas executáveis (ordem; 1 artefato + gate validador cada)

| # | Etapa (artefato) | Validação |
|---|---|---|
| 1 | Perfil §2.5 gitflow trunk (destrava branch de trabalho) | `run.mjs --tier rapido` + hook aceita branch |
| 2 | Branch `chore/harness-seed-onboarding` + commit do seed (266 arquivos + recon) | `git log` na branch; rapido |
| 3 | Recursos → `padrao` (`~/.config/chiros-swe-loop-harness/recursos.json`) | `doctor` mostra padrao |
| 4 | `bun install --frozen-lockfile` (deps p/ tsc/vitest; com timeout, fatiado) | `bun pm ls` responde; rapido |
| 5 | Perfil completo §2.1–2.4 + §2.6 (camadas, boundaries, runnerTs, generatedGlobs, matchers) | rapido + `doctor` perfil ✓ + consulta real de boundary num arquivo toy reprovando→consertando |
| 6 | AGENTS.md: anexar seção "Toolchain Bun (monorepo)" (conteúdo original recuperado de `git show HEAD:AGENTS.md`) | rapido + leitura do dono |
| 7 | Overlay `.claude/PROJETO.md` (§5) | rapido |
| 8 | Skill `sdk-architecture` | rapido + aprovação do dono |
| 9 | Skill `llms-providers` | rapido + aprovação do dono |
| 10 | Skill `vscode-extension` | rapido + aprovação do dono |
| 11 | Skill `cli-and-hub` | rapido + aprovação do dono |
| 12 | Documentos mínimos rascunho em `quality/onboarding/documentos/` (visão, arquitetura, política de dados — `[RASCUNHO]`) | rapido |
| 13 | Foto final: `run.mjs --tier rotina` + `--relatorio`; status do plano → `CONCLUÍDO` | relatório no fim |

Commits por etapa na branch de trabalho (§2.5); push de main só ao final, se o dono pedir.

## 7. Pendências e bloqueios

| Pendência | Quem resolve |
|---|---|
| Epic rename `@cline/*` → `@severin/*` (progressivo, por pacote, com `build:sdk` + testes) | futura entrega (backlog local); NÃO faz parte do onboarding |
| Extensão de runner p/ mapear `bun -F <pkg> test` como gate | card de backlog pós-onboarding (exige teste próprio no núcleo) |
| `quality/test/profile.test.mjs` não existe no seed (artefato do repo do harness) | validação de perfil via `run.mjs` + `doctor` (fail-open registrado) |
| Desktop Tauri/Rust sem runner no onboarding | backlog, se o dono voltar a desenvolver o app desktop |
| Publish de release | sempre manual (dono) |

## 8. Documentos pendentes (rascunhos gerados na etapa 12)

- `visao-produto.md` — do README + entrevista (produto standalone, usuário único) `[RASCUNHO]`
- `arquitetura-atual.md` — de `sdk/ARCHITECTURE.md` + recon (camadas, hub, apps) `[RASCUNHO]`
- `politica-dados.md` — chaves locais-only, sem PII no repo, pack pii-br ativo `[RASCUNHO]`
