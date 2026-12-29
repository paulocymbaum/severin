# Arquivo de poka-yoke — gates determinísticos por modo de falha (FMEA)

> Este é o arquivo central que mapeia **cada modo de falha das planilhas FMEA** para o
> **gate determinístico** que o detecta no código, com o **livro de regras
> anti-falso-positivo** que torna o veredito confiável. Fonte:
> [docs/fmea-frontend.md](./fmea-frontend.md) (52 modos) e
> [docs/fmea-backend-servidor.md](./fmea-backend-servidor.md) (83 modos). Mesma
> premissa do motor: o gate que reprova sem causa real é tão nocivo quanto o que não
> reprova — porque ensina a ignorar o veredito.
>
> **Status:** inventário DECIDIDO (ADR-0008) e **implementado** — 26 gates G10–G35 em
> `quality/lib/gates/pokayoke/` (`_engine.mjs` + `codigo/config/deps/negativo/smoke.mjs`).
> Todo gate nasce em **MEDIDA (warn)** e sobe para **BLOCK (fail)** por gate via `pokayoke.block`
> no perfil (§4). O veredito vigente de cada gate vive no perfil e em `--status` (abaixo), não
> neste texto; a linha do FMEA correspondente cita o gate real.

**Implementação:** G10–G20 no tier rápido · G21–G25, G31, G32, G34, G35 no rotina ·
G26–G30 e G33 no completo. Testes: `node --test quality/test/gates/pokayoke/`. Precisão:
`node scripts/pokayoke-precision.mjs [gate]` roda o corpus
`quality/examples/pokayoke/<n>/{positivo,negativo}` — **21 gates com corpus, FP = 0 · FN = 0**
(G26–G30 não têm corpus de arquivo: são smoke HTTP, cobertos por `smoke.test.mjs` com servidor
real; um gate sem corpus reprovado, não pulado). `node scripts/pokayoke-precision.mjs --status`
mostra o baseline MEDIDA (hits de runs reais, em `quality/.state/pokayoke/`, local e gitignored)
× BLOCK do perfil — é o insumo da promoção. Autorreferência: os gates não auditam o material do
PRÓPRIO harness que o init semeia (`quality/lib`, `quality/hooks`, `quality/agents` e
`bin/chiros-swe-loop-harness.mjs`); todo o resto do hospedeiro — inclusive `bin/` dele — é auditado.

**Ferramentas dinâmicas:** o plano do que instalar é derivado do perfil (stacks) + gatilhos de
arquivo no tree + registro `quality/config/ferramentas.json`; o comando é autocontido, com o bin
que o init copia para o destino: `node bin/chiros-swe-loop-harness.mjs tools [--install] [--json]`
(ADR-0009). Ferramenta ausente segue honesta ("não auditado") até o plano instalá-la — e
recorte não declarado no perfil (smoke, artefato, convenção de teste negativo) também é
"não auditado": nenhum gate em silêncio.

## 1. Como ler (schema)

| Campo | Valores |
|---|---|
| **Gate** | `G<nn> <slug>` — numeração continuando o registry atual (`quality/lib/gates/`: G1 segredos, G8 actions-pins, G9 sintaxe; próximos livres: G10+) |
| **IDs FMEA** | linhas cobertas em `fmea-frontend.md` / `fmea-backend-servidor.md` |
| **Detecção** | padrão exato (regex/comando/smoke) — determinístico: mesmo tree → mesmo veredito |
| **Classe** | `grep` · `config-lint` · `smoke-http` · `dep-audit` · `negative-test` · `artifact` |
| **Tier** | `rapido` (a cada edição, só arquivos alterados) · `rotina` (tree inteiro) · `completo` (smoke com ambiente) |
| **Guardas** | regras anti-FP aplicadas (R1–R10, §2) |
| **Veredito** | NÃO vive neste inventário: vale o que `pokayoke.block` do perfil declara e o `--status` mostra — BLOCK (falha alto) para os listados, MEDIDA (warn + baseline) para os demais; nunca silêncio |
| **Status** | `proposto` · `implementado (arquivo)` · `bloqueado por <pendência>` — implementação, não veredito |

## 2. Livro de regras anti-falso-positivo

Vale para **todos** os gates deste arquivo. Um gate que descumpre uma regra não sobe de
tier.

| # | Regra | Como se aplica |
|---|---|---|
| R1 | **Dois passos** | 1º passo: match bruto do padrão. 2º passo: validação de contexto (mesma função/bloco, tipo do valor, config global). Veredito de bloqueio **só após o 2º passo** — a regra consagrada no §5 da skill `security-review` (o `exec(` cru virou falso positivo sem ela). |
| R2 | **Escopo por convenção do perfil** | Respeitar `generatedGlobs` do perfil (`*.g.dart`, `dist/`, `node_modules/`, `quality/examples/`, `docs/`) + allowlist de pastas por projeto no campo `pokayoke` de `quality/profile/<nome>.json`. |
| R3 | **Exceção auditável, não invisível** | Lista `pokayoke.allow` no perfil: `{ gate, globs?, motivo, ate }` — versionada, com prazo (expirada vira o alerta `pokayoke.allowExpired` à parte e o hit continua valendo) e listada no relatório do gate como `pass` **com o motivo** (`pokayoke.allowOk`). O oposto do `eslint-disable`: a exceção tem dono, escopo e validade. Vale para todos os gates, inclusive os de configuração e o G18. |
| R4 | **Âncora de taint** | Exigir co-ocorrência de entrada controlada no mesmo escopo: SQL concat só reprova com variável interpolada (constante literal isenta); `dangerouslySetInnerHTML` com constante isenta. |
| R5 | **Whitelist de APIs seguras por stack** | Campo `pokayoke.safe` no perfil: `sqlx query!`, `db.query(sql, params)`, DOMPurify importado no arquivo, `yaml.safe_load`, `flutter_secure_storage` na mesma função, filtro global de antiforgery no `Program.cs`. O gate falha só no que não casa com a whitelist. |
| R6 | **Self-test obrigatório com fixtures** | Cada gate roda contra `quality/examples/pokayoke/<gate-id>/positivo/` e `/negativo/` (padrão dos self-tests do motor). Gate sem self-test não sobe de tier. |
| R7 | **Veredito em dois níveis com precisão medida** | `BLOCK` exige FP = 0 no corpus (R6) e revisão dos hits reais do baseline; abaixo disso, `MEDIDA` (warn). O veredito vigente vive em `pokayoke.block` do perfil e em `--status`; a linha do FMEA cita o gate. Ferramenta ausente ou auditoria que falhou = "não auditado", nunca veredito. |
| R8 | **Janela de contexto por bloco** | Padrões multi-linha (ex.: `MapPost` sem `[ValidateAntiForgeryToken]`) casam por handler/bloco, nunca por arquivo inteiro. |
| R9 | **Baseline em modo MEDIDA** | Em MEDIDA o gate só alerta e grava cada hit em `quality/.state/pokayoke/<gate>.json` (baseline local, por máquina, gitignored); `--status` cruza baseline × perfil para embasar a promoção. Ao entrar em BLOCK o gate reprova **todo** hit — inclusive o débito já gravado: corrija o débito antes de promover. Testes nunca gravam no baseline do host. |
| R10 | **FP/FN conhecidos vivem no FMEA** | Cada linha do FMEA ganha coluna "FP conhecido" quando o gate existir; a `retrospectiva` recalibra o padrão quando um FP real escapar. |

## 3. Inventário de gates (G10–G35, 5 fases)

### Fase 1 — Grep de código (tier `rapido`; só arquivos alterados)

| Gate | IDs FMEA | Detecção (padrão exato) | Guardas | Status |
|---|---|---|---|---|
| G10 `sql-concat` | N1, D1, B1, P3, G3, R3 · T3 (fmea-frontend W1/DB1 cross) | por stack, no arquivo alterado: Dart `(?i)(select\|insert\|update\|delete)[^\n]*\$\{`; Node/TS `(select\|insert\|update\|delete).*\+\|``\$\{`; Go `fmt\.Sprintf\("(?i)(select\|insert\|update\|delete)`; Rust `format!\("(?i)(select\|insert\|update\|delete)`; Python `f"(?i)(select\|insert\|update\|delete)` + `\.raw\(\|text\(`; .NET `FromSqlRaw\|ExecuteSqlRaw` com interpolação | R1 · R2 · R5 (driver parametrizado na whitelist) | implementado |
| G11 `command-exec` | T5, P6, G5, D2, S1 | `shell:\s*true` · `shell=True` · `exec(` (child_process) · `Process\.run.*shell:\s*true` · `eval(` com variável | R1 (input no argv) · R3 (exemplo didático marcado) · R2 | implementado |
| G12 `unsafe-deserialization` | T9, B2, P2 | `BinaryFormatter` · `TypeNameHandling\.(Auto\|All)` · `pickle\.load(` · `yaml\.load(` sem `SafeLoader` · `unserialize(` de input | R1 · R5 (SafeLoader/JSON) · R2 (tests) | implementado |
| G13 `debug-surface` | P5, N9, D7 | `debug=True` · `use_debugger` · `--inspect` · `--observe` · `NODE_ENV=development` em compose/procfile/entrypoint | R2 (só arquivos de deploy) · R8 · R9 | implementado |
| G14 `tls-bypass` | F4, B8, DB10 | `badCertificateCallback\|onBadCertificate.*true` · `rejectUnauthorized:\s*false` · `CERT_NONE` · `sslmode=disable` | R1 (literal `true/false` no 2º passo) · R3 (mock TLS em tests) | implementado |
| G15 `log-raw` | T6, P8, G7, R6, D4, F6 | `print(\|debugPrint(\|console\.log(` fora de guard `kDebugMode`/`import.meta.env.DEV`/`NODE_ENV !== 'production'` | R2 (só runtime src) · R5 (função de log/mask do projeto) | implementado |
| G16 `storage-plain` | F3, W3, B4, T1 | `SharedPreferences\|localStorage\|sessionStorage` com chave `(?i)token\|secret\|password\|credential` | R4 (chave literal) · R5 (`secure_storage` na mesma função isenta) | implementado |
| G17 `unsafe-render` | W1, F7, B1-fe | `dangerouslySetInnerHTML` · `v-html` · `(MarkupString)` · `HtmlString` · `innerHtml` | R4 (constante isenta) · R5 (DOMPurify/sanitizador no mesmo arquivo) | implementado |
| G18 `antiforgery-gap` | B7, B5 | bloco `MapPost\|[HttpPost]` sem `[ValidateAntiForgeryToken]` (janela por handler) | R8 (janela de bloco) · R5 (filtro global no `Program.cs` isenta) | implementado |
| G19 `manifest-mobile` | F5, F8 | `allowBackup="true"` com storage de credencial · `exported="true"` sem intent-filter · `usesCleartextTraffic="true"` | R2 (só AndroidManifest) · R1 | implementado |
| G20 `webview-bridge` | F2, W9-fe | `addJavaScriptChannel\|javascriptMode\|addJavascriptInterface` · `postMessage` sem checagem de `event.origin` | R4 (allowlist de domínio no mesmo arquivo) · R7 | implementado |

### Fase 2 — Lint de config/manifest (tier `rotina`; tree inteiro)

| Gate | IDs FMEA | Detecção | Guardas | Status |
|---|---|---|---|---|
| G21 `compose-hardening` | DB2, SV4, SV5, D4-fe, N9 | porta de banco (5432/3306/27017/6379) published · `/var/run/docker.sock` montado · `privileged: true` · `cap_add: SYS_ADMIN` · portas dev (2375, 9229) | R2 (só compose de prod) · R5 (serviço em allowlist) | implementado |
| G22 `firebase-config` | FB1, FB2, FB5, FB6 | `firestore.rules` com `allow (read\|write):\s*(if true\|;)` · `firebase.json` sem bloco `headers` (CSP/HSTS/X-Frame) | R4 (coleção pública em allowlist) · R8 (lê a regra inteira) · G35 (teste de rules) | implementado |
| G23 `nginx-hardening` | D2-fe, T6-fe, T5-fe | SPA fallback (`try_files … /index.html`) sem `deny` de dotfiles · sem HSTS/`frame-ancestors` | R2 (config de prod) · R9 | implementado |
| G24 `migration-guard` | DB7 | `DROP TABLE\|DROP COLUMN\|TRUNCATE` sem transação/flag de confirmação | R5 (framework transacional isenta) · R7 | implementado |
| G25 `ci-input` | S2, S3 | `${{ github.event.* }}` interpolado dentro de `run:` · token de registry sem expiração | R1 · R8 · complementa **G8 `actions-pins`** (existente) | implementado |

### Fase 3 — Smoke HTTP (tier `completo`; contra ambiente de teste)

| Gate | IDs FMEA | Detecção | Guardas | Status |
|---|---|---|---|---|
| G26 `smoke-headers` | T5-fe, T6-fe, FB6, B10, N7, P7 | CSP com nonce (sem `unsafe-inline`) · `frame-ancestors` · HSTS · CORS sem `*`+credentials | R2 (rotas públicas em allowlist) · R9 | implementado |
| G27 `smoke-static` | D2-fe, SV9, T8 | `GET /.env`, `/.git/config`, `/console`, `/debug`, `/swagger` → esperado 403/404 | R2 (rotas de dev por stack) · R5 | implementado |
| G28 `smoke-error` | T8 | resposta de erro sem stacktrace/path (`node_modules`, `at `, `Exception`) | R1 (corpo → header) | implementado |
| G29 `smoke-redirect` | W4, B9-fe | redirect para fora da allowlist | R5 (allowlist por perfil) | implementado |
| G30 `smoke-ssrf` | T4, SV1, W10 | probe link-local/`169.254.169.254` em endpoint de fetch por URL | R2 (só endpoints inventariados no spec) — senão OPEN "não auditado" | implementado |

### Fase 4 — Dependência/versão e artefato (tier `rotina`)

| Gate | IDs FMEA | Detecção | Guardas | Status |
|---|---|---|---|---|
| G31 `audit-prod` | T3, T2-be, B6, D6, F9, G1-go, P4, R1-be | `pnpm audit --prod` · `dotnet list package --vulnerable --include-transitive` · `pip-audit` · `govulncheck ./...` · `cargo audit` — bloqueando high/critical | R7 (ferramenta ✘ = "não auditado", nunca veredito) · exceção versionada para advisory sem fix | implementado · `pip-audit`/`govulncheck`/`cargo audit` ausentes nesta máquina (skip na) |
| G32 `engine-pin` | DB3, DB4, DB8, SV3 | versão de engine/base vs tabela mínima no perfil (pg ≥17.6, Mongo ≥ fix MongoBleed, Redis imagem oficial, base por digest) | R5 (tabela mínima no perfil) | implementado |
| G33 `artifact-clean` | T2-fe, SV7, SV9, T13 | build sem `.map` público · layer de imagem sem segredo (`docker history`) · dist sem padrão de segredo | R2 · R1 (2º passo abre o arquivo) | implementado |

### Fase 5 — Teste negativo estrito (estende `mapear-testes`)

| Gate | IDs FMEA | Detecção | Guardas | Status |
|---|---|---|---|---|
| G34 `authz-negative` | T3-be, W8, B2, B8, W2, FB8 | handler de mutação/rota protegida nova sem teste negativo (401/403) associado no mapa | R2 (convenção de nome de teste do perfil) | implementado |
| G35 `rules-negative` | FB1, FB2, FB5 | regra nova de Firestore/Storage sem teste de negativo no emulator | R2 · R9 | implementado |

**Cobertura:** ~80 dos 135 modos das duas planilhas; todos os RPN ≥ 200 estão em
alguma fase. IDs sem gate próprio (ex.: D1–D7 de Dart compartilham G10/G11/G13/G14/G15;
N1 e D1 compartilham G10) são cobertos pelos gates da mesma classe — a coluna "IDs
FMEA" de cada linha é o vínculo vivo.

## 4. Ciclo de vida de um gate

1. **Proposto** (linha nesta tabela, status `proposto`) — vira card no backlog.
2. **Implementado**: PR com fixtures `positivo/negativo` (R6), tier e veredito no
   registry, execução em modo MEDIDA (R9) na primeira rodada.
3. **Baseline em run real** (R9): com o wiring ativo, todo hit em MEDIDA é gravado em
   `quality/.state/pokayoke/<gate>.json` (gate, arquivo, linha, padrão, quando; teto 200).
   `node scripts/pokayoke-precision.mjs --status` cruza o baseline com `pokayoke.block` do
   perfil e mostra, por gate, hits reais, arquivos e último hit.
4. **Promovido a BLOCK**: FP = 0 no corpus (R7) **e** padrão determinístico ou hit real
   revisado; o dono acrescenta o gate a `pokayoke.block` do perfil (o `--status` imprime o
   trecho). A coluna poka-yoke da linha do FMEA passa a apontar o gate real.
5. **Exceções**: sempre via R3 (lista `pokayoke.allow` do perfil, com motivo e prazo), listadas no relatório com o motivo.

### Promoção neste host (chiros-swe-loop-harness, 2026-12-20) — o vigente é sempre `pokayoke.block` do perfil + `--status`

| Modo | Gates | Critério |
|---|---|---|
| **BLOCK** (11) | G11 command-exec · G12 deserialização · G14 TLS · G16 storage · G21 compose · G22 rules/firebase.json · G25 ci-input · G31 audit-prod · G32 engine-pin · G33 artefato · G35 rules-negative | FP = 0 no corpus + padrão determinístico (literal/estrutural, sem inferência de contexto) — reprovam o commit |
| **MEDIDA** (15) | G10 SQL · G13 debug · G15 log · G17 render · G18 antiforgery · G19 manifest · G20 webview · G23 nginx · G24 migration · G26–G30 smoke · G34 authz-negative | padrão heurístico (depende de janela/guard) ou precisa de ambiente: seguem em baseline até o `--status` mostrar 0 hits reais revisados |

Reverter um gate para MEDIDA = removê-lo da lista no perfil (`quality/profile/chiros-swe-loop-harness.json`).

## 4.1 Configuração do perfil (exemplo completo, validado pelo schema)

O perfil reprova forma errada no campo (`validateProfile`): id fora de `pokayoke-gNN`, exceção
sem motivo ou com data fora de `AAAA-MM-DD`, campo desconhecido, subobjeto como lista.

```json
"pokayoke": {
  "block": ["pokayoke-g11", "pokayoke-g25"],
  "allow": [{ "gate": "pokayoke-g10", "globs": ["src/legado/**"], "motivo": "módulo legado até a migração", "ate": "2027-06-30" }],
  "safe": { "pokayoke-g10": ["\\?\\s*\\[\\s*\\w+\\s*\\]"], "pokayoke-g22": ["match\\s+/publicos?/"] },
  "smoke": {
    "baseUrl": "https://hml.app.exemplo.com",
    "rotas": ["/", "/app"],
    "erro": "/api/__erro",
    "redirect": { "rota": "/login", "param": "next", "allowlist": ["app.exemplo.com"] },
    "fetchEndpoints": ["/api/proxy-imagem"],
    "authExplicita": true
  },
  "deps": { "ignore": [{ "id": "lodash", "motivo": "sem fix disponível (GHSA-xxxx)", "ate": "2027-01-31" }] },
  "engines": { "postgres": "17.6", "mongo": "7.0", "redis": "7.0", "nginx": "1.25" },
  "artifact": { "dist": "dist" },
  "authz": { "handlerGlobs": ["functions/src/routes/**"], "scanRepo": true },
  "rulesTest": "firestore/test/rules.test.ts"
}
```

### G22 de fato — testes de rules no emulator (receita do host)

O gate G22 faz o lint estático; a prova comportamental roda no emulator, no CI do host:

```bash
firebase emulators:exec --only firestore "vitest run firestore/test/rules.test.ts"   # teste negativo por regra
node scripts/pokayoke-precision.mjs pokayoke-g22                                   # precisão do lint
```

`rulesTest` aponta para esse arquivo: G35 reprova regra nova (`match` a mais no diff) quando
o arquivo de testes não existe ou não cobre a convenção.

## 5. Critérios de aceitação (valem para qualquer PR de gate)

- Determinismo: mesmo tree + commit → mesmo veredito, evidência por hash.
- Nunca silêncio: falha abre com caminho + ação.
- Zero BLOCK sem 2º passo (R1).
- Allowlist viva só no perfil do hospedeiro — sem hardcode no gate (o núcleo é agnóstico).
- Self-test no corpus antes de subir de tier (R6).

## 6. Fontes e manutenção

- Planilhas-fonte: `docs/fmea-frontend.md` · `docs/fmea-backend-servidor.md` — a
  `retrospectiva` adiciona linhas lá e o gate correspondente nasce aqui.
- Plano de execução detalhado: `docs/entregas/2026-12-19-gates-pokayoke/SUMMARY.md`.
- Decisão arquitetural: [ADR-0008](./decisions/ADR-0008-gates-deterministicos-poka-yoke-mapeados-do-fmea-com-regras-.md).
- Motor: `node quality/run.mjs` · tiers e risco em `docs/harness/10-motor-de-qualidade.md`.
