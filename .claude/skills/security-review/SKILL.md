---
name: security-review
description: Revisão de segurança multi-camada (segredos e dados pessoais, dependências e supply-chain, execução e injeção, hooks e superfície do agente, produto por stack) e multi-stack (Node, Dart/Flutter, .NET, Go, Rust, Python, shell) com comandos validados neste ambiente e relatório priorizado por severidade. Use quando o usuário pedir review/auditoria de segurança, checagem de vazamento de segredos, vulnerabilidades de dependência, revisão de hooks, ou antes de release/publicação.
---

> **Neste harness:** o mecânico já tem dono — o gate **G1 segredos**
> (`quality/lib/gates/hygiene.mjs`, tier rápido) reprova padrões de provedor nas linhas
> adicionadas e o **G8 actions-pins** (`quality/lib/gates/workflows.mjs`) exige `uses:`
> pinado por SHA em todo workflow tocado. Esta skill cobre o que os gates **não** veem:
> histórico completo, arquivos ignorados, dependências instaladas, rede em hooks e a
> superfície por stack — e produz o relatório priorizado para pessoas.

# Security review

Revisão de segurança em camadas, do repo ao produto. O resultado é um laudo, não um
conserto: quem decide rotacionar/reescrever é o usuário. Só escreva código quando pedido.

## 1. Matriz de camadas

| # | Camada | O que cobre | Ferramenta base | Validada aqui |
|---|---|---|---|---|
| 1 | Segredos e dados pessoais | árvore, histórico, ignorados | G1 + `git grep` + `git-identity-guard` | ✅ 2026-12-07 |
| 2 | Dependências e supply-chain | locks, esteira de publish | `npm audit` / `pnpm audit` | ✅ (quality/tools) |
| 3 | Execução e injeção | spawn/shell, scripts bash | grep dirigido + `bash -n` | ✅ |
| 4 | Hooks e superfície do agente | rede/exfil, permissões do host | grep dirigido em hooks | ✅ |
| 5 | Produto por stack | por linguagem, quando há projeto | ver §7 | parcial |

"Validada aqui" = comando executado nesta instalação com resultado conhecido (§9). Comando
sem ✅ pode existir em outro ambiente; no laudo, marque "não executado neste ambiente".

## 2. Passo 0 — inventário do ambiente

Antes de rodar qualquer camada, inventorie **o que existe** (nunca presuma stack):

```bash
ls package.json pnpm-lock.yaml package-lock.json 2>/dev/null
find . -maxdepth 3 \( -name '*.csproj' -o -name 'pubspec.yaml' -o -name 'go.mod' \
  -o -name 'Cargo.toml' -o -name 'pyproject.toml' \) -not -path '*/node_modules/*' 2>/dev/null
ls .env* 2>/dev/null && git check-ignore .env && echo '.env ignorado ✓'
```

Registre também as ferramentas do RunStart: o que está ✔ roda; o que está ✘ (ex.:
`osv-scanner`) **não** — diga no laudo em vez de simular resultado.

## 3. Camada 1 — Segredos e dados pessoais

Ordem: gate primeiro (mecânico), scan depois (cobertura).

```bash
# 1) Gate G1 nas linhas adicionadas do escopo (rápido inclui G1 + G8):
node quality/run.mjs --tier rapido --files <arquivos-do-diff>

# 2) Scan de árvore por padrões de provedor (exclua fixtures e docs — igual ao G1):
git grep -nIE '(sk-[a-zA-Z0-9]{20,}|ghp_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[A-Za-z0-9-]{10,})' -- ':!quality/test' ':!*.md' ':!*package-lock.json'

# 3) Histórico, em fatias (regra comandos-curtos — nunca o repo inteiro de uma vez):
git log --all --oneline -S'AKIA' --since='2 years ago' | head -20

# 4) Arquivos ignorados com nome sensível fora do .gitignore:
git status --ignored --short | grep -E '\.env|secret|token|cred' | head -10
```

Regras desta camada:

- **Nunca imprima o valor** do segredo no laudo ou em card/commit — cite `arquivo:linha` +
  o padrão que casou (ex.: "chave de provedor AWS em `backend/src/x.cs:22`").
- Match em `quality/test/**`, `quality/examples/**` ou `*.md` é **fixture por design** — o
  G1 já isenta esses caminhos; no scan manual, confirme o contexto antes de reportar.
- Dado pessoal (CPF/CNPJ, uid, e-mail): o guard `quality/hooks/git-identity-guard.mjs`
  bloqueia no commit; o scan de histórico é quem acha o que já entrou.
- Segredo confirmado = **crítico**. A correção é rotação pelo dono da credencial + remoção
  do histórico (`git filter-repo`) — nunca edite "trocando" o token no HEAD só.

## 4. Camada 2 — Dependências e supply-chain

Audite **por lockfile existente** (auditar sem lock é erro — validado: `npm audit` na raiz
sem `package-lock.json` falha com `loadVirtual requires existing shrinkwrap file`):

```bash
# Node — um comando por diretório com lock (regra comandos-curtos):
npm audit --omit=dev --prefix quality/tools        # ✅ validado: 0 vulnerabilidades
pnpm audit --prod                                   # quando houver pnpm-lock.yaml
```

- Raiz deste harness: `package.json` declara **zero dependências** e não tem lock — registre
  isso como evidência ("0 deps declaradas; nada a auditar") em vez de gerar lockfile num
  review (review não muda estado).
- Esteira de publish (`.github/workflows/npm-publish.yml`): OIDC trusted publisher com
  provenance assinada + actions pinados por SHA (G8) — a esteira é parte da supply-chain;
  drift de pin volta como fail do G8.
- Scanners multi-ecossistema (`osv-scanner`, `cargo audit`, `govulncheck`, `pip-audit`)
  **ausentes neste ambiente** — só instale com pedido explícito; sem eles, a camada de deps
  de Go/Rust/Python fica com "não auditado neste ambiente" no laudo.

## 5. Camada 3 — Execução e injeção

O padrão seguro do repo é `spawnSync(cmd, { … })` com **array de argumentos, sem shell**.

Procure desvios em **dois passos** — grepar `exec(` cru dá falso positivo em massa com
regex `.exec()` (validado: 10 matches, todos regex, nenhum processo):

```bash
# Passo 1 — quem importa child_process:
rtk grep -rln "child_process" quality/ scripts/ bin/

# Passo 2 — nesses arquivos, os padrões de risco:
rtk grep -rnE "shell:\s*true" <arquivos-do-passo-1>
rtk grep -rnE "(exec|execSync)\(\s*[\`'\"]" <arquivos-do-passo-1>   # string montada, não array
```

- `shell: true` achado = avaliar **a origem do comando**: constante interna (médio) vs.
  input externo concatenado (alto/crítico). Validado aqui: 1 hit em
  `quality/examples/exemplo-saas/scripts/deploy/release.mjs:142` — exemplo didático; cite
  contexto, não drama.
- Scripts bash: `bash -n <script>` (sintaxe — validado em `install.sh` ✓). `shellcheck`
  ausente neste ambiente — diga no laudo.

## 6. Camada 4 — Hooks e superfície do agente

Hooks rodam código arbitrário **em toda chamada de ferramenta** — são a maior superfície
de confiança do harness. Verifique:

```bash
# Rede em hooks — só é aceitável apontar para allowlist conhecida
# (registry npm, github.com, localhost); qualquer outro destino = crítico:
rtk grep -rnE 'fetch\(|https?://' quality/hooks/ .claude/hooks/ .clinerules/hooks/ \
  | grep -vE 'localhost|127\.0\.0\.1|registry\.npmjs|github\.com'

# Execução dinâmica em hooks — não deve existir:
rtk grep -rnE 'eval\(|new Function|node:vm' quality/hooks/ .claude/hooks/
```

Validado em 2026-12-07: nenhum destino fora da allowlist, nenhuma execução dinâmica ✓.
Revise também o diff de `.claude/settings.json` (allow/deny de permissões do host) quando
a entrega tocar hooks: permissão nova larga = reportar no laudo.

## 7. Camada 5 — Produto por stack

Rode **só quando o stack existir no tree** (Passo 0). O mecânico de cada stack já roda nos
gates; aqui o foco é o recorte de segurança:

| Stack | Comando | Recorte de segurança | Validado aqui |
|---|---|---|---|
| Node | `npm audit` (§4) | deps de produção | ✅ |
| Dart/Flutter | `flutter analyze` (gate) | permissões de manifest, storage seguro, logging de dado pessoal | não (sem projeto) |
| .NET | `dotnet list package --vulnerable --include-transitive` | deps | não (dotnet ✔, sem projeto) |
| Go | `govulncheck ./...` | deps + call graph | não (govulncheck ✘) |
| Rust | `cargo audit` | deps (RustSec) | não (cargo-audit ✘) |
| Python | `pip-audit` | deps | não (pip-audit ✘) |

Regra da camada: comando que não rodou **não gera veredito** — gera linha "não auditado
neste ambiente" no laudo. Nunca afirme cobertura que não houve.

## 8. Relatório

~~~markdown
# Security review: <escopo>

<1 parágrafo: camadas auditadas, ferramentas ausentes, veredito geral e o item mais grave.>

## Crítico / Alto / Médio / Baixo
### 1. <título> (`arquivo:linha`)
**Camada:** <1–5> · **Evidência:** <padrão que casou — nunca o valor do segredo>
**Risco:** <consequência concreta, 1–2 frases> · **Correção:** <menor mudança ou ação do dono>

## Não auditado neste ambiente
- <stack/camada + motivo (ferramenta ausente/projeto ausente)>

## O que já está bom
- <2–4 específicos — gates verdes, esteira pinada, hooks sem exfil…>
~~~

Severidade: **crítico** = segredo real commitado ou exfil em hook · **alto** = vulnerabilidade
em dep de produção / injeção alcançável · **médio** = `shell: true` com constante, permissão
nova larga · **baixo** = higiene (pattern genérico, script sem checagem no CI).

## 9. Validação nesta instalação (2026-12-07)

| Comando | Resultado |
|---|---|
| `npm audit --omit=dev --prefix quality/tools` | 0 vulnerabilidades ✓ |
| `npm audit --prefix .` (raiz, sem lock) | falha esperada → regra do §4 |
| `git grep` de padrões de provedor (excl. test/docs) | 0 matches ✓ |
| `rtk grep` `shell:\s*true` | 1 hit em exemplo didático ✓ |
| grep `exec(` cru | 10 falsos positivos (regex `.exec`) → regra dos 2 passos do §5 |
| grep de rede em hooks (allowlist) | limpo ✓ |
| `bash -n install.sh` | sintaxe OK ✓ · `shellcheck` ausente |
| G1 segredos + G8 actions-pins | rodam no tier rápido ✓ |

Revalide a tabela quando o RunStart mudar a lista de ferramentas ou após upgrade de Node.

## Fonte

Skill original do chiros-swe-loop-harness (sem adaptação externa). Complementa os gates G1
(`quality/lib/gates/hygiene.mjs`) e G8 (`quality/lib/gates/workflows.mjs`) — o gate reprova
o diff; o laudo orienta a correção. Índice vivo: AGENTS.md §7.

