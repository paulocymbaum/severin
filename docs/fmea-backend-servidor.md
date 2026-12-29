# FMEA de Segurança de Backend, Servidor e Banco de Dados — por stack

> Planilha FMEA (AIAG-VDA) para os modos de falha de **segurança de backend, servidor e
> banco de dados** das stacks que este sistema cobre. Complementa o
> [`docs/fmea-frontend.md`](./fmea-frontend.md) (cliente) — mesmo método: graduar
> **Severidade × Ocorrência × Detecção (RPN = S×O×D)** e derrubar os três com
> **controles que são código, não disciplina**. Cada modo é fundamentado por caso real
> (CVE/incidente público) na coluna própria e no índice
> [§17](#17-casos-reais-que-fundamentam-a-planilha). Controle sem gate ainda = card de
> backlog, não lição aprendida na dor.

## 1. Escopo

**Planilhas por stack de backend/servidor/banco** (as stacks que o sistema cobre):

| Planilha | Stack | Detecção nesta máquina |
|---|---|---|
| [§4 T](#4-t--transversal-qualquer-backend) | Transversal — qualquer backend | gates do harness |
| [§5 N](#5-n--nodejavascript-backend-pnpm) | Node/JavaScript backend (pnpm: Express, Fastify, Nest) | `pnpm audit` ✅ |
| [§6 D](#6-d--dart-server-shelf-dart_frog) | Dart server (shelf, dart_frog) | `dart pub outdated` ✅ |
| [§7 B](#7-b---net-backend-aspnet-core) | .NET backend (ASP.NET Core) | `dotnet list package --vulnerable` ✅ |
| [§8 P](#8-p--python-backend-uv-pip) | Python backend (uv/pip: FastAPI, Flask, Django) | `pip-audit` ✘ → "não auditado" |
| [§9 G](#9-g--go-backend) | Go backend | `govulncheck` ✘ → "não auditado" |
| [§10 R](#10-r--rust-backend) | Rust backend | `cargo audit` ✘ → "não auditado" |
| [§11 S](#11-s--shell-scripts-e-ci) | Shell/scripts/hooks/CI | `shellcheck` ✘ → "não auditado" |
| [§12 DB](#12-db--banco-de-dados-sql-nosql-cache) | Banco de dados (SQL, NoSQL, cache) | revisão de config/versão |
| [§13 SV](#13-sv--servidorhost-docker-nginx-cloud) | Servidor/host (Docker, nginx, cloud) | `docker` ✅ (scanner ✘) |

**Fora do escopo:** a superfície de cliente dessas mesmas stacks está no
`fmea-frontend.md`; Firebase como backend de frontend (regras/Auth) também lá.
Ferramenta ✘ gera linha "não auditado neste ambiente" no laudo — nunca cobertura
presumida (regra da `security-review`).

## 2. Método e escalas

Mesmas escalas 1–10 do AIAG-VDA (ver `fmea-frontend.md` §2): **RPN = S×O×D**, **RPN′**
alvo pós-controle (S não muda; O e D caem). Calibração por caso real: O sobe com
exploração em massa/automatizada (KEV, botnets); D sobe quando só terceiro detectou
(Capital One: intrusão de março a julho de 2019 detectada por pesquisador externo —
e o OCC listou o descumprimento de alertas como achado).

**Regra de ação:** RPN ≥ 200 → gate/skill neste ciclo; 100–199 → card no backlog;
< 100 → monitorar na `retrospectiva`.

## 3. Como usar no ciclo

1. **Spec/gate** (`eval-gate-author`): escolher na planilha da stack os modos de falha
   que a feature de backend pode nascer com.
2. **Implementação** (`implementar-tarefa`): tier rápido roda os poka-yokes existentes
   (G1 `secretsGate`, G8 `actions-pins`, gates do motor).
3. **Revisão** (`security-review` camadas 3–5): atualiza O/D com evidência; comando que
   não rodou não gera veredito.
4. **Retrospectiva**: linha nova para modo sem cobertura; controle que virou gate fecha o
   card e a coluna poka-yoke passa a apontar o gate real.

---

## 4. T — Transversal (qualquer backend)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| T1 | Segredo em env/config commitado ou impresso em log | acesso ao cloud/banco com a credencial vazada | **Toyota 2022**: chave de acesso hardcoded em código publicado no GitHub por ~5 anos (dez/2017–set/2022) — 296.019 registros de clientes acessáveis; **CircleCI 2023**: env vars/tokens/keys de clientes exfiltrados (chaves de criptografia extraídas de processo em memória) | 9 | 5 | 3 | **135** | segredo só em secret manager/env injetado; log mascarado; rotação em incidente | G1 `secretsGate` + grep de padrões no tier rápido | 18 |
| T2 | Dep **transitiva** com CVE crítico sem auditoria de árvore | RCE herdado de lib que o app nunca importou direto | **Log4Shell, CVE-2021-44228** (CVSS 10, KEV): RCE via dep transitiva log4j; exploração em massa em horas | 10 | 5 | 7 | **350** | auditoria com `--include-transitive` bloqueando high/critical; SBOM da imagem | `dotnet list package --vulnerable --include-transitive`; `pnpm audit --prod`; osv/govulncheck/pip-audit/cargo-audit quando ✘ → "não auditado" | 40 |
| T3 | Autorização só no gateway/UI; handler sem checagem (IDOR, mass assignment) | leitura/escrita de recurso de outro tenant | **GitHub 2012 (Homakov)**: mass assignment no form de public key adicionou chave SSH à org `rails` — commit rights no repo; corrigido em <1h; classe de CVE-2012-2660/2694 | 9 | 5 | 7 | **315** | auth+ownership em cada handler/serviço + teste de negativo | `mapear-testes` `--strict` | 36 |
| T4 | SSRF em fetch server-side sem allowlist de destino | cloud metadata com credencial alcançada | **Capital One 2019**: SSRF via WAF mal configurada → metadata AWS → credenciais do role → exfiltração de ~30 GB (106M pessoas; multa de US$ 80M do OCC) | 10 | 3 | 8 | **240** | allowlist de egress; bloquear `169.254.169.254`/link-local; IMDSv2 com hop limit | gate sugerido: teste de SSRF no smoke | 60 |
| T5 | Injeção de comando ao shelling out com input do usuário | execução no host do servidor | **GitLab CVE-2021-22205** (CVSS 10, KEV): RCE não autenticado via ExifTool (DjVu); explorado desde jun/2021 e virou botnet de DDoS >1 Tbps; 50% de 60k instâncias expostas sem patch 6 meses depois | 9 | 4 | 6 | **216** | nunca shell com input; argv array + allowlist de binário | gate sugerido: grep de `exec`/`shell=True`/`Process.run` shell | 18 |
| T6 | PII/dado pessoal em log de servidor | PII em log aggregado/SIEM de terceiros | **Facebook 2019**: 200–600M de senhas em texto plano em logs internos desde 2012; ~2.000 engenheiros fizeram ~9M de consultas ao dado | 8 | 5 | 5 | **200** | função de log que mascara; política PII do perfil (`packs`) | gate de lint do tier rápido | 32 |
| T7 | Sem limite de taxa/recursos (rate limit, timeout, budget) | DoS por abuso; brute force de auth | **HTTP/2 Rapid Reset, CVE-2023-39325/CVE-2023-44487** (KEV): flood de streams derruba servidores em massa | 7 | 5 | 7 | **245** | rate limiter + timeout + limite de payload por rota | gate sugerido: teste de carga no smoke | 42 |
| T8 | Stacktrace/erro interno exposto ao cliente | estrutura de código, paths e versões expostos | mesma inferência do MOVEit: atacante "inferiu estrutura e conteúdo da base" via mensagens/consultas — erro verboso alimenta SQLi error-based | 6 | 6 | 6 | **216** | handler de erro central; detalhe só em log | gate sugerido: smoke de rota de erro | 24 |
| T9 | Deserialização de payload externo sem schema (objeto arbitrário) | RCE/escalada a partir de desserialização | **MOVEit CVE-2023-34362**: cadeia SQLi → token de sysadmin → desserialização → web shell LEMURLOOT → exfiltração em minutos | 9 | 3 | 8 | **216** | validar entrada por schema; desserializar só tipo fixo e confiável | schema obrigatório na borda (revisão) | 36 |

**Top transversal:** T2 (350), T3 (315), T7 (245), T4 (240), T8 (216), T9 (216), T5 (216) — ação imediata.

## 5. N — Node/JavaScript backend (pnpm)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| N1 | SQL/NoSQL injection em query montada com input | leitura/escrita/destruição da base | **mongo-express CVE-2019-10758** (9.9, KEV): RCE via endpoint `toBSON` (misuso de `vm`/`exec`) no admin web de MongoDB | 9 | 4 | 6 | **216** | driver parametrizado; nunca montar SQL por string; `$where`/`$function` do Mongo proibido | gate sugerido: grep de concatenação de query | 36 |
| N2 | Request smuggling entre proxy e Node (terminação de header HTTP/1) | bypass de controle de acesso do proxy; requisições trocadas | **CVE-2025-23167**: llhttp aceita `\r\n\rX` como fim de header → smuggling (Node.js 20 pré-llhttp 9) | 8 | 3 | 8 | **192** | Node pinado com llhttp ≥9; proxy e app com mesma normalização | gate de versão do runtime | 16 |
| N3 | Tampering de multipart/form-data por entropia fraca no fetch interno | requisição interna manipulada pelo atacante | **CVE-2025-22150**: undici usa `Math.random()` para boundary de multipart → tampering de request | 7 | 3 | 8 | **168** | undici/Node pinados; não enviar multipart a destino controlado por usuário | `pnpm audit --prod` | 14 |
| N4 | Verificação de JWT frouxa (alg negociável, sem audience/exp) | token forjado autentica como qualquer usuário | **CVE-2015-9235** (histórico): `alg: none` aceito em lib de JWT; **jsonwebtoken ≤8.5.1**: CVE-2022-23540 (algoritmo default inseguro → bypass de assinatura) e CVE-2022-23541 (confusão RSA→HMAC → token forjável), corrigidos no 9.0.0 | 9 | 3 | 7 | **189** | lib pinada; algoritmo/audience/issuer fixos; teste negativo de token | teste negativo (`mapear-testes`) | 18 |
| N5 | Prototype pollution server-side em merge de payload | bypass de ACL; gadget de RCE em gadget de código | pesquisa NDSS 2022 mediu 1M+ sites; o mesmo padrão de merge server-side é o modo de falha | 8 | 3 | 7 | **168** | schema (zod) em toda entrada; merge sem `__proto__`; objetos com prototype nulo | schema obrigatório (revisão) | 28 |
| N6 | Dep npm comprometida no runtime do backend | execução no servidor de produção | **chalk/debug set/2025** + **Shai-Hulud** (500+ pacotes, KEV? não — alerta CISA): payload/worm publicados em cadeia | 9 | 3 | 7 | **189** | lockfile pinado; rebuild + cache purge em advisory; revogar tokens em incidente | revisão do lockfile | 36 |
| N7 | CORS largo com credenciais / headers de segurança ausentes | origem externa lê resposta autenticada | **USENIX 2018**: 27,5% dos subdomínios com CORS no Alexa top 50k mal configurados (fedex.com, washingtonpost.com entre os afetados); **PortSwigger 2016**: chave de API de exchange de bitcoin roubada via Origin refletido + credenciais | 7 | 4 | 6 | **168** | allowlist de origem por ambiente | gate sugerido: teste de contrato de headers | 28 |
| N8 | Path traversal em servir static/upload (zip-slip) | arquivo arbitrário lido/escrito no servidor | **Zip Slip** (Snyk, 2018): padrão de extração sem normalizar `../` em dezenas de libs | 8 | 3 | 7 | **168** | normalizar e travar path dentro da raiz; rejeitar `..` | gate sugerido: grep de `fs.` + join de input | 32 |
| N9 | Runtime de dev exposto em prod (inspector, `NODE_ENV=development`) | execução/inspeção remota | — | 8 | 3 | 7 | **168** | compose/procfile de prod sem tooling de dev | gate sugerido: lint de compose/env | 16 |

## 6. D — Dart server (shelf, dart_frog)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| D1 | SQLi por interpolação de string em query | base lída/alterada pelo atacante | — | 9 | 4 | 6 | **216** | driver parametrizado (`postgresql2`/drift com vars); proibir interpolação em query | gate sugerido: grep de interpolação em SQL | 36 |
| D2 | Command injection em `Process.run` com input | execução no host | — | 9 | 3 | 6 | **162** | argv em lista, sem `shell: true` com input | gate sugerido: grep de `Process.run` | 9 |
| D3 | Path traversal em handler de arquivo/upload | leitura/escrita arbitrária | — | 8 | 3 | 7 | **168** | normalizar e travar dentro da raiz | gate sugerido | 32 |
| D4 | Token/PII em `print`/log do servidor | credencial em log agregado | classe: **Facebook 2019** — senhas em plaintext em log interno por 7 anos (mesma falha de logging) | 8 | 5 | 5 | **200** | log mascarado + `kDebugMode` | gate do tier rápido | 32 |
| D5 | JWT/CORS frouxos no middleware Dart | token forjado/leitura cross-origin | classe certificada fora de Dart: CVE-2022-23540/23541 (JWT) e USENIX 2018 (CORS) — sem caso público específico de Dart | 8 | 4 | 6 | **192** | verificação estrita + allowlist | revisão + teste negativo | 32 |
| D6 | Dep do pub vulnerável sem auditoria | exploit herdado | — | 7 | 5 | 7 | **245** | `dart pub outdated` no tier rotina; upgrade pinado | rotina do motor + revisão do lock | 42 |
| D7 | Observability/dev tools expostos em prod (VM service, observatory) | execução/inspeção remota | — | 8 | 3 | 7 | **168** | profile de prod sem VM service exposto | gate sugerido: lint de compose | 16 |

## 7. B — .NET backend (ASP.NET Core)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| B1 | SQL injection por concatenação/`FromRawSql` montado com input | base lída/alterada; web shell via cadeia | **MOVEit CVE-2023-34362** (CVSS 9.8, KEV, Cl0p): SQLi → web shell LEMURLOOT → exfiltração da base em minutos; ~2.500 instâncias expostas | 10 | 4 | 6 | **240** | queries parametrizadas; raw SQL só com query fixa e parâmetros; revisão obrigatória de `ExecuteSqlRaw` | gate sugerido: grep de concatenação em SQL | 40 |
| B2 | Deserialização insegura (`BinaryFormatter`, `TypeNameHandling`) | RCE com payload arbitrário | MOVEit: a etapa final da cadeia foi desserialização sem validação; Microsoft proíbe `BinaryFormatter` | 10 | 3 | 7 | **210** | `BinaryFormatter`/`TypeNameHandling.Auto` proibidos; desserializar tipo fixo com schema | gate sugerido: grep de `BinaryFormatter` | 20 |
| B3 | `machineKey`/chave de estado vazada ou compartilhada entre apps | cookie/ViewState forjado → RCE | abuso de `machineKey` vazada em repos públicos documentado (watchTowr 2024; guidance da Microsoft 2025) | 9 | 2 | 8 | **144** | chave única por app, rotação, nunca em repo (G1) | G1 `secretsGate` | 18 |
| B4 | Bypass de security feature por interpretação divergente de HTTP | acesso sem autenticação via smuggling | **CVE-2025-55315** (CVSS **9.9**, maior da Microsoft em 2025): má interpretação de requisições no ASP.NET Core | 9 | 3 | 7 | **189** | runtime pinado no patch; proxy e app com normalização de HTTP alinhada | gate de versão do runtime | 18 |
| B5 | Validação/antiforgery frouxa em forms e endpoints | requisição não autenticada executa ação | **CVE-2023-36558** (Critical): bypass de validação de forms de Blazor Server sem autenticação (.NET 6/7/8) | 8 | 3 | 6 | **144** | filtro global antiforgery; runtime pinado | gate sugerido: grep de `MapPost` sem antiforgery | 8 |
| B6 | Dep/runtime vulnerável sem auditoria de pacote | exploit herdado de NuGet/runtime | **CVE-2024-21319**: DoS por JWT nos templates padrão (incl. Blazor Server/WASM) | 8 | 5 | 6 | **240** | `dotnet list package --vulnerable --include-transitive` no tier rotina; runtime pinado | gate do motor (dotnet ✅) | 48 |
| B7 | Connection string/segredo commitado em `appsettings.json` | acesso direto ao banco com a credencial | **Toyota 2022**: chave de acesso no código-fonte no GitHub público por ~5 anos — 296.019 registros de clientes | 9 | 4 | 4 | **144** | user-secrets/Key Vault por ambiente; `appsettings` sem segredo | G1 `secretsGate` | 9 |
| B8 | Autorização só no atributo da página/controller, não no serviço | chamada direta ao serviço executa sem permissão | **CVE-2026-70183**: resultado de autorização async stale aplica decisão antiga após navegação — a checagem no serviço é o que sobrevive a bugs do framework | 9 | 5 | 7 | **315** | checagem de ownership no serviço; `[Authorize]` como redundância, não como única barreira | teste de negativo (`mapear-testes`) | 36 |
| B9 | Mass assignment via model binding direto em entidade | campo de privilégio escrito pelo cliente | **GitHub 2012 (Homakov)**: model binding sem whitelist escreveu campo de autorização (SSH key em outra conta); o padrão vale igual para ASP.NET MVC (InfoQ, 2012) | 8 | 4 | 7 | **224** | DTO explícito de entrada; bind direto em entidade proibido | revisão de contrato | 32 |
| B10 | Kestrel/IIS sem headers/TLS endurecido em prod | downgrade/MITM/fingerprint fácil | — | 6 | 4 | 6 | **144** | HSTS + redirects + headers na config versionada | gate de config sugerido | 24 |

## 8. P — Python backend (uv/pip)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| P1 | Template injection / escape do sandbox de template | RCE no servidor renderizando input | **CVE-2024-56201 + CVE-2024-56326 + CVE-2025-27516** (Jinja): sandbox escape → código Python arbitrário quando atacante controla filename+conteúdo | 9 | 3 | 7 | **189** | jinja2 ≥3.1.5; nunca renderizar template cujo texto/filename vem de input; `SandboxedEnvironment` como redundância | gate de versão + revisão de template | 18 |
| P2 | Deserialização perigosa (`pickle`, `yaml.load`) | RCE com payload arbitrário | **CVE-2020-14343** (PyYAML): constructor de objeto → RCE; classe de falha recorrente em `yaml.load` sem `SafeLoader` | 9 | 3 | 7 | **189** | `safe_load`/JSON; `pickle` proibido em payload externo | gate sugerido: grep de `pickle.load`/`yaml.load(` | 18 |
| P3 | SQLi em raw SQL/ORM bypass | base lída/alterada | **CVE-2024-53908** (Django): SQL injection em `HasKey` no Oracle — falha dentro do ORM popular | 9 | 4 | 6 | **216** | ORM parametrizado; `raw()`/`text()` só com query fixa + params; revisão | gate sugerido: grep de `raw(`/`text(` | 36 |
| P4 | Dep PyPI comprometida (CI/registry do pacote) | cryptominer/RCE no servidor | **Ultralytics dez/2024**: template injection no GitHub Actions + cache poisoning + API token não rotado; 4 versões com XMRig; ~1M downloads/semana | 9 | 3 | 7 | **189** | `uv` lock + hash pinning; `pip-audit` no rotina; revisão de dep nova (T4 do frontend) | `pip-audit` ✘ → "não auditado"; revisão de lock | 36 |
| P5 | Debug/dev server em prod (Flask debug, `--reload`) | execução via console do debug | **Werkzeug CVE-2024-34069** (7.5): RCE via debugger; **CVE-2019-14806**: PIN previsível em Docker (machine-id compartilhado); **CVE-2026-40035/115727**: debug ligado por config/hardcode → RCE (9.1/8.1) | 8 | 3 | 6 | **144** | gunicorn/uvicorn em prod; `debug=False` por ambiente | gate sugerido: lint de compose/env | 16 |
| P6 | Command injection em `subprocess` com `shell=True` | execução no host | — | 9 | 3 | 6 | **162** | argv em lista; `shell=True` proibido com input | gate sugerido: grep de `shell=True` | 9 |
| P7 | CORS/CSRF frouxos (FastAPI/Flask/Django) | leitura/mutação cross-origin | **USENIX 2018**: 27,5% de CORS configurado mal configurado; **Swisscom 2025** (bug bounty): CORS refletido + credenciais → CSRF em asset core | 7 | 4 | 6 | **168** | allowlist por ambiente; CSRF token em mutação de cookie | gate sugerido: teste de contrato | 28 |
| P8 | PII em log de servidor | PII em SIEM/agregador | **Facebook 2019**: senhas em texto plano em logs internos (200–600M usuários) | 8 | 5 | 5 | **200** | log mascarado; política PII do perfil | gate de lint | 32 |
| P9 | Dependency confusion (nome interno disponível no registry público) | pacote malicioso instalado no lugar do interno | campanha de dependency confusion (2021) atingiu dezenas de empresas — mesmo padrão de nomes internos no PyPI | 8 | 3 | 7 | **168** | index privado configurado; `--extra-index-url` com allowlist; hash pinning | revisão de config de index | 32 |

## 9. G — Go backend

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| G1 | Dep do stdlib/ecossistema com CVE sem `govulncheck` | DoS/RCE herdado da stdlib | **CVE-2023-39325** (Rapid Reset, KEV): flood HTTP/2 afetava `net/http` do Go | 7 | 5 | 7 | **245** | Go/toolchain pinados; `govulncheck ./...` no rotina | `govulncheck` ✘ → "não auditado" | 42 |
| G2 | Path traversal em extração de arquivo (zip-slip) | escrita arbitrária no host | Zip Slip (Snyk, 2018): padrão de extração sem sanitizar `../` | 8 | 3 | 7 | **168** | sanitizar caminho via `filepath` + `fs.ValidPath`; rejeitar `..` | gate sugerido | 32 |
| G3 | SQLi via `fmt.Sprintf` em query | base lída/alterada | — | 9 | 3 | 6 | **162** | driver parametrizado (`sqlx`/`pgx` vars) | gate sugerido: grep de Sprintf em SQL | 9 |
| G4 | SSRF em `http.Get` de URL do usuário | metadata/interno alcançado | Capital One (2019) fixou o padrão de defesa: egress allowlist + bloquear link-local | 8 | 3 | 7 | **168** | allowlist de host; bloquear link-local; sem redirect para destino externo | gate sugerido | 32 |
| G5 | Command injection em `exec.Command` com input | execução no host | — | 9 | 2 | 6 | **108** | argv separado; nunca string concatenada em shell | gate sugerido | 9 |
| G6 | JWT/CORS frouxos | token forjado/leitura cross-origin | classe certificada: CVE-2022-23540/23541 (JWT) e USENIX 2018 (CORS) — sem caso público específico de Go | 8 | 4 | 6 | **192** | verificação estrita + allowlist | revisão + teste negativo | 32 |
| G7 | PII em log | PII em agregador | **Facebook 2019** — senhas plaintext em log interno (classe) | 8 | 5 | 5 | **200** | log mascarado | gate de lint | 32 |

## 10. R — Rust backend

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| R1 | Crate maliciosa/typosquat com payload em runtime | exfiltração de segredos do servidor/dev | **faster_log/async_println** (2025): typosquat de `fast_log` exfiltrava chaves Ethereum/Solana do código em runtime; **rands** typosquat de `rand` (RUSTSEC-2025-0155) | 9 | 3 | 8 | **216** | `cargo audit`/RustSec no rotina; dep nova só com revisão; typosquat de nome é bloqueado por revisão de lock | `cargo audit` ✘ → "não auditado" | 36 |
| R2 | Crate que empacota código C vulnerável (binding de C) | backdoor/herda CVE do C embarcado | **liblzma-sys 0.3.2** embarcou os arquivos do backdoor do xz em versão publicada no crates.io | 8 | 2 | 8 | **128** | revisar bindings de C no diff de dep; pin por digest/commit; `cargo vet` sugerido | revisão de lock | 24 |
| R3 | SQLi via `format!()` em query | base lída/alterada | — | 9 | 3 | 6 | **162** | `sqlx` com bind/`query!` macro | gate sugerido: grep de `format!` em SQL | 9 |
| R4 | Path traversal em servir arquivo/upload | leitura/escrita arbitrária | — | 8 | 3 | 7 | **168** | normalizar + travar na raiz | gate sugerido | 32 |
| R5 | SSRF em client HTTP com URL de input | metadata/interno alcançado | — | 8 | 3 | 7 | **168** | allowlist de host; bloquear link-local | gate sugerido | 32 |
| R6 | PII/segredo em log | PII/segredo em agregador | **Facebook 2019** — senhas plaintext em log interno (classe) | 8 | 5 | 5 | **200** | log mascarado (crate `secrecy` para tipos sensíveis) | gate de lint | 32 |

## 11. S — Shell/scripts e CI

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| S1 | Injeção de comando por variável não citada/`eval` | execução no host/runner | **Shellshock, CVE-2014-6271** (KEV): RCE via env de CGI em massa — a classe "dado externo vira comando" segue viva em scripts | 9 | 4 | 6 | **216** | citar todas as vars; `eval` proibido com input; `shellcheck` no rotina | `shellcheck` ✘ nesta máquina → "não auditado"; gate sugerido | 32 |
| S2 | Workflow de CI com input não confiável (pwn request/template injection) | execução no runner com segredo do repo | **Ultralytics 2024**: branch name injetado em `run:` do Actions → cache poisoning → pacote malicioso no PyPI | 9 | 3 | 7 | **189** | nunca interpolar `${{ }}` de input em `run:`; action pinada por SHA | **G8 `actions-pins`** (existe) | 18 |
| S3 | Token de registry/API não rotado após exposição | republicação maliciosa com token antigo | **Ultralytics fase 2**: versões 8.3.45/8.3.46 publicadas com **API token anteriormente comprometido e não rotado** | 9 | 3 | 7 | **189** | rotação obrigatória no runbook de incidente; tokens com expiração; trusted publisher | runbook + G1 no diff | 18 |
| S4 | `curl \| bash` de script remoto sem verificação | execução arbitrária no host | **Codecov 2021**: script remoto (Bash Uploader) alterado pelo atacante por 2 meses; exfiltrava env vars de CI de clientes — detectado por um cliente que conferia o SHA256 | 8 | 3 | 7 | **168** | checksum/digest pinado do script; baixar, verificar, executar | gate sugerido: grep de `curl` pipado em `sh`/`bash` | 32 |
| S5 | Segredo em comando/log (`set -x`, echo de token) | segredo em log de CI/terminal | **Codecov 2021**: `$(env)` inteiro do CI enviado a servidor externo; **CircleCI 2023**: env vars/tokens/keys de clientes exfiltrados | 8 | 4 | 6 | **192** | secret masking; `set -x` desligado em script com segredo | gate de lint sugerido | 32 |
| S6 | `rm`/`mv` com variável vazia ou não citada | destruição de diretório arbitrário | **GitLab 2017**: `rm -rf` no **primário** em vez da réplica — 300 GB→4,5 GB; dos 5 mecanismos de backup, nenhum funcionava | 8 | 3 | 7 | **168** | `set -euo pipefail`; guard de variável não vazia | gate sugerido: shellcheck | 16 |
| S7 | Binário global instalado sem pin (latest) | troca de binário muda comportamento do pipeline | **Codecov 2021**: uploader trocado por 2 meses sem pin — a detecção veio de um cliente que conferia o SHA256 | 7 | 3 | 7 | **147** | versão/digest pinado por ferramenta | revisão de script | 28 |

## 12. DB — Banco de dados (SQL, NoSQL, cache)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| DB1 | SQL injection em aplicação com acesso à base | base inteira lida/alterada; web shell | **MOVEit CVE-2023-34362** (9.8, KEV, Cl0p): SQLi zero-day → exfiltração em massa em minutos | 10 | 3 | 7 | **210** | queries parametrizadas; conta de app com privilégio mínimo; WAF não é controle primário | gate sugerido: teste de SQLi no smoke | 20 |
| DB2 | Servidor de banco/cache exposto à internet sem autenticação | base lida, modificada ou apagada por qualquer um | **MongoDB/Unistellar 2019**: 12.5k+ bases apagadas (63k públicas indexadas); 2020: 22.9k notas de resgate (~47% dos Mongo online); **Flare 2026**: 45,6% das instâncias de acesso irrestrito já estavam comprometidas | 10 | 3 | 6 | **180** | bind em localhost/VPC; auth obrigatória; porta fechada por default no compose | gate sugerido: lint de compose/ports | 10 |
| DB3 | RCE via engine de script do banco (Lua/eval) | execução no host do banco | **CVE-2022-0543** (CVSS 10, KEV): escape da sandbox Lua no Redis (Debian); botnet Muhstik explorou em <1 dia após o PoC | 10 | 2 | 6 | **120** | imagem oficial pinada (não distro patchada antiga); `EVAL` desabilitado quando não usado | gate de versão de imagem | 10 |
| DB4 | Backup/dump injeta código na restauração | execução no host que restaura o dump | **PostgreSQL CVE-2024-7348** (TOCTOU em `pg_dump`, 8.8) e **CVE-2025-8714/8715** (código via psql meta-commands na restauração, 8.8) | 8 | 2 | 7 | **112** | Postgres pinado ≥17.6/16.10/15.14; psql restricted mode; restaurar só dump de origem confiável | gate de versão + runbook de restore | 16 |
| DB5 | App conecta com superuser/owner (least privilege ausente) | SQLi ou bug de app vira controle total da base | MOVEit: SQLi obteve **token de API de sysadmin** — o privilégio da conta ampliou o raio do exploit | 9 | 4 | 6 | **216** | role por serviço com grants mínimos; RLS quando multi-tenant | revisão de grants sugerida | 36 |
| DB6 | Backup sem criptografia e sem teste de restauração | dado pessoal em storage aberto; restore quebrado no incidente | **GitLab 2017**: pg_dump falhava em silêncio (bucket S3 vazio); **Verizon 2017**: logs de call center em bucket S3 público de terceiro (NICE Systems) com nomes/endereços/PINs de 6–14M clientes | 8 | 3 | 7 | **168** | backup criptografado + drill periódico de restore | runbook sugerido | 48 |
| DB7 | Migração destrutiva sem transação/backup prévio | perda de dados em deploy | **GitLab 2017**: 6h de dados perdidos (707 usuários, ~5k projetos) e 18h de downtime — lição do postmortem: backup não restaurado não é backup | 7 | 3 | 6 | **126** | migration tool com transação; drop exigindo flag explícita; backup antes | gate sugerido: lint de migration | 14 |
| DB8 | Engine de banco com CVE sem patch (leitura de memória/protocolo) | vazamento de memória/dado sem credencial | **MongoBleed CVE-2025-14847**: leitura de heap não inicializado por cliente não autenticado (MongoDB) | 8 | 3 | 7 | **168** | engine pinada no patch; scan de versão no smoke | gate de versão sugerido | 16 |
| DB9 | Log de query com PII (`log_statement=all`, slow log com binds) | PII em log do banco | **Facebook 2019**: senhas armazenadas em plaintext em logs internos desde 2012 (classe: dado sensível em log) | 7 | 4 | 6 | **168** | política de log por ambiente; mascarar binds | revisão de config | 28 |
| DB10 | Conexão app→banco sem TLS (`sslmode=disable` em prod) | tráfego de banco legível na rede | — | 7 | 3 | 7 | **147** | `sslmode=verify-full` em prod; cert rotacionado | gate de config sugerido | 14 |

## 13. SV — Servidor/host (Docker, nginx, cloud)

| ID | Modo de falha | Efeito | Caso real (fonte) | S | O | D | RPN | Controle (código, não disciplina) | Poka-yoke | RPN′ |
|---|---|---|---|---|---|---|---|---|---|---|
| SV1 | SSRF + IAM overprivileged no cloud | exfiltração total do storage da conta | **Capital One 2019**: SSRF → metadata → role com acesso amplo → `aws s3 sync` de 30 GB; multa de US$ 80M (OCC) | 10 | 2 | 8 | **160** | IMDSv2 + hop limit; IAM mínimo por serviço; egress allowlist | gate sugerido: teste de SSRF + review de IAM policy | 20 |
| SV2 | Escape de container (runtime antigo) | root no host a partir do container | **CVE-2019-5736** (8.6): overwrite do binário runc → root no host; **CVE-2024-21626** (8.6): fd leak dá acesso ao FS do host | 9 | 2 | 7 | **126** | runtime pinado no patch; não rodar imagem não confiável; rootless containers | gate de versão do runtime | 18 |
| SV3 | Runtime de edge desatualizado (nginx, OpenSSL) | RCE/leak no ponto de entrada | **nginx CVE-2021-23017** (KEV): off-by-one no DNS resolver → RCE; **Heartbleed CVE-2014-0160**: leak de memória TLS em massa | 8 | 4 | 6 | **192** | base pinada por digest + scan no tier rotina | `docker` ✅ / scanner ✘ → "não auditado" | 32 |
| SV4 | Docker socket montado no container / `privileged: true` | root no host com um comando | **Kinsing/CARBONATO**: Docker API (2375) exposta sem auth → container com FS do host montado → cryptomining; honeypot da Unit42: 850 ataques em 50 dias (75% cryptojacking) | 9 | 2 | 7 | **126** | socket proibido em compose; rootless + capabilities mínimas | gate sugerido: lint de compose | 18 |
| SV5 | SSH por senha / porta de gestão exposta | brute force → shell no host | **Tesla 2018**: console Kubernetes sem senha na internet → credenciais AWS em pod → cryptojacking com evasão; RedLock achou "centenas" de consoles expostos (Aviva, Gemalto) | 8 | 3 | 7 | **168** | só chave; allowlist de origem; porta de gestão fora da internet | gate sugerido | 16 |
| SV6 | Rede plana (app e banco no mesmo broadcast, sem policy) | movimento lateral trivial após um pivot | **Equifax 2017**: web shell no portal de disputas + arquivo com credenciais não criptografadas → 48 bancos não relacionados alcançados (9.000 queries; 145,5M pessoas) | 8 | 3 | 7 | **168** | network policy/segmentação app↔banco; egress explícito | gate sugerido: lint de compose/network | 32 |
| SV7 | Segredo embutido em imagem/layer (build args, COPY de .env) | segredo extraído da imagem pública | **Codecov 2021**: credencial GCS extraída de layer de imagem Docker pública → atacante modificou o script servido a todos os clientes | 8 | 4 | 6 | **192** | build secrets do BuildKit; imagem nunca recebe `.env` | G1 `secretsGate` + scan de layer | 32 |
| SV8 | Sem alerta de egress/anomalia (intrusão invisível por meses) | exfiltração contínua sem detecção | **Capital One**: intrusão mar→jul/2019 detectada por pesquisador externo; OCC citou deficiência de alertas; **Equifax**: monitoramento inativo 19 meses por certificado expirado (300+ certs vencidos) | 8 | 3 | 8 | **192** | alerta de egress incomum + volume + runbook de resposta | runbook + métricas de egress | 48 |
| SV9 | Snapshot/AMI/imagem de servidor com credencial embutida | credencial histórica reutilizada | — | 8 | 3 | 7 | **168** | scan de imagem/snapshot; credencial nunca em layer | gate sugerido | 32 |

## 14. Priorização consolidada (top RPN, todas as planilhas)

| # | ID | Modo de falha | RPN | Caso que fundamenta | Ação |
|---|---|---|---|---|---|
| 1 | T2 | Dep transitiva com CVE crítico | 350 | Log4Shell (KEV) | auditoria com `--include-transitive` no rotina |
| 2 | T3 | Handler sem autorização (IDOR) | 315 | — | teste negativo por handler |
| 3 | B8 | Autorização só no atributo, não no serviço | 315 | CVE-2026-70183 | auth no serviço + teste negativo |
| 4 | T7 | Sem rate limit/timeout/budget | 245 | Rapid Reset (KEV) | limiter + timeout + teste de carga |
| 5 | D6 | Dep pub vulnerável sem auditoria | 245 | — | `dart pub outdated` no rotina |
| 6 | G1 | Dep Go sem `govulncheck` | 245 | CVE-2023-39325 (KEV) | govulncheck no rotina (✘ → "não auditado") |
| 7 | T4 | SSRF sem allowlist | 240 | Capital One (US$ 80M) | egress allowlist + IMDSv2 |
| 8 | B1 | SQL injection (.NET) | 240 | MOVEit CVE-2023-34362 (KEV) | parametrizado + revisão de raw SQL |
| 9 | B6 | Dep/runtime .NET sem auditoria | 240 | CVE-2024-21319 | `dotnet list package` no rotina |
| 10 | B9 | Mass assignment via model binding | 224 | — | DTO explícito de entrada |
| 11 | T9 | Deserialização sem schema | 216 | MOVEit (etapa final da cadeia) | schema na borda |
| 12 | N1 | SQL/NoSQL injection (Node) | 216 | — | driver parametrizado |
| 13 | D1 | SQLi por interpolação (Dart) | 216 | — | driver parametrizado |
| 14 | P3 | SQLi em raw/ORM bypass (Python) | 216 | CVE-2024-53908 | revisão de `raw()`/`text()` |
| 15 | R1 | Crate maliciosa/typosquat | 216 | faster_log/async_println | `cargo audit` + revisão de lock |

Empatam em 216 ainda: **T5** (command injection), **S1** (Shellshock), **DB5** (least
privilege), **T8** (erro verboso). Todos os
15+ com RPN ≥ 200 viram gate/skill ou controle neste ciclo; 100–199 viram card; < 100
ficam sob observação da `retrospectiva`.

## 15. Cobertura de detecção por stack (comandos desta máquina)

| Stack | Comando de detecção | Status aqui |
|---|---|---|
| Node | `pnpm audit --prod` (validado: `npm audit --omit=dev`) | ✅ |
| Dart server | `dart pub outdated` + `flutter analyze` (gate) | ✅ |
| .NET | `dotnet list package --vulnerable --include-transitive` | ✅ |
| Python | `pip-audit` / `uv lock` | ✘ pip-audit → "não auditado"; lock ✅ |
| Go | `govulncheck ./...` | ✘ → "não auditado" |
| Rust | `cargo audit` (RustSec) | ✘ → "não auditado" |
| Shell | `shellcheck` | ✘ → "não auditado" |
| Docker/edge | `docker` + scan de base | ✅ (scanner ✘) |
| Banco | revisão de versão/config (pg, Mongo, Redis) | revisão manual |
| Transversal | `osv-scanner` | ✘ → "não auditado" |

Regra da casa: comando que não rodou **não gera veredito** — gera linha "não auditado
neste ambiente" no laudo (`security-review` §7).

## 16. Manutenção da planilha

- **Linha nova** = modo de falha sem cobertura achado pela `retrospectiva`, com destino
  registrado (gate novo, ADR ou card).
- **Caso real calibra O/D**: KEV/botnet sobe O; detecção por terceiro sobe D (Capital
  One); falha repetida em três estudos independentes sobe O e justifica topo da
  priorização (onda Mongo).
- **Controle que virou gate** fecha o card e a coluna poka-yoke aponta o gate real
  (`quality/lib/gates/`).
- **Lições que já viram regra aqui**: autorização vive no serviço, não no gateway nem no
  atributo (T3/B8); a cadeia SQLi → desserialização → RCE só para com schema e least
  privilege (T9/DB1/B2/DB5); auditoria de dependência precisa incluir a **árvore
  transitiva** (T2/Log4Shell).
- Risco medido, não presumido: `node quality/run.mjs --risk` escolhe o nível.

## 17. Casos reais que fundamentam a planilha

Índice dos casos citados, com fonte verificável. Pesquisado em 19/12/2026.

| Caso | Quando | Planilha | IDs | O que aconteceu | Fonte |
|---|---|---|---|---|---|
| MOVEit Transfer (CVE-2023-34362) | mai–jun/2023 | DB, B, T | DB1, DB5, B1, B2, T9 | SQLi zero-day (CVSS 9.8, KEV) explorada pelo Cl0p: web shell LEMURLOOT, cadeia até desserialização → RCE, exfiltração da base em minutos; ~2.500 instâncias expostas | [CISA AA23-158A](https://www.cisa.gov/news-events/cybersecurity-advisories/aa23-158a) · [Mandiant](https://cloud.google.com/blog/topics/threat-intelligence/zero-day-moveit-data-theft) · [Talos](https://blog.talosintelligence.com/active-exploitation-of-moveit/) · [Akamai](https://www.akamai.com/blog/security-research/moveit-sqli-zero-day-exploit-clop-ransomware) |
| Capital One | 2019 (multa 2020) | SV, T | SV1, T4, SV8, G4 | SSRF via WAF mal configurada → metadata AWS → credenciais do role → exfiltração de ~30 GB (106M pessoas); US$ 80M de multa do OCC; detectada por pesquisador externo 4 meses depois | [Krebs](https://krebsonsecurity.com/2019/07/capital-one-data-theft-impacts-106m-people/) · [OCC](https://www.occ.gov/news-issuances/news-releases/2020/nr-occ-2020-101.html) · [CSA](https://cloudsecurityalliance.org/blog/2019/08/09/a-technical-analysis-of-the-capital-one-cloud-misconfiguration-breach) |
| Redis Lua sandbox escape (CVE-2022-0543) | fev–mar/2022 | DB | DB2, DB3 | Escape da sandbox Lua (específico do pacote Debian) → RCE (CVSS 10, KEV); botnet Muhstik explorou em <1 dia após o PoC público | [Debian DSA-5081](https://lists.debian.org/debian-security-announce/2022/msg00048.html) · [Ubuntu](https://ubuntu.com/security/CVE-2022-0543) · [Juniper](https://blogs.juniper.net/en-us/security/muhstik-gang-targets-redis-servers) |
| Escape de container (runc) | 2019 e 2024 | SV | SV2 | CVE-2019-5736: overwrite do binário runc → root no host; CVE-2024-21626: fd leak → acesso ao FS do host (Docker/K8s) | [GHSA-xr7r-f8xq-vfvv](https://github.com/opencontainers/runc/security/advisories/GHSA-xr7r-f8xq-vfvv) · [CERT-EU](https://www.cert.europa.eu/publications/security-advisories/2024-016) · [Docker](https://www.docker.com/blog/docker-security-advisory-multiple-vulnerabilities-in-runc-buildkit-and-moby) |
| `pg_dump` injeta código (PostgreSQL) | 2024–2025 | DB | DB4 | CVE-2024-7348 (TOCTOU em `pg_dump`, 8.8); CVE-2025-8714/8715: código executado na **restauração** do dump via psql meta-commands (8.8) | [PostgreSQL security](https://www.postgresql.org/support/security/) · [CCB](http://ccb.belgium.be/advisories/warning-2-high-severity-vulnerabilities-patched-postgresql-patch-immediately) |
| Node.js llhttp/undici | 2025 | N | N2, N3 | CVE-2025-23167: terminação de header HTTP/1 divergente → request smuggling; CVE-2025-22150: `Math.random()` no boundary de multipart → tampering | [Node.js blog](https://nodejs.org/en/blog/vulnerability/may-2025-security-releases) · [GHSA-c76h-2ccp-4975](https://github.com/nodejs/undici/security/advisories/GHSA-c76h-2ccp-4975) |
| Jinja2 sandbox breakout | 2024–2025 | P | P1 | CVE-2024-56201/56326 + CVE-2025-27516: escape do sandbox → código Python arbitrário quando atacante controla filename+conteúdo do template | [GHSA-gmj6-6f8f-6699](https://github.com/pallets/jinja/security/advisories/GHSA-gmj6-6f8f-6699) · [RHSA-2025:0721](https://access.redhat.com/errata/RHSA-2025:0721) |
| Ultralytics (PyPI) | dez/2024 | P, S | P4, P9, S2, S3 | Template injection no GitHub Actions + cache poisoning + API token não rotado → 4 versões com XMRig (~1M downloads/semana); PyPI confirmou: falha foi de CI/CD do projeto, não do registry | [Socket](https://socket.dev/blog/ultralytics-pypi-package-compromised-through-github-actions-cache-poisoning) · [Wiz](http://www.wiz.io/blog/ultralytics-ai-library-hacked-via-github-for-cryptomining) · [PyPI](https://blog.pypi.org/) · [HiddenLayer](https://www.hiddenlayer.com/research/ultralytics-python-package-compromise-deploys-cryptominer) |
| MongoDB exposto (Unistellar e ondas seguintes) | 2017–2026 | DB | DB2, DB8 | 2019: 12.5k+ bases apagadas (de ~63k públicas); 275M de registros expostos; 2020: 22.9k notas de resgate (~47% dos Mongo online); 2026: 45,6% das instâncias de acesso irrestrito já comprometidas; MongoBleed CVE-2025-14847 (leitura de heap sem auth) | [BleepingComputer 2019](https://www.bleepingcomputer.com/news/security/over-12-000-mongodb-databases-deleted-by-unistellar-attackers) · [ZDNet 2020](https://www.zdnet.com/article/hacker-ransoms-23k-mongodb-databases-and-threatens-to-contact-gdpr-authorities/) · [Flare 2026](https://flare.io/learn/resources/blog/mongodb-ransom/) · [Shadowserver](https://www.shadowserver.org/what-we-do/network-reporting/open-mongodb-report/) |
| Crates.io maliciosas | 2024–2026 | R | R1, R2 | faster_log/async_println exfiltravam chaves Ethereum/Solana em runtime (typosquat); finch-rust com dep não pinada entregava stealer; rands typosquat de `rand` (RUSTSEC-2025-0155); liblzma-sys embarcou arquivos do backdoor xz | [Rust blog](https://blog.rust-lang.org/2025/09/24/crates.io-malicious-crates-fasterlog-and-asyncprintln/) · [Socket](https://socket.dev/blog/malicious-crate-mimicking-finch-exfiltrates-credentials) · [Phylum](https://blog.phylum.io/rust-crate-shipping-xz-backdoor) · [RUSTSEC](https://rustsec.org/advisories/RUSTSEC-2025-0155.html) |
| Shellshock (CVE-2014-6271) | 2014 | S | S1 | RCE via env de CGI em escala massiva — classe "dado externo vira comando" em shell | [NVD](https://nvd.nist.gov/vuln/detail/CVE-2014-6271) |
| nginx/ OpenSSL | 2021 / 2014 | SV | SV3 | CVE-2021-23017: off-by-one no resolver → RCE (KEV); Heartbleed CVE-2014-0160: leak de memória TLS | [NVD 23017](https://nvd.nist.gov/vuln/detail/CVE-2021-23017) · [NVD 0160](https://nvd.nist.gov/vuln/detail/CVE-2014-0160) |
| HTTP/2 Rapid Reset | 2023 | G, T | T7, G1 | CVE-2023-39325/44487 (KEV): flood de streams derruba servidores; afetava `net/http` do Go | [NVD](https://nvd.nist.gov/vuln/detail/CVE-2023-39325) |
| ASP.NET Core 9.9 + Blazor forms | 2025 / 2023 | B | B4, B5 | CVE-2025-55315 (9.9): bypass de security feature por interpretação divergente de HTTP; CVE-2023-36558: bypass de validação de forms Blazor sem auth | [InfoQ](https://www.infoq.com/news/2025/11/dotnet-request-smuggling) · [GHSA-3fx3-85r4-8j3w](https://github.com/dotnet/runtime/security/advisories/GHSA-3fx3-85r4-8j3w) |
| Log4Shell (CVE-2021-44228) | 2021 | T | T2 | RCE (CVSS 10, KEV) via **dep transitiva** log4j; exploração em horas — o caso que define o modo de falha de auditoria de árvore | [NVD](https://nvd.nist.gov/vuln/detail/CVE-2021-44228) · [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) |
| Toyota T-Connect | 2017–2022 | T, B | T1, B7 | Chave de acesso hardcoded no código do T-Connect publicado no GitHub por ~5 anos (dez/2017–set/2022); 296.019 registros de clientes acessáveis; descoberta só em set/2022 | [BleepingComputer](https://www.bleepingcomputer.com/news/security/toyota-discloses-data-leak-after-access-key-exposed-on-github) · [GitGuardian](https://blog.gitguardian.com/toyota-accidently-exposed-a-secret-key-publicly-on-github-for-five-years) · [Toyota](https://global.toyota/jp/newsroom/corporate/38095972.html) |
| CircleCI | jan/2023 | T, S | T1, S5 | Malware em laptop de engenheiro → env vars/tokens/keys de clientes exfiltrados; chaves de criptografia extraídas de processo em memória; rotação em massa decretada | [CircleCI incident report](https://circleci.com/blog/jan-4-2023-incident-report) · [BleepingComputer](https://www.bleepingcomputer.com/news/security/circlecis-hack-caused-by-malware-stealing-engineers-2fa-backed-session) |
| GitLab ExifTool (CVE-2021-22205) | 2021 | T | T5 | RCE não autenticado (CVSS 10, KEV) via ExifTool/DjVu; botnets de DDoS >1 Tbps; 50% de 60k instâncias expostas sem patch 6 meses depois | [GitLab](https://about.gitlab.com/blog/action-needed-in-response-to-cve2021-22205/) · [Rapid7](https://www.rapid7.com/blog/post/2021/11/01/gitlab-unauthenticated-remote-code-execution-cve-2021-22205-exploited-in-the-wild) · [The Record](https://therecord.media/gitlab-servers-are-being-exploited-in-ddos-attacks-in-excess-of-1-tbps) |
| Facebook senhas em plaintext | 2012–2019 | T, P, G, R, DB | T6, P8, G7, R6, DB9 | 200–600M senhas em texto plano em logs internos; ~2.000 engenheiros fizeram ~9M consultas ao dado | [Krebs](https://krebsonsecurity.com/2019/03/facebook-stored-hundreds-of-millions-of-user-passwords-in-plain-text-for-years/) · [Meta](https://about.fb.com/news/2019/03/keeping-passwords-secure) |
| mongo-express (CVE-2019-10758) | 2019 | N | N1 | RCE (9.9, KEV) via `toBSON`/`vm`/`exec` no admin web de MongoDB; EPSS ~85–94% | [NVD](https://nvd.nist.gov/vuln/detail/cve-2019-10758) · [GHSA-h47j-hc6x-h3qq](https://github.com/mongo-express/mongo-express/security/advisories/GHSA-h47j-hc6x-h3qq) |
| GitHub mass assignment (Homakov) | 2012 | T, B | T3, B9 | Mass assignment no form de SSH key deu commit rights ao repo do Rails; corrigido em <1h; root cause oficial: "falha em checar parâmetros de form (mass assignment)" | [GitHub blog](https://github.blog/news-insights/public-key-security-vulnerability-and-mitigation) · [Homakov](https://homakov.blogspot.com/2012/03/how-to.html) · [InfoQ](https://www.infoq.com/news/2012/03/GitHub-Compromised) |
| Codecov Bash Uploader | jan–abr/2021 | S, SV | S4, S5, S7, SV7 | Credencial GCS em layer de imagem Docker pública → Bash Uploader modificado → env vars de CI de clientes exfiltradas por 2 meses; HashiCorp rotacionou GPG; detectado por cliente conferindo SHA256 | [Codecov post-mortem](https://about.codecov.io/apr-2021-post-mortem) · [CISA](https://www.cisa.gov/news-events/alerts/2021/04/30/codecov-releases-new-detections-supply-chain-compromise) · [HashiCorp](https://discuss.hashicorp.com/t/hcsec-2021-12-codecov-security-event-and-hashicorp-gpg-key-exposure/23512) |
| GitLab.com 2017 (rm -rf + backups) | 2017 | S, DB | S6, DB6, DB7 | `rm -rf` no primário (300 GB→4,5 GB); dos 5 mecanismos de backup nenhum funcionava (pg_dump falhando em silêncio, S3 vazio, snapshots sem cobertura); 6h de dados perdidos, 18h de downtime | [GitLab incident](https://about.gitlab.com/blog/2017/02/01/gitlab-dot-com-database-incident) · [GitLab postmortem](https://about.gitlab.com/blog/2017/02/10/postmortem-of-database-outage-of-january-31) · [The Register](https://www.theregister.com/2017/02/01/gitlab_data_loss) |
| Tesla Kubernetes | 2018 | SV | SV5 | Console K8s sem senha na internet → credenciais AWS em pod → cryptojacking com evasão (pool privado atrás de CloudFlare, CPU throttled); RedLock: centenas de consoles expostos (Aviva, Gemalto) | [BleepingComputer](https://www.bleepingcomputer.com/news/security/tesla-internal-servers-infected-with-cryptocurrency-miner) · [Ars Technica](https://arstechnica.com/information-technology/2018/02/tesla-cloud-resources-are-hacked-to-run-cryptocurrency-mining-malware/) |
| Equifax (CVE-2017-5638) | 2017 | SV, T | SV6, SV8, T2 | Struts sem patch apesar do alerta US-CERT com SLA de 48h; 76 dias sem detecção; arquivo com credenciais não criptografadas → 48 bancos não relacionados; monitoramento inativo 19 meses por certificado expirado; 145,5M pessoas | [House Oversight](https://oversight.house.gov/wp-content/uploads/2018/12/Equifax-Report.pdf) · [GAO](https://www.gao.gov/assets/gao-18-559.pdf) · [Apache](https://news.apache.org/foundation/entry/media-alert-the-apache-software) |
| Debuggers em produção (Werkzeug/Flask) | 2019–2026 | P | P5 | CVE-2024-34069 (RCE via debugger, 7.5); CVE-2019-14806 (PIN previsível em Docker por machine-id); CVE-2026-40035 (debug ligado por config → 9.1); CVE-2026-115727 (debug hardcoded → RCE, 8.1) | [GHSA-2g68-c3qc-8985](https://github.com/pallets/werkzeug/security/advisories/GHSA-2g68-c3qc-8985) · [NVD 14806](https://nvd.nist.gov/vuln/detail/CVE-2019-14806) · [CVE-2026-40035](https://www.cve.org/CVERecord?id=CVE-2026-40035) |
| Docker API 2375 (Kinsing/CARBONATO) | 2018–2026 | SV | SV4 | APIs Docker expostas sem auth → container privilegiado com FS do host → cryptojacking; honeypot Unit42: 850 ataques em 50 dias; CARBONATO (2026) se propaga na rede; NHS alerta desde 2018 | [Threatpost/Kinsing](https://threatpost.com/self-propagating-malware-docker-ports/154453) · [Unit42](https://unit42.paloaltonetworks.com/docker-honeypot) · [CSA CARBONATO](https://www.csa.gov.sg/alerts-and-advisories/advisories/ad-2026-012) · [NHS](https://digital.nhs.uk/cyber-alerts/2018/cc-2757) |
| Verizon / NICE Systems | 2017 | DB | DB6 | Bucket S3 público de engenheiro de terceiro com 6–14M registros de call center (nomes, endereços, PINs); corrigido 9 dias após notificação | [UpGuard](https://www.upguard.com/labs/data-leaks/verizon-cloud-leak) · [ZDNet](https://www.zdnet.com/article/millions-verizon-customer-records-israeli-data) |
| CORS em escala | 2016–2026 | N, P, G, D | N7, P7, G6, D5 | USENIX 2018: 27,5% dos subdomínios com CORS no Alexa top 50k mal configurados; PortSwigger 2016: chave de API de exchange roubada; Truffle 2023: exfiltração de rede interna (Tesla) via wildcard CORS | [USENIX](https://www.usenix.org/system/files/conference/usenixsecurity18/sec18-chen.pdf) · [PortSwigger](https://portswigger.net/research/exploiting-cors-misconfigurations-for-bitcoins-and-bounties) · [Daily Swig](https://portswigger.net/daily-swig/tesla-tackles-cors-misconfigurations-that-left-internal-networks-vulnerable) |
| jsonwebtoken ≤8.5.1 | 2022–2023 | N, G, D | N4, D5, G6 | CVE-2022-23540 (algoritmo default inseguro → bypass de assinatura) e CVE-2022-23541 (confusão RSA→HMAC) corrigidos no 9.0.0; o CVE-2022-23529 (RCE anunciado pela Unit42) foi **retratado** pela Auth0 — nota de honestidade deste doc | [CHANGELOG 9.0.0](https://github.com/auth0/node-jsonwebtoken/blob/master/CHANGELOG.md) · [Retratação](https://github.com/auth0/node-jsonwebtoken/security/advisories/GHSA-27h2-hvpr-p74q) |

### Linhas ainda com "—" (e por quê)

- **Dart server (D1, D2, D3, D6, D7)**: sem incidente público conhecido envolvendo
  shelf/dart_frog em produção. A ausência de caso **não é** evidência de segurança — o O
  dessas linhas foi graduado pela frequência do padrão de código, não por incidente.
- **Modos gêmeos que herdam o caso da linha irmã**: P6/G5/D2 (command injection) ← T5
  (GitLab CVE-2021-22205); G3/R3 (SQLi) ← DB1 (MOVEit) e N1 (mongo-express); D3/R4 (path
  traversal) ← N8/G2 (Zip Slip); R5 ← SV1/T4 (Capital One); N9 ← P5 (Werkzeug/debuggers);
  B10 ← FB6/T5-frontend (headers).
- **Sem caso público nomeado até a data**: DB10 (TLS app→banco) e SV9 (credencial em
  snapshot/AMI) — as evidências conhecidas são relatos de pesquisa, não incidentes
  verificáveis. Se a `retrospectiva` achar fonte, a linha de caso entra.

### Como os casos calibraram as notas

- **O sobe com exploração em massa/automatizada**: MOVEit (KEV, web shell em minutos),
  Redis (botnet em <1 dia) e a onda Mongo (47% dos servidores públicos afetados em 2020)
  justificam O alto mesmo com patch disponível.
- **D sobe quando só terceiro detecta**: Capital One — 4 meses de intrusão, detectada por
  pesquisador externo; o OCC listou alertas ausentes como achado regulatório (SV8, D=8).
- **Menor privilégio é controle, não conceito**: o raio do MOVEit foi ampliado pela conta
  de sysadmin (DB5); o raio do Capital One, pelo role de IAM largo (SV1); o raio do
  Equifax, pelo arquivo de credenciais que abriu 48 bancos (SV6).
- **Segredo no código sobrevive anos sem detecção**: Toyota ficou ~5 anos com chave
  pública no GitHub — a descoberta não veio de controle interno (T1/B7).
- **"Backup não restaurado não é backup"**: GitLab 2017 — dos 5 mecanismos, nenhum
  funcionava e o pg_dump falhava em silêncio (DB6/DB7/S6).
- **Credencial em layer de imagem vira chave do supply chain**: Codecov — o segredo na
  imagem pública deu acesso ao script servido a todos os clientes (SV7/S4).
- **Console de gestão sem senha é cryptomining garantido**: Tesla/K8s e Docker 2375 — o
  atacante esconde CPU e pool atrás de CDN justamente para não acionar alerta (SV4/SV5).
- **Caso retratado não vira linha inflada**: CVE-2022-23529 (jsonwebtoken RCE anunciado)
  foi retratado pela Auth0 — o doc cita os CVEs válidos (23540/23541) e registra a
  retratação, calibrando por veredito, não por manchete.

## 18. Gates determinísticos (ponte para o arquivo de poka-yoke)

O mapeamento completo desta planilha para os gates determinísticos que detectam cada
padrão no código — com o livro de regras anti-falso-positivo (R1–R10) — vive no arquivo
central [docs/pokayoke-gates.md](./pokayoke-gates.md). Os gates **G10–G25** (fases 1–2,
grep e config-lint) e os das fases 3–5 cobrem as linhas aqui marcadas como "gate
sugerido"; **ADR-0008** registra a decisão no ciclo PROPOSTA. Quando um gate sai do
papel, a coluna poka-yoke da linha passa a apontar o gate real em `quality/lib/gates/`
e a linha ganha a coluna "FP conhecido" (regra R10 do livro).
