# FMEA de Segurança de Frontend — por stack

> Planilha FMEA (Failure Mode and Effects Analysis — padrão AIAG-VDA) para os modos de
> falha de **segurança de frontend** das stacks que este sistema cobre. Mesma lógica da
> planilha viva do README: catalogar o modo de falha, graduar **Severidade × Ocorrência ×
> Detecção (RPN = S×O×D)** e derrubar os três com **controles que são código, não
> disciplina**. Cada modo de falha é fundamentado por **caso real** (CVE ou incidente
> público, coluna própria e seção [§13](#13-casos-reais-que-fundamentam-a-planilha)) —
> quando um controle ainda não existe como gate/skill, ele vira o próximo card de
> backlog, não uma lição aprendida na dor.

## 1. Escopo

**Stacks de frontend cobertas por este sistema** (uma planilha por tipo):

| Planilha | Stack | Ferramenta de build/dep neste ambiente |
|---|---|---|
| [§4 T](#4-t--transversal-qualquer-stack-de-frontend) | Transversal — vale para qualquer frontend | gates do harness |
| [§5 W](#5-w--web-typescriptnode-pnpm-react-next-vue) | Web TypeScript/Node (pnpm): React, Next.js, Vue, SPA/SSR | `pnpm audit` ✅ |
| [§6 F](#6-f--dartflutter-mobile--flutter-web) | Dart/Flutter: app mobile + Flutter Web | `flutter analyze` ✅ |
| [§7 B](#7-b--net-blazor-server-webassembly-maui) | .NET Blazor: Server, WebAssembly, MAUI | `dotnet list package --vulnerable` ✅ |
| [§8 FB](#8-fb--firebase-como-backend-de-frontend) | Firebase como backend de frontend (Auth, Firestore/Storage, Hosting) | `firebase` CLI ✅ |
| [§9 D](#9-d--hospedagemedge-docker-nginx-cdn) | Hospedagem/edge: Docker, nginx, CDN | `docker` ✅ |

**Fora do escopo deste doc:** backends e tooling em Go, Rust, Python (uv) e shell — a
revisão de segurança deles segue a camada 5 da skill `security-review` (§7) e a política
de `SECURITY.md`. Ferramenta marcada ✘ no ambiente (ex.: `osv-scanner`) gera linha
"não auditado neste ambiente" no laudo — nunca cobertura presumida.

## 2. Método e escalas

Graduação 1–10, herdados do AIAG-VDA:

| Nota | Severidade (S) — efeito se ocorrer | Ocorrência (O) — sem o controle | Detecção (D) — sem o controle |
|---|---|---|---|
| 10 | roubo de conta/dado pessoal em massa, RCE | acontece em todo projeto | invisível (só sob ataque) |
| 7–9 | tomada de sessão, bypass de autorização, execução no cliente | comum em projeto agentic (padrão repetido por IA) | só revisão humana manual |
| 4–6 | vazamento parcial, phishing, defacement | às vezes, depende da feature | gate detecta às vezes |
| 1–3 | higiene, exposição sem exploração direta | raro (exige erro incomum) | gate determinístico bloqueia sempre |

**RPN = S × O × D** (máx. 1000). **RPN′** é o alvo **após o controle existir** — a
severidade S é inerente ao modo de falha e não muda; o que o controle derruba é
Ocorrência (a falha nasce menos) e Detecção (quando nasce, um gate pega).

**Calibração por caso real:** O sobe quando o caso mostra exploração em massa ou
automação (KEV, botnets, worms); D sobe quando só terceiro detectou — no caso Magecart/
British Airways, a própria ICO registrou que **nenhuma medida da BA detectaria a
alteração do código do site**: a exfiltração foi denunciada por terceiro.

**Regra de ação:**

| RPN atual | Ação |
|---|---|
| ≥ 200 | controle vira gate/skill **neste ciclo** (bloqueia, falha alto) |
| 100–199 | card no backlog com o controle especificado |
| < 100 | monitorar; a `retrospectiva` reabre se O crescer |

## 3. Como usar no ciclo

1. **Antes do código** (`eval-gate-author` / spec): use a planilha da stack para escolher
   os modos de falha que a feature pode nascer com — o gate que prova a lacuna vem daqui.
2. **Durante** (`implementar-tarefa`): tier rápido roda os gates existentes citados como
   poka-yoke; o que não é gate ainda entra no checklist de revisão da stack.
3. **Revisão** (`frontend-ui-ux`, `break-ui`, `security-review`): atualizam O e D das
   linhas com evidência do diff — avaliação medindo, não presumindo.
4. **Retrospectiva**: modo de falha novo sem cobertura = linha nova na planilha da stack;
   controle que virou gate = coluna poka-yoke apontando o gate novo.

Poka-yokes citados que já existem no harness: **G1 `secretsGate`**
(`quality/lib/gates/hygiene.mjs`), **G8 `actions-pins`**
(`quality/lib/gates/workflows.mjs`), skills `security-review`, `frontend-ui-ux`,
`break-ui`, `mapear-testes` + `scripts/test-map.mjs --strict`. Onde a coluna diz
"gate sugerido", não existe ainda — é o card, não um gate.

---

## 4. T — Transversal (qualquer stack de frontend)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| T1 | Segreto/token no bundle (`NEXT_PUBLIC_*`, `import.meta.env`, string de provedor) | uso abusivo de API/conta cloud na chave vazada | — | 10 | 5 | 3 | **150** | env de frontend só com valores públicos; segredo vive só em backend/edge function | G1 `secretsGate` + grep de padrões de provedor no tier rápido | 20 |
| T2 | Source maps de produção publicados | código-fonte, paths e comentários internos expostos | — | 7 | 6 | 5 | **210** | build sem source map em prod (ou ofuscado/private) + checagem do artefato no build | gate sugerido: artefato de build sem `.map` público | 42 |
| T3 | Vulnerabilidade conhecida em dep de produção sem auditoria no CI | RCE/XSS herdado de lib; exploração automática | CVEs de React/Next.js abaixo (React2Shell explorado em massa em 48h) | 8 | 7 | 6 | **336** | auditoria de deps de produção no tier rotina, bloqueando high/critical | `pnpm audit --prod` / `osv-scanner` (✘ nesta máquina → "não auditado" no laudo) | 64 |
| T4 | Dep comprometida em massa por roubo de conta de mantenedor (worm de supply chain) | credenciais de devs publicadas; versões maliciosas publicadas em cadeia | **Shai-Hulud** (set/2025): 500+ pacotes, alerta CISA, credenciais exfiltradas a repo público; upstream s1ngularity/Nx (ago/2025) | 9 | 4 | 8 | **288** | lockfile obrigatório no diff; `postinstall` exige aprovação; revogar tokens npm/GitHub em incidente; rebuild limpo com cache purge | hooks de diff + revisão do lockfile | 81 |
| T5 | CSP ausente ou com `unsafe-inline`/`unsafe-eval` | XSS de terceiros/anúncio executa sem barreira | polyfill.io rodou first-party na origem de cada site vítima (2024) | 7 | 7 | 7 | **343** | CSP com nonce (SSR) ou hash, começando em report-only e endurecendo por ambiente | gate sugerido: smoke test de headers com veredito | 105 |
| T6 | Clickjacking (sem `frame-ancestors`) | UI sobreposta induz clique do usuário (transfer, grant) | — | 5 | 6 | 8 | **240** | `Content-Security-Policy: frame-ancestors 'none'` (ou allowlist) no hosting/edge | gate sugerido no smoke de headers | 20 |
| T7 | Script de terceiros (analytics, chat) sem isolamento | comprometimento da lib compromete a página inteira | polyfill.io: 490k+ sites incorporavam o script, com trust de CSP de domínios bancários/governamentais | 8 | 5 | 7 | **280** | allowlist de domínios, `integrity`/SRI quando aplicável, carregamento lazy pós-interação | revisão da `frontend-ui-ux` + allowlist no code owner | 96 |
| T8 | PII/dado pessoal em `console.log`/logging de client em produção | PII em console/Sentry de terceiros | — | 8 | 6 | 6 | **288** | lint bloqueando logging cru em prod + strip no build; política PII do perfil (`packs`) | gate de lint do tier rápido | 48 |
| T9 | CORS largo (`Access-Control-Allow-Origin: *` com credenciais) | qualquer origem lê resposta autenticada | — | 7 | 4 | 6 | **168** | allowlist de origens por ambiente; teste de contrato do header | gate sugerido: teste de contrato de headers | 28 |
| T10 | Widget de terceiros com token OAuth de escopo largo comprometido | exfiltração em massa dos dados dos clientes da widget | **Salesloft Drift** (ago/2025): token OAuth roubado → 700+ organizações afetadas (Salesforce, Google Workspace; vítimas: Cloudflare, Zscaler, Palo Alto, Workday) | 9 | 3 | 8 | **216** | escopo mínimo de OAuth por integração; revogação/rotação de token; não embutir credencial ampla em widget; monitorar export de dados | revisão de integração no code owner; G8 `actions-pins` cobre o vetor GitHub | 54 |
| T11 | Skimming de pagamento: script first-party alterado sem detecção de integridade | cópia de cartão em massa, multa regulatória | **Magecart/British Airways** (2018): 22 linhas de JS editadas no site; 429.612 clientes; multa de £20M (ICO); detectado por terceiro — a ICO registrou que nenhum controle interno detectaria | 10 | 3 | 9 | **270** | CSP estrita (bloqueia exfiltração para domínio externo), SRI/monitoramento de integridade dos scripts servidos, alerta em mudança de asset de pagamento | gate sugerido: hash dos assets críticos no smoke de build | 90 |
| T12 | CDN pública de lib/framework mudando de dono e envenenando o script | redirecionamento/malware distribuído a todos os sites que incorporam | **polyfill.io** (2024): vendida à Funnull, injetou redirects maliciosos; 490k+ sites (Censys: 384.773 hosts); sancionada pela OFAC (2025); BootCDN/BootCSS/Staticfile rastreados ao mesmo operador | 8 | 2 | 7 | **112** | self-host de libs críticas (polyfill desnecessário em browsers modernos); CSP allowlist de scripts; SRI | revisão de dep externa + SRI no code owner | 16 |
| T13 | Conta de mantenedor de dep comprometida por phishing injeta payload no bundle de produção | interceptação de pagamentos/crypto no browser do usuário final | **chalk/debug** (set/2025): phishing `npmjs.help`; 18 pacotes com 2 bi downloads/semana; payload browser que intercepta `fetch`/`XMLHttpRequest`/`window.ethereum`; Vercel identificou 76 projetos com builds contaminados e purgou cache | 9 | 3 | 7 | **189** | lockfile pinado; rebuild + cache purge obrigatórios quando advisory de dep; `pnpm approve-builds`; mínimo de deps rodando no browser | revisão do lockfile + rebuild em incidente | 36 |

**Top transversal:** T5 (343), T3 (336), T4 (288), T8 (288), T7 (280), T11 (270) — todos
≥ 200: controle imediato é o que a planilha exige.

## 5. W — Web TypeScript/Node (pnpm: React, Next.js, Vue)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| W1 | XSS via `dangerouslySetInnerHTML`/`v-html` com entrada de usuário | execução de script no contexto da sessão | CVE-2025-6725: XSS no componente PDF Viewer do Telerik UI for Blazor (padrão de componente que renderiza conteúdo) | 8 | 5 | 4 | **160** | sanitização (DOMPurify) na borda; HTML cru só de fonte confiável versionada | gate sugerido: grep de `dangerouslySetInnerHTML`/`v-html` sem sanitizador no arquivo | 48 |
| W2 | Autorização só no middleware (não é fronteira do framework) | rotas protegidas acessíveis sem login | **CVE-2025-29927**: bypass por header `x-middleware-subrequest`, CVSS 9.1, PoC público, **KEV da CISA (dez/2026)**; **CVE-2026-154809**: bypass por query param duplicado; o Next.js reclassificou bypass de Proxy como bug comum — "Proxy não é fronteira de autorização" | 9 | 4 | 9 | **324** | autorização perto do dado (Server Components/Actions, Route Handlers, DAL) — nunca só no middleware; framework pinado; teste negativo por rota protegida | teste negativo no `mapear-testes` | 36 |
| W3 | Token de sessão em `localStorage`/`sessionStorage` | XSS rouba o token; sessão sequestrada | — | 9 | 6 | 7 | **378** | cookie `httpOnly` + `SameSite=Lax`/`Strict` + `Secure`; storage só para dado não-sensível | revisão da `frontend-ui-ux` (estado de auth) + gate sugerido de grep | 81 |
| W4 | Open redirect via query (`?next=`, `?returnTo=`) | phishing com domínio legítimo | cadeia de redirect de Server Action vazando credencial (CVE-2026-154798) explora a mesma validação frouxa de destino | 6 | 6 | 7 | **252** | allowlist de paths relativos/origens; rejeitar URL absoluta de fora | teste unitário de redirect + gate sugerido | 36 |
| W5 | CSRF em API de cookie com `SameSite` frouxo ou ausente | ação autenticada forjada por terceiro | — | 8 | 4 | 7 | **224** | `SameSite=Lax`/`Strict` + token anti-CSRF (duplo submit) nas mutações | teste e2e de mutação cross-site | 32 |
| W6 | Prototype pollution via merge de query/body (`deepmerge`, parser laxo) | bypass de flag/ACL; gadget de XSS | **CVE-2019-11358** (jQuery `$.extend`): XSS via `Object.prototype`, afetou Drupal/Joomla/TYPO3/Synology; **NDSS 2022 "Probe the Proto"**: 1M+ sites reais medidos, dezenas de sites vulneráveis a pollution por query com gadget de XSS | 7 | 3 | 8 | **168** | validação por schema (zod) em toda entrada externa; merge sem `__proto__`; objetos dinâmicos com prototype nulo | schema obrigatório na borda (revisão) | 28 |
| W7 | PII serializada no payload de SSR/hidratação (`getServerSideProps`, loader) | dado sensível visível no HTML/fonte | — | 8 | 4 | 8 | **256** | contrato de props: nunca serializar além do mínimo; dado derivado no server | revisão de contrato + `break-ui` no dado extremo | 64 |
| W8 | Rota/Server Action/endpoint sem autorização (IDOR, mass assignment) | leitura/escrita de recurso de outro usuário | o advisory CVE-2026-154809 explicita: "aplicações que fazem a autorização no destino não são afetadas" — o padrão que salva é o que W8 exige | 9 | 5 | 7 | **315** | checagem de auth+ownership em **cada** handler (nunca só na UI) + teste de negativo | `mapear-testes` `--strict`: handler novo sem teste negativo = lacuna | 54 |
| W9 | Listener `postMessage` sem checagem de `event.origin` | mensagem forjada dispara ação no app | — | 8 | 3 | 8 | **192** | validar origem+schema da mensagem; listener só para domínio conhecido | lint rule sugerida + revisão | 36 |
| W10 | SSRF em fetch server-side controlado por input (Next Image, OG preview, webhook, middleware `NextResponse.next()`) | servidor interno/cloud metadata alcançados | **CVE-2024-34351**: SSRF em Server Actions (header `Host`, CVSS 7.5, Assetnote); **CVE-2025-57822**: SSRF por middleware refletindo header `Location` (zhero_web_sec encadeou com cache poisoning em alvo real, 2026) | 8 | 3 | 8 | **192** | `remotePatterns`/allowlist de hosts; bloquear IP privado/DNS rebinding; nunca refletir header request→response sem validação | gate sugerido: config de allowlist versionada | 32 |
| W11 | RCE pré-autenticação na desserialização do protocolo Flight (RSC/Server Functions) | shell no servidor de frontend a partir de um POST | **React2Shell, CVE-2025-55182** (dez/2025): CVSS 10.0, RCE pré-auth via `react-server-dom-*`; exploração em massa em <48h; Cloudflare: 582M de hits em 8 dias; afeta Next.js App Router **por padrão** (mesmo sem Server Action definida: basta o header `Next-Action`), Waku, Vite RSC plugin, React Router, RedwoodSDK | 10 | 3 | 6 | **180** | pacotes `react-server-dom-webpack/parcel/turbopack` pinados na versão corrigida; `pnpm audit` bloqueia o advisory; redeploy com cache purge após incidente | `pnpm audit --prod` no tier rotina | 20 |
| W12 | Exposição de código-fonte de Server Functions e chaves de criptografia do build | business logic e chaves expostas sem segredo commitado | **CVE-2025-55183**: endpoint App Router retorna código compilado de Server Functions (dez/2025); **GHSA-rq6j-fh97-5944** (High, dez/2026): `distDir` mal configurado expõe artefatos e chaves de criptografia de Server Action | 7 | 3 | 7 | **147** | framework pinado; `distDir` fora de pasta servida; segredo nunca hardcoded em Server Function | gate de config sugerido + G1 no diff | 14 |
| W13 | XSS 0-click via mecanismo de fetch/prefetch do framework e cache poisoning de rota SSR | XSS sem interação servido a outros usuários via CDN | **CVE-2024-46982**: cache poisoning de rota SSR pages router (7.5); **GHSA-v7pf-f7p7-pj9g** (dez/2026): XSS via prefetch cross-origin de `Link` (só visualizar a página basta); pesquisa **Re:CACHE** (2026): SXSS 0-click em alvo real por dupla cache poisoning | 8 | 3 | 8 | **192** | framework pinado; `Cache-Control` explícito em rota dinâmica; não renderizar `Link` com destino influenciável sem validação | gate de config de cache sugerido + revisão | 48 |
| W14 | Credencial de plataforma vazada por cadeia de redirects de Server Action | token/credencial do host entregue a origem do atacante | **CVE-2026-154798** (High 8.2, dez/2026): Server Action → rota local → redirect externo; afeta 13.x–16.x; release dez/2026 do Next.js corrigiu 8 vulnerabilidades, 5 High | 8 | 2 | 7 | **112** | patch pinado; auditar cadeia de redirects de Server Action; allowlist de destino final | revisão de redirect + teste de fluxo | 16 |

**Top web:** W3 (378), W2 (324), W8 (315), W5 (224), W13 (192) — ação imediata nos
primeiros; os demais no backlog com o controle especificado.

## 6. F — Dart/Flutter (mobile + Flutter Web)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| F1 | Deep link/App Link não validado (rota recebe parâmetro e dispara ação sensível) | intent/host forjado navega ou executa no app | — | 8 | 4 | 8 | **256** | allowlist de host/scheme; ação sensível exige re-confirmação in-app | teste de intent + revisão do manifest (`security-review` camada Dart) | 48 |
| F2 | WebView com JavaScript habilitado e ponte (`addJavaScriptChannel`) recebendo dado não confiável | script do conteúdo injeta comando no app | **CVE-2012-6636** (histórico): `addJavascriptInterface` permitia RCE por reflexão no Android <4.2 — a ponte JS/WebView é superfície de ataque clássica | 8 | 4 | 7 | **224** | JS desligado quando desnecessário; ponte com schema validado; WebView só em allowlist de domínio | revisão guiada + gate sugerido de grep em `webview` | 72 |
| F3 | Token/PII em `shared_preferences` (texto plano) | dado extraído via backup/root/dispositivo | — | 8 | 5 | 5 | **200** | `flutter_secure_storage` (Keychain/Keystore) para tudo que é credencial | gate sugerido: grep de `SharedPreferences` com chave de token | 32 |
| F4 | `badCertificateCallback` retornando `true` (sobras de dev) | MITM lê/traz tráfego TLS do app | — | 9 | 3 | 6 | **162** | callback proibido em release; pin de certificado onde o risco justifica | gate sugerido: grep de `onBadCertificate`/`badCertificateCallback` | 9 |
| F5 | `android:allowBackup`/`dataExtractionRules` padrão com dado sensível | backup/USB extrai storage do app | — | 7 | 4 | 8 | **224** | `allowBackup=false` (ou regras de exclusão) quando há credencial/PII | gate de manifest sugerido | 28 |
| F6 | `debugPrint`/log de PII sobrevive ao build de release | PII em logcat/console de produção | — | 8 | 5 | 6 | **240** | logging só com `kDebugMode` + função de log que mascara PII | gate do tier rápido (grep de `print(`/`debugPrint` fora do guard) | 32 |
| F7 | Flutter Web: XSS via `innerHtml`/`package:web` com entrada de usuário | script roda no contexto da PWA | — | 8 | 3 | 7 | **168** | não renderizar HTML cru; sanitizar quando inevitável | revisão + grep sugerido | 48 |
| F8 | Componente exportado indevidamente (`exported=true`), URL scheme consultado sem allowlist | componente externo invoca tela/ação interna | — | 6 | 4 | 8 | **192** | export mínimo no manifest; querier com allowlist de schemes | gate de manifest sugerido | 36 |
| F9 | Dep do pub com vulnerabilidade, sem auditoria de pub no CI | exploit herdado de pacote | — | 7 | 5 | 7 | **245** | `dart pub outdated`/`pub audit` no tier rotina; upgrade pinado no diff | rotina do motor + revisão do lock (`pubspec.lock`) | 42 |
| F10 | Dado sensível no clipboard sem expiração/máscara | app concorrente lê o clipboard | TikTok lendo clipboard do iOS 14 (2020): leitura de clipboard por apps virou incidente de privacidade público | 6 | 4 | 8 | **192** | limpar clipboard após timeout; mascarar valores copiados | controle de produto (review) | 72 |
| F11 | Redirect OAuth via URL scheme custom não verificado — outro app registra o mesmo scheme | account takeover silencioso (sessão SSO pré-existente dispensa interação) | **MITRE ATT&CK T1635.001** (URI Hijacking); **Ostorlab 2023**: takeover com Google/Facebook/Cognito/Okta; **Holtmann 2024**: `autoVerify=false` sequestra fluxo SSO arbitrário (Android <12, reportado ao Google); **Parecki 2024**: injeção de scheme no `ASWebAuthenticationSession` do iOS <17.4; caso real (dez/2026): takeover completo em app municipal | 8 | 3 | 9 | **216** | App Links verificado (`autoVerify=true` + `assetlinks.json`) / Universal Links (`associated domains`) — nunca scheme custom para token; `state` + PKCE obrigatórios (RFC 8252); SSO POST-based onde possível | revisão do manifest + teste de fluxo OAuth | 48 |

**Top Flutter:** F1 (256), F9 (245), F6 (240), F5/F2 (224), F11 (216) — ação imediata.
`flutter analyze` roda no gate; os greps de manifest/certificado/log são os gates
sugeridos.

## 7. B — .NET Blazor (Server, WebAssembly, MAUI)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| B1 | XSS via `(MarkupString)`/`HtmlString` com entrada de usuário | script no contexto da sessão | **CVE-2025-6725**: XSS (CWE-79) no PDF Viewer do Telerik UI for Blazor 3.6–9.0 — componente de terceiros renderiza conteúdo controlado | 8 | 4 | 5 | **160** | `MarkupString` só sobre conteúdo próprio versionado; sanitizar externo; componente de UI pinado com a correção | gate sugerido: grep de `MarkupString` com input + audit de dep | 32 |
| B2 | Autorização só na UI (botão/link escondido) sem checagem no handler/serviço | chamada direta ao método executa sem permissão | **CVE-2026-70183** (out/2026): resultado de autorização async stale em `AuthorizeRouteView` aplicado após navegação — bypassa o `[Authorize]` atual (GHSA-494h-xx7x-5frh) | 9 | 5 | 7 | **315** | `[Authorize]` + checagem de ownership no serviço (fonte da verdade fora do componente e do momento da renderização) | teste de negativo (`mapear-testes` `--strict`) | 36 |
| B3 | JS interop (`IJSRuntime`) executando string montada com input | injeção no lado JS | — | 8 | 3 | 7 | **168** | interop tipado (função+args), nunca string executável | revisão + gate sugerido de `InvokeExpression`/eval | 32 |
| B4 | Segredo em `appsettings.json` do WASM (código roda no cliente) | credencial visível para qualquer usuário | — | 9 | 4 | 5 | **180** | segredo só no server/API; WASM consome endpoint próprio | G1 `secretsGate` pega padrões de segredo no diff | 18 |
| B5 | Estado de auth assíncrono aplicado tardiamente no circuito (prerender, navegação) | ação executa com autorização de outro momento/usuário | **CVE-2026-70183** (out/2026): resultado stale de `AuthorizeRouteView` após mudança de estado de auth — caso exato deste modo de falha no framework | 8 | 3 | 8 | **192** | revalidar auth na ação (não no init); framework pinado com a correção | teste de fluxo autenticado | 48 |
| B6 | Dep/plataforma .NET vulnerável sem auditoria no CI | exploit herdado de runtime/pacote | **CVE-2025-55315**: bypass de security feature por má interpretação de HTTP (CVSS **9.9**, maior da Microsoft em 2025); **CVE-2024-21319**: DoS por JWT nos templates padrão (incl. Blazor Server/WASM) | 8 | 5 | 6 | **240** | `dotnet list package --vulnerable --include-transitive` no tier rotina + runtime pinado no patch da Microsoft | gate do motor (dotnet ✅ nesta máquina) | 48 |
| B7 | Antiforgery frouxo: forms/validação de Blazor Server ou endpoints sem `[ValidateAntiForgeryToken]` | CSRF em mutação fora do circuito | **CVE-2023-36558** (Critical): usuário não autenticado bypassa validação de forms Blazor Server (.NET 6/7/8) | 8 | 4 | 7 | **224** | filtro global antiforgery no `Program.cs`; runtime pinado com a correção | gate sugerido: grep de `MapPost`/`[HttpPost]` sem antiforgery | 32 |
| B8 | `HttpClient` apontando por config sem TLS validado / cert de dev em prod | MITM no tráfego server→API | — | 7 | 3 | 6 | **126** | base URL de prod com HTTPS obrigatório; handler de dev isolado por ambiente | revisão + gate de config sugerido | 28 |
| B9 | Redirect com `NavigationManager`/query sem validação | phishing com domínio legítimo | — | 6 | 5 | 7 | **210** | allowlist de URLs locais; rejeitar absoluto externo | teste de redirect + revisão | 36 |
| B10 | Cookie de auth sem `Secure`/`HttpOnly`/`SameSite` endurecido | roubo de cookie por XSS/subrede | — | 8 | 3 | 7 | **168** | opções de cookie endurecidas no setup de auth | revisão guiada + gate de config sugerido | 32 |
| B11 | Cache singleton sem limites na validação client de static SSR | memory exhaustion (DoS) remoto | **CVE-2026-118748** (nov/2026): validação de static SSR Blazor retém field names do atacante em cache ilimitado (GHSA-5h82-77p6-2wp3) | 6 | 3 | 7 | **126** | runtime pinado com a correção; limites de cache/eviction no código próprio | gate de versão do runtime + revisão | 12 |

**Top Blazor:** B2 (315), B6 (240), B7 (224), B4 (180) — ação imediata nos três
primeiros. `dotnet list package --vulnerable --include-transitive` já é comandável nesta
máquina (dotnet ✅).

## 8. FB — Firebase como backend de frontend

Aqui o "frontend" é também a superfície de ataque: o cliente fala direto com Firestore,
Storage e Auth — a **regra de segurança é o backend**.

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| FB1 | Regra Firestore/Storage aberta (`allow read/write: if true`) em coleção com PII | base inteira lida/escrita por qualquer cliente | **Comparitech 2020**: 4,8% dos apps com Firebase mal configurados; de 155.066 apps analisados, 11.730 com base pública e 9.014 com write aberto; ~24k apps extrapolados (4,22 bi installs); 18,3M nomes, 7M e-mails, 1M senhas. **Appthority 2018**: 2.271 bases abertas, 113 GB, 100M+ registros. **firewreck 2024**: 916 sites com 125M registros de usuário, 19M senhas plaintext | 10 | 5 | 8 | **400** | regras com auth explícita por coleção + testes de rules no emulator; deploy bloqueia regra aberta em coleção com PII | gate sugerido: lint de `firestore.rules` + teste de rules no CI | 40 |
| FB2 | Regra que valida só campos do `request` (client-authored) sem validar caller | escalada de privilégio (self-claim de role) | **Chattr** (firewreck, 2024): acesso total à base — incluindo franquias Applebee's, Chick-fil-A, KFC, Subway, Taco Bell, Wendy's — apenas **registrando um novo usuário** | 9 | 5 | 8 | **360** | validar caller/ownership server-side; roles via custom claims (nunca campo editável) | teste de rules cobrindo negativo | 54 |
| FB3 | API key web tratada como segredo, sem restrição/App Check | key copiada e usada fora do app (custo/quota) | — | 7 | 6 | 4 | **168** | restrição por app/domínio + App Check (Play Integrity/reCAPTCHA) nas APIs | revisão de config; documentar "key web é pública" no doc do domínio | 36 |
| FB4 | Sessão Auth longa em `localStorage` sem revogação (token persistido) | roubo de sessão duradouro após XSS | — | 8 | 5 | 7 | **280** | persistence em memória/`sessionStorage` + revogação de refresh token em logout/suspeita | revisão da `frontend-ui-ux` + gate sugerido de `setPersistence` | 72 |
| FB5 | Listener/query de Firestore sem limite (`limit()`, constraints) na regra | cliente exporta a coleção inteira em loop | **firewreck 2024**: researchers fizeram crawling de 5M+ domínios e extrairam coleções via JS do site — export em massa é automatizável | 8 | 4 | 7 | **224** | regras exigindo `request.query.limit` + constraints de índice; App Check obrigatório | teste de rules com query sem limite | 48 |
| FB6 | Firebase Hosting sem headers de segurança (CSP, HSTS, `X-Frame-Options`) | XSS/clickjacking sem barreira | — | 7 | 6 | 6 | **252** | bloco `headers` no `firebase.json` versionado (espelha T5/T6) | gate sugerido: lint do `firebase.json` | 42 |
| FB7 | Upload no Storage com content-type/path do cliente (SVG/HTML hospedado) | XSS servido do domínio do projeto | — | 8 | 4 | 7 | **224** | regra de content-type allowlist + servir user content de domínio separado | teste de rules de upload | 32 |
| FB8 | Callable Function sem checagem de `context.auth` | ação paga/privilegiada anônima | — | 9 | 4 | 7 | **252** | assert de auth/claims na primeira linha de toda callable | teste de negativo + gate sugerido | 36 |
| FB9 | Enumeração de usuários em sign-in/reset (resposta diferencia existente) | base de e-mails mapeada | — | 5 | 6 | 8 | **240** | mensagens genéricas + config do Identity Platform (`Email Enumeration Protection`) | revisão de fluxo de auth | 45 |

**Top Firebase:** FB1 (400) e FB2 (360) são o maior risco de todo este documento — o
cliente é o backend, e os três estudos citados (2018, 2020, 2024) mostram que a falha
se repete em escala industrial. Ação imediata: testes de rules no emulator como gate.

## 9. D — Hospedagem/edge (Docker, nginx, CDN)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| D1 | Imagem base de frontend/nginx desatualizada (CVE conhecido) | servidor de assets comprometido | — | 6 | 5 | 6 | **180** | base pinada por digest + scan no tier rotina | `docker` scan / `osv-scanner` (✘ nesta máquina → linha "não auditado") | 24 |
| D2 | SPA fallback servindo dotfiles/diretórios internos (`.git`, `.env`) | repositório/segredo baixável | — | 7 | 3 | 7 | **147** | `location ~ /\.` deny all no nginx; build não publica dotfile | gate sugerido: lint do nginx.conf + teste de fetch de `/.env` | 14 |
| D3 | Cache de CDN aplicado a resposta sensível (cookie/dado de usuário) | dado de um usuário servido a outro | CVE-2024-46982 (Next.js): crafted request força cache de rota não-cacheável por upstream CDN | 7 | 4 | 7 | **196** | `Cache-Control: private, no-store` por rota sensível; cache só em assets imutáveis | teste de contrato de headers | 28 |
| D4 | Porta de debug exposta em prod (vite dev, node inspector, profiler) | execução/inspeção remota | — | 8 | 3 | 7 | **168** | compose/procfile de prod sem ferramentas de dev; perfil separado | gate sugerido: lint de compose/profilers | 16 |

## 10. Priorização consolidada (top RPN, todas as planilhas)

| # | ID | Modo de falha | RPN | Caso que fundamenta | Ação |
|---|---|---|---|---|---|
| 1 | FB1 | Regra Firestore/Storage aberta com PII | 400 | Comparitech/firewreck (massa industrial) | gate: teste de rules + lint de regras |
| 2 | W3 | Token de sessão em localStorage | 378 | — | controle de auth (cookie httpOnly) + gate de grep |
| 3 | FB2 | Regra que confia em campo do request | 360 | Chattr 2024 | custom claims + teste de rules |
| 4 | T5 | CSP ausente/`unsafe-inline` | 343 | polyfill.io 2024 | CSP com nonce + smoke de headers |
| 5 | T3 | Dep de produção vulnerável sem auditoria | 336 | React2Shell 2025 | `pnpm audit --prod` no tier rotina |
| 6 | W2 | Autorização só no middleware | 324 | CVE-2025-29927 (KEV) + CVE-2026-154809 | auth perto do dado + teste negativo |
| 7 | W8 | Endpoint/Action sem autorização (IDOR) | 315 | advisory do próprio Next.js | teste negativo obrigatório por handler |
| 8 | B2 | Autorização só na UI (Blazor) | 315 | CVE-2026-70183 | `[Authorize]` + teste negativo no serviço |
| 9 | T4 | Dep comprometida em massa (worm) | 288 | Shai-Hulud 2025 (CISA) | lockfile + revogação de token + rebuild |
| 10 | T8 | PII em log de client | 288 | — | lint de log + strip no build |
| 11 | T7 | Script de terceiros sem isolamento | 280 | polyfill.io 2024 | allowlist + SRI + lazy |
| 12 | FB4 | Sessão Auth persistida sem revogação | 280 | — | persistence + revogação de refresh |
| 13 | T11 | Skimming sem detecção de integridade | 270 | Magecart/BA 2018 (£20M) | CSP + SRI/hash de asset crítico |
| 14 | F1 | Deep link não validado | 256 | — | allowlist de host + reconfirmação |
| 15 | FB8/W4/FB6 | Callable sem auth / open redirect / Hosting sem headers | 252 | CVE-2026-154798 (W4) | asserts + allowlist + `firebase.json` |

Todos os 15 ≥ 200 (empate em #15: FB8 252, W4 252, FB6 252): pela regra de ação, viram
gate/skill ou controle **neste ciclo**. Os demais modos com RPN 100–199 (incl. T10 216,
F11 216, T13 189, W13 192, W11 180) seguem como card especificado; < 100 ficam sob
observação da `retrospectiva`.

## 11. Cobertura de detecção por stack (comandos desta máquina)

| Stack | Comando de detecção | Status aqui |
|---|---|---|
| Web (pnpm) | `pnpm audit --prod` (equivalente validado: `npm audit --omit=dev`) | ✅ |
| Flutter/Dart | `flutter analyze` (gate) + greps de manifest/certificado/log | ✅ |
| .NET | `dotnet list package --vulnerable --include-transitive` | ✅ |
| Firebase | testes de rules no emulator + `firebase` CLI | ✅ |
| Docker/edge | `docker` + scan de base | ✅ (scanner ✘) |
| Transversal | `osv-scanner` | ✘ — gera "não auditado neste ambiente" no laudo |

Regra da casa (da skill `security-review`): comando que não rodou **não gera veredito** —
gera linha de não auditado. Nunca afirmar cobertura que não houve.

## 12. Manutenção da planilha

- **Linha nova** entra quando a `retrospectiva` encontra modo de falha sem cobertura, com
  destino registrado (gate novo, ADR ou card) — igual à planilha viva do README.
- **Caso real calibra O e D**: O sobe com exploração em massa/automatizada (KEV, worm,
  botnet); D sobe quando a detecção dependeu de terceiro (Magecart/BA). S muda só com
  revisão deste doc.
- **Controle que virou gate**: a coluna poka-yoke passa a apontar o gate real
  (`quality/lib/gates/`) e o card correspondente fecha.
- **Lições dos casos que já viram regra aqui**: middleware não é fronteira de autorização
  (política do Next.js, dez/2026 — reforça W2/W8); a regra de segurança do Firebase é o
  backend (FB1/FB2); a detecção de mudança de asset crítico é controle, não bom senso
  (T11).
- O risco desta mudança é medido, não presumido: `node quality/run.mjs --risk` escolhe o
  nível de inspeção.

## 13. Casos reais que fundamentam a planilha

Índice de casos citados nas planilhas, com fonte verificável. Datas de referência:
pesquisado em 19/12/2026.

| Caso | Quando | Stack | IDs | O que aconteceu | Fonte |
|---|---|---|---|---|---|
| React2Shell (CVE-2025-55182) | dez/2025 | W | W11, T3 | RCE pré-auth (CVSS 10) na desserialização do protocolo Flight (RSC); exploração em massa em <48h; 582M de hits observados pelo Cloudflare em 8 dias; afeta Next.js App Router por padrão | [Trend Micro](https://www.trendmicro.com/en/research/25/l/CVE-2025-55182-analysis-poc-itw.html) · [Cloudflare](https://blog.cloudflare.com/react2shell-rsc-vulnerabilities-exploitation-threat-brief/) · [Unit42](https://unit42.paloaltonetworks.com/cve-2025-55182-react-and-cve-2025-66478-next/) |
| CVE-2025-29927 (middleware bypass) | mar/2025 → KEV dez/2026 | W | W2 | Bypass de autorização por header `x-middleware-subrequest` (CVSS 9.1); PoC público; adicionado ao KEV da CISA em 16/12/2026 com evidência de exploração ativa | [Next.js](http://nextjs.org/blog/cve-2025-29927) · [Sourcegraph/CISA](https://sourcegraph.com/blog/nextjs-cve-2025-29927-find-middleware-bypass) |
| Security release Next.js dez/2026 | dez/2026 | W | W2, W12, W13, W14 | 8 fixes (5 High): credencial de plataforma vazada por cadeia de redirect de Server Action (CVE-2026-154798), `distDir` expondo chaves, XSS 0-click via prefetch de `Link`, bypass de middleware por query duplicada (CVE-2026-154809); política nova: "Proxy não é fronteira de autorização" | [Next.js](https://nextjs.org/blog/december-2026-security-release) · [GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) |
| SSRF em Server Actions (CVE-2024-34351) e middleware (CVE-2025-57822) | 2024–2026 | W | W10, D3 | SSRF via header `Host` (7.5) e via reflexão de `Location` no `NextResponse.next()`; pesquisa Re:CACHE (2026) encadeou com cache poisoning em alvo real (SXSS 0-click); cache poisoning de rota SSR em CVE-2024-46982 (7.5) | [GHSA-fr5h-rqp8-mj6g](https://github.com/vercel/next.js/security/advisories/GHSA-fr5h-rqp8-mj6g) · [Vercel/CVE-2025-57822](https://vercel.com/changelog/cve-2025-57822) · [Re:CACHE](https://zhero-web-sec.github.io/research-and-things/re-cache-excessive-reflection-type-confusion-and-0-click-sxss-on-nextjs) |
| chalk/debug comprometidos | set/2025 | T | T13 | Phishing (`npmjs.help`) roubou conta do mantenedor; 18 pacotes (2 bi downloads/semana) com payload que intercepta `fetch`/`XMLHttpRequest`/`window.ethereum` no browser; Vercel purgou cache de 76 projetos | [Aikido](https://www.aikido.dev/blog/npm-debug-and-chalk-packages-compromised) · [Wiz](https://www.wiz.io/blog/widespread-npm-supply-chain-attack-breaking-down-impact-scope-across-debug-chalk) |
| Shai-Hulud (worm npm) | set/2025 (+2.0 em nov/2025) | T | T4 | Worm auto-replicante: rouba tokens npm/GitHub/cloud, publica segredos em repo público e republica versões maliciosas em cadeia; 500+ pacotes; alerta CISA; upstream: s1ngularity/Nx (ago/2025) | [CISA](https://cisa.gov/news-events/alerts/2025/09/23/widespread-supply-chain-compromise-impacting-npm-ecosystem) · [Wiz](https://www.wiz.io/blog/shai-hulud-npm-supply-chain-attack) |
| polyfill.io | fev–jun/2024 | T | T7, T12, T5 | CDN de lib vendida à Funnull; script envenenado redireciona usuários (490k+ sites; 384.773 hosts no Censys); rodava first-party na origem de cada site; sancionada pela OFAC em 2025; BootCDN/BootCSS/Staticfile rastreados ao mesmo operador | [Sansec](https://sansec.io/research/polyfill-supply-chain-attack) · [Censys](https://censys.com/blog/july-2-polyfill-io-supply-chain-attack-digging-into-the-web-of-compromised-domains/) · [Cloudflare](https://blog.cloudflare.com/automatically-replacing-polyfill-io-links-with-cloudflares-mirror-for-a-safer-internet/) |
| Magecart / British Airways | 2018 (multa 2020) | T | T11 | 22 linhas de JS editadas no site copiavam dados de cartão para domínio do atacante; 429.612 clientes; multa de £20M (ICO, de £183M inicial); a ICO registrou que nenhum controle da BA detectaria a alteração — descoberta por terceiro | [ICO Penalty Notice](https://ico.org.uk/media2/migrated/2618421/ba-penalty-20201016.pdf) · [RiskIQ](https://www.globenewswire.com/news-release/2018/09/11/1568948/0/en/RiskIQ-Implicates-Magecart-in-Breach-of-British-Airways.html) · [The Register](https://www.theregister.com/security/2020/10/16/british-airways-fined-20m-for-magecart-hack-that-exposed-400k-folks-credit-card-details-to-crooks/) |
| Salesloft Drift | ago/2025 | T | T10 | Token OAuth da widget de chat roubado (entrada: GitHub em mar/2025 → AWS); 700+ organizações afetadas via Salesforce e Google Workspace (Cloudflare, Zscaler, Palo Alto, Workday, Toast, Avalara…) | [Google GTIG](https://cloud.google.com/blog/topics/threat-intelligence/data-theft-salesforce-instances-via-salesloft-drift) · [BleepingComputer](https://www.bleepingcomputer.com/news/security/salesloft-breached-to-steal-oauth-tokens-for-salesforce-data-theft-attacks) |
| Firebase mal configurado (3 estudos) | 2018–2024 | FB | FB1, FB2, FB5 | Appthority 2018: 2.271 bases abertas, 113 GB, 100M registros. Comparitech 2020: 11.730 bases públicas e 9.014 com write, de 155.066 apps. firewreck 2024: 916 sites, 125M registros, 19M senhas plaintext; Chattr (fast-food) com acesso total ao registrar usuário | [SecurityWeek 2020](https://www.securityweek.com/thousands-android-apps-leak-data-due-firebase-misconfigurations) · [BleepingComputer 2024](https://www.bleepingcomputer.com/news/security/misconfigured-firebase-instances-leaked-19-million-plaintext-passwords) · [firewreck](https://env.fail/posts/firewreck-1/) |
| jQuery prototype pollution (CVE-2019-11358) | 2019 | W | W6 | `$.extend` polui `Object.prototype` → XSS; afetou Drupal, Joomla, TYPO3, Synology; pesquisa NDSS 2022 mediu 1M+ sites e achou pollution por query com gadget de XSS em sites reais | [CERT-EU](https://cert.europa.eu/publications/security-advisories/2019-016) · [NDSS 2022](https://www.ndss-symposium.org/wp-content/uploads/2022-308-paper.pdf) |
| Bypass de forms Blazor (CVE-2023-36558) | nov/2023 | B | B7 | Usuário não autenticado bypassa validação de forms de Blazor Server (Critical; .NET 6/7/8) | [dotnet/runtime](https://github.com/dotnet/runtime/security/advisories/GHSA-3fx3-85r4-8j3w) |
| Stale auth no AuthorizeRouteView (CVE-2026-70183) | out/2026 | B | B2, B5 | Resultado de autorização async stale aplicado após navegação/mudança de estado — bypassa o `[Authorize]` corrente | [GHSA-494h-xx7x-5frh](https://github.com/dotnet/aspnetcore/security/advisories/GHSA-494h-xx7x-5frh) |
| CVE-2025-55315 (.NET, 9.9) e CVE-2026-118748 (Blazor DoS) | 2025–2026 | B | B6, B11 | 9.9: bypass de security feature por má interpretação de HTTP (maior nota da Microsoft em 2025); DoS por cache ilimitado na validação de static SSR Blazor | [InfoQ](https://www.infoq.com/news/2025/11/dotnet-request-smuggling) · [GHSA-5h82-77p6-2wp3](https://github.com/dotnet/aspnetcore/security/advisories/GHSA-5h82-77p6-2wp3) |
| XSS em componente Blazor (CVE-2025-6725) | 2025 | B | B1 | PDF Viewer do Telerik UI for Blazor (3.6–9.0) com XSS (CWE-79) | [Telerik](https://www.telerik.com/blazor-ui/documentation/knowledge-base/pdfviewer-xss-vulnerability-cve-2025-6725) |
| OAuth scheme hijacking | 2023–2026 | F | F11 | MITRE ATT&CK T1635.001; exploits com Google/Facebook/Cognito/Okta (Ostorlab 2023); `autoVerify=false` sequestra SSO no Android <12 (Holtmann 2024); injeção de scheme no iOS <17.4 (Parecki 2024); takeover real em app municipal (2026) | [MITRE](https://attack.mitre.org/techniques/T1635/001/) · [Ostorlab](https://blog.ostorlab.co/one-scheme-to-rule-them-all.html) · [Holtmann](https://security.lauritz-holtmann.de/post/sso-android-autoverify) |
| WebView `addJavascriptInterface` (CVE-2012-6636) | 2012 (histórico) | F | F2 | RCE por reflexão via ponte JS no Android <4.2 — marco da superfície de ataque de WebView | [ATT&CK/mitigações](https://attack.mitre.org/techniques/T1635/) |

### Como os casos calibraram as notas

- **O (ocorrência) sobe com exploração em massa**: React2Shell (582M de hits em 8 dias) e
  CVE-2025-29927 (KEV) justificam O alto em T3/W2 mesmo com patch disponível — a base
  instalada demora a atualizar.
- **D (detecção) sobe quando só terceiro detecta**: no caso BA/Magecart, a ICO registrou
  que nenhum controle interno detectaria a alteração do código — D=9 em T11 é o caso, não
  opinião.
- **Falha repetida em padrão vira ocorrência medida**: três estudos independentes
  (2018, 2020, 2024) encontraram regras abertas de Firebase em escala industrial — FB1 é
  o maior RPN deste documento por isso.

## 18. Gates determinísticos (ponte para o arquivo de poka-yoke)

O mapeamento completo desta planilha para os gates determinísticos que detectam cada
padrão no código — com o livro de regras anti-falso-positivo (R1–R10) — vive no arquivo
central [docs/pokayoke-gates.md](./pokayoke-gates.md). Os gates **G10–G20** (fase 1,
grep no tier rápido) e os das fases 2–5 cobrem as linhas aqui marcadas como
"gate sugerido"; **ADR-0008** registra a decisão no ciclo PROPOSTA. Quando um gate sai
do papel, a coluna poka-yoke da linha passa a apontar o gate real em
`quality/lib/gates/` e a linha ganha a coluna "FP conhecido" (regra R10 do livro).
