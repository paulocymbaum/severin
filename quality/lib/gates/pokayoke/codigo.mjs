// Gates poka-yoke de CÓDIGO (G10–G20 — fase 1, docs/pokayoke-gates.md §3). Tier rápido:
// um gate = uma função pura por entrada de diff; veredito via _engine (R1–R5, R7/R9).
// Cada ID FMEA coberto está na tabela de origem; padrões por stack no mapa `padroes`.
import { isSource, isTest, isGenerated, languageOf } from '../../layers.mjs';
import { semComentario, stripLiterals } from '../../sanitize.mjs';
import { allowDe, gateDeLinha, janela, julga, pokayokeCfg, safeBate } from './_engine.mjs';

/** Linguagem efetiva com extensões fora do `languageOf` (rust/csharp/shell usadas pelos gates). */
function langDe(path) {
  const m = /\.([a-z]+)$/i.exec(path);
  const ext = m ? m[1].toLowerCase() : '';
  if (ext === 'rs') return 'rust';
  if (ext === 'cs') return 'csharp';
  if (ext === 'sh') return 'shell';
  return null;
}

/** Linguagem para pre-processamento/padrões: extra (rs/cs/sh) primeiro, depois a do
 *  `languageOf` com typescript/tsx normalizados para javascript (chaves dos mapas de padrão). */
const langEfetiva = (path) => {
  const extra = langDe(path);
  if (extra) return extra;
  const lang = languageOf(path);
  return lang === 'typescript' || lang === 'tsx' ? 'javascript' : lang;
};

const ehCodigo = (e) => isSource(e.path) || langEfetiva(e.path) !== null
  || /\.(vue|svelte|html?|hbs|ejs)$/i.test(e.path);

const SQL = String.raw`\b(?:select|insert|update|delete|from|where)\b`;

// ---------------------------------------------------------------- G10 sql-concat
const SQL_POR_LANG = {
  dart: new RegExp(`${SQL}[^\\n]*\\$\\{`, 'i'),
  javascript: new RegExp(`${SQL}[^\\n]*(\\$\\{|'\\s*\\+\\s*[A-Za-z_$][\\w$.]*)`, 'i'),
  python: new RegExp(`([fF]["'][^"\\n]*${SQL})|(${SQL}[^\\n]*['"]\\s*\\+\\s*[A-Za-z_])`, 'i'),
  go: new RegExp(`fmt\\.Sprintf\\(\\s*["'\`][^"'\\\`\\n]*${SQL}`, 'i'),
  rust: new RegExp(`format!\\(\\s*"[^"\\n]*${SQL}`, 'i'),
  csharp: new RegExp(`\\$"[^"\\n]*${SQL}`, 'i'),
};

/** R4: interpolação de constante/numeral é isenta; R5: whitelist do perfil. */
function sqlStep2(dados) {
  if (/\$\{\s*\d+\s*\}|\$\{\s*[A-Z_][A-Z0-9_]*\s*\}/.test(dados.linha)) return true;
  const cfg = dados.cfg;
  if (safeBate(cfg, 'pokayoke-g10', dados.linha)) return true;
  return false;
}

export const g10SqlConcat = gateDeLinha({
  id: 'pokayoke-g10', nome: 'SQL montado por concatenação/interpolação',
  padroes: (lang) => SQL_POR_LANG[lang] || null,
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e) && !!langEfetiva(e.path),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: sqlStep2,
});

// ---------------------------------------------------------------- G11 command-exec
/** Comando literal isento (R4). Em `os.system`/`Process.run` o literal com `$var` (expansão de
 *  shell: `"bash -c $cmd"`) NÃO é isento — só em `exec`/`eval` de JS, onde `$` não expande. */
const EXEC_LITERAL = /\b(?:exec(?:Sync)?|eval)\s*\(\s*['"`][^'"`]*['"`]\s*\)|\b(?:os\.system|Process\.(?:run|start))\s*\(\s*['"`][^'"`$]*['"`]\s*(?:,\s*\[[^\]\n]*\]\s*)?\)/;

/** Chamadas de RegExp.prototype.exec — não são processo: literal `/…/.exec(s)`,
 *  `new RegExp(…).exec(s)` ou receptor com nome de regex (`re`, `regex`, `pattern`, `rx`).
 *  `cp.exec(…)` / `child_process.execSync(…)` — a forma canônica em Node — NÃO são isentas por
 *  receptor e seguem para a análise de variável (R4). `execSync` não existe em RegExp. */
const REGEXP_EXEC = /(?:\/(?:\\.|[^/\\])+\/[gimsuy]*|new RegExp\((?:[^()]|\([^()]*\))*\)|(?<![\w$])(?:re|regex|regexp|regx|pattern|rx))\s*\.\s*exec\s*\(/g;
const CHAMADA_EXEC = /(?<![\w$])exec\s*\(/g;

/** A linha só tem `exec` de RegExp (nenhum `execSync` e toda chamada com receptor regex). */
function soRegExpExec(linha) {
  if (/(?<![\w$])execSync\s*\(/.test(linha)) return false;
  const chamadas = linha.match(CHAMADA_EXEC);
  return chamadas !== null && chamadas.length === (linha.match(REGEXP_EXEC) || []).length;
}

export const g11CommandExec = gateDeLinha({
  id: 'pokayoke-g11', nome: 'shell/eval com entrada não parametrizada',
  padroes: {
    javascript: /((?<![\w$])exec(?:Sync)?\s*\(|shell\s*:\s*true|(?<![\w$])eval\s*\()/,
    python: /(shell\s*=\s*True|(?<![\w$.])eval\s*\(|os\.system\s*\()/,
    dart: /Process\.(?:run|start)\s*\(/,
    shell: /(\beval\b|\b(?:ba)?sh\s+-c\b)[^\n]*\$/,
  },
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: (dados) => {
    if (EXEC_LITERAL.test(dados.linha)) return true;
    // shell=True / shell: true: o comando inteiro vem de variável — isenção não se aplica.
    if (/shell\s*=\s*True|shell\s*:\s*true/.test(dados.linha)) return false;
    if (soRegExpExec(dados.linha)) return true;
    // 1º argumento é identificador (JS, os.system, Process.run/start) = comando de variável.
    const chamaComIdentificador = /\b(?:exec(?:Sync)?|eval|os\.system|Process\.(?:run|start))\s*\(\s*[A-Za-z_$]/.test(dados.linha);
    const temVariavel = chamaComIdentificador
      || /\$\{|\$\(|['"`]\s*\+\s*[A-Za-z_$][\w$.]*|\+\s*[A-Za-z_$][\w$.]*\s*[,)]|[fF]["']/.test(dados.linha)
      || /\$[A-Za-z_{]/.test(dados.linha);
    if (!temVariavel) return true;
    if (safeBate(dados.cfg, 'pokayoke-g11', dados.linha)) return true;
    return false;
  },
});

// ---------------------------------------------------------------- G12 unsafe-deserialization
export const g12UnsafeDeserialization = gateDeLinha({
  id: 'pokayoke-g12', nome: 'desserialização insegura de payload externo',
  padroes: {
    csharp: /(BinaryFormatter|TypeNameHandling\s*\.\s*(?:Auto|All))/,
    python: /(pickle\.loads?\(|yaml\.load\s*\()/,
  },
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: (dados) => /yaml\.load\s*\(/.test(dados.linha) ? /SafeLoader/i.test(dados.linha) : false,
});

// ---------------------------------------------------------------- G13 debug-surface
const ALVO_DEBUG = (e) => /\.(ya?ml|sh)$/i.test(e.path) || /compose|dockerfile|procfile|entrypoint/i.test(e.path);

export const g13DebugSurface = gateDeLinha({
  id: 'pokayoke-g13', nome: 'debug/inspector exposto em ambiente de produção',
  padroes: {
    '*': /(debug\s*[:=]\s*true|--inspect\b|--observe\b|NODE_ENV\s*[:=]\s*['"]?development|FLASK_ENV\s*[:=]\s*development|WERKZEUG_DEBUG_PIN\s*[:=]\s*off)/i,
  },
  alvo: ALVO_DEBUG,
  step2: (dados) => dados.texto.includes('profiles:'),
});

// ---------------------------------------------------------------- G14 tls-bypass
const TLS_LITERAL = /sslmode\s*=\s*disable|rejectUnauthorized\s*:\s*false|CERT_NONE|verify\s*=\s*False/i;

export const g14TlsBypass = gateDeLinha({
  id: 'pokayoke-g14', nome: 'validação de TLS desligada (MITM possível)',
  padroes: {
    dart: /(onBadCertificate|badCertificateCallback)/,
    javascript: /rejectUnauthorized\s*:\s*false/,
    python: /(verify_mode\s*=\s*ssl\.CERT_NONE|verify\s*=\s*False)/,
    '*': /sslmode\s*=\s*disable/i,
  },
  alvo: (e) => ehCodigo(e) || /\.(ya?ml|conf|env)$/i.test(e.path),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: (dados) => {
    if (TLS_LITERAL.test(dados.linha)) return false;
    // dart: callback só reprova com `return true` / `=> true` na janela ±3 (R1/R8)
    return !/(return\s+true\s*;?|=>\s*true\b)/.test(janela(dados.texto, dados.num, 3));
  },
});

// ---------------------------------------------------------------- G15 log-raw
const GUARDA_DEBUG = /(kDebugMode|import\.meta\.env\.DEV|NODE_ENV\s*!==?\s*['"]production['"]|_?kDebugMode)/;

export const g15LogRaw = gateDeLinha({
  id: 'pokayoke-g15', nome: 'dado pessoal/segredo em log de client',
  padroes: {
    javascript: /\bconsole\.log\s*\(/,
    dart: /\b(?:debugPrint|print)\s*\(/,
    python: /\bprint\s*\(/,
  },
  lang: langEfetiva,
  alvo: (e) => isSource(e.path) && !/(^|\/)(scripts|bin|cli)\//.test(e.path),
  preprocess: (linha, e) => stripLiterals(semComentario(linha, langEfetiva(e.path), e.path), langEfetiva(e.path) || 'javascript'),
  step2: (dados) => GUARDA_DEBUG.test(janela(dados.texto, dados.num, 2)) || GUARDA_DEBUG.test(dados.linha),
});

// ---------------------------------------------------------------- G16 storage-plain
const CHAVE_SENSIVEL = /(token|secret|password|passwd|credential|apikey|api_key|auth)/i;

export const g16StoragePlain = gateDeLinha({
  id: 'pokayoke-g16', nome: 'credencial em storage de texto plano',
  padroes: {
    javascript: new RegExp(`(localStorage|sessionStorage)\\.(?:get|set|remove)Item\\s*\\(\\s*['"\`][^'"\`\\n]*${CHAVE_SENSIVEL.source}`, 'i'),
    dart: new RegExp(`\\.(?:set|get|remove)(?:String|Bool|Int|Double)?\\s*\\(\\s*['"][^'"\\n]*${CHAVE_SENSIVEL.source}`, 'i'),
  },
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e),
  step2: (dados) => dados.texto.includes('flutter_secure_storage'),
});

// ---------------------------------------------------------------- G17 unsafe-render
/** Literal puro ou sanitizador na linha/janela = isento; variável = hit (R4/R5). */
function g17Isento(dados) {
  const linha = dados.linha;
  if (/DOMPurify|sanitize/i.test(linha) || /DOMPurify|sanitize/i.test(janela(dados.texto, dados.num, 2))) return true;
  if (safeBate(dados.cfg, 'pokayoke-g17', linha)) return true;
  if (/\.innerHTML\s*=\s*['"]/.test(linha)) return true;
  if (/__html\s*:\s*['"]/.test(linha)) return true;
  if (/v-html\s*=\s*["']\s*['"]/.test(linha)) return true;
  return /MarkupString\s*\(\s*['"]/.test(linha);
}

export const g17UnsafeRender = gateDeLinha({
  id: 'pokayoke-g17', nome: 'HTML cru no render com entrada de usuário',
  padroes: {
    '*': /(dangerouslySetInnerHTML|v-html|(?:MarkupString|HtmlString)\s*\(|\.innerHTML\s*=)/,
  },
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: (dados) => g17Isento(dados),
});

// ---------------------------------------------------------------- G18 antiforgery-gap
export function g18Antiforgery(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (e.status === 'D' || e.newText == null || !e.path.endsWith('.cs')) return [];
  if (isGenerated(e.path) || isTest(e.path)) return [];
  if (/\/(Program|Startup)\.cs$/.test(e.path) && /AddAntiforgery|UseAntiforgery|AutoValidateAntiforgeryToken/.test(e.newText)) {
    return [];
  }
  // Mesmo caminho dos outros gates (perfil → block, exceção R3, baseline MEDIDA) via `julga`.
  const allow = allowDe(cfg, 'pokayoke-g18', e.path, o.hoje);
  return julga({ gate: 'pokayoke-g18', hits: hitsAntiforgery(e), pattern: 'endpoint POST sem antiforgery', cfg, allow });
}

/** Linhas POST do diff sem antiforgery na janela do handler (R8). */
function hitsAntiforgery(e) {
  const hits = [];
  for (const a of e.added || []) {
    if (!/\[HttpPost\]|MapPost\s*\(/.test(String(a.text || ''))) continue;
    if (/ValidateAntiForgeryToken|AntiForgery/.test(janela(e.newText, a.line, 12))) continue;
    hits.push({ file: e.path, line: a.line, pattern: 'endpoint POST sem antiforgery' });
  }
  return hits;
}

// ---------------------------------------------------------------- G19 manifest-mobile
export const g19ManifestMobile = gateDeLinha({
  id: 'pokayoke-g19', nome: 'componente/backup/cleartext exposto no manifest',
  padroes: {
    '*': /(android:allowBackup="true"|android:exported="true"|android:usesCleartextTraffic="true")/,
  },
  alvo: (e) => e.path.endsWith('AndroidManifest.xml'),
  step2: (dados) => {
    if (dados.linha.includes('exported')) {
      return janela(dados.texto, dados.num, 4).includes('<intent-filter');
    }
    if (dados.linha.includes('allowBackup')) {
      return dados.texto.includes('fullBackupContent') || dados.texto.includes('dataExtractionRules');
    }
    return dados.texto.includes('networkSecurityConfig');
  },
});

// ---------------------------------------------------------------- G20 webview-bridge
export const g20WebviewBridge = gateDeLinha({
  id: 'pokayoke-g20', nome: 'ponte JS/WebView sem allowlist de origem',
  padroes: {
    dart: /(addJavaScriptChannel|javascriptMode\s*:\s*JavascriptMode\.unrestricted)/,
    javascript: /(addJavascriptInterface\s*\(|\.postMessage\s*\()/,
  },
  lang: langEfetiva,
  alvo: (e) => ehCodigo(e),
  preprocess: (linha, e) => semComentario(linha, langEfetiva(e.path), e.path),
  step2: (dados) => janela(dados.texto, dados.num, 6).match(/origin\s*===|allowedHosts|allowedDomains|originWhitelist|setJavaScriptEnabled\(\s*false\s*\)/) !== null,
});

/** Todos os gates de código de um arquivo (caminho unitário e em lote do tier rápido). */
export function pokayokeCodigoGates(e, opts) {
  const o = opts || {};
  return [
    ...g10SqlConcat(e, o), ...g11CommandExec(e, o), ...g12UnsafeDeserialization(e, o),
    ...g13DebugSurface(e, o), ...g14TlsBypass(e, o), ...g15LogRaw(e, o), ...g16StoragePlain(e, o),
    ...g17UnsafeRender(e, o), ...g18Antiforgery(e, o), ...g19ManifestMobile(e, o), ...g20WebviewBridge(e, o),
  ];
}
