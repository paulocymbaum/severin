// Esvazia o conteúdo de strings (e regex em JS/TS) preservando comentários, aspas e quebras de linha.
// Evita falsos positivos: o lizard confunde aspas dentro de regex, e marcadores de supressão
// escritos dentro de strings não são supressões reais.

const REGEX_PREV = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REGEX_KEYWORDS = /(?:^|[^\w$])(return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)\s*$/;

const OPTIONS = {
  javascript: { slashComments: true, regex: true, template: true },
  typescript: { slashComments: true, regex: true, template: true },
  tsx: { slashComments: true, regex: true, template: true, jsx: true },
  dart: { slashComments: true, triple: true, rawPrefix: true },
  csharp: { slashComments: true, verbatim: true },
  python: { hashComments: true, triple: true, rawPrefix: true },
};

const blank = (ch) => (ch === '\n' ? '\n' : ' ');

/** Comentário começando em i: devolve o índice final, ou -1. */
function commentEnd(text, i, o) {
  const c = text[i];
  const next = text[i + 1];
  const lineEnd = () => { const e = text.indexOf('\n', i); return e === -1 ? text.length : e; };
  if (o.slashComments && c === '/' && next === '/') return lineEnd();
  if (o.slashComments && c === '/' && next === '*') { const e = text.indexOf('*/', i + 2); return e === -1 ? text.length : e + 2; }
  if (o.hashComments && c === '#') return lineEnd();
  return -1;
}

// Em JSX, "/" depois de "<" fecha tag (</div>) e depois de "}" fecha elemento (<X a={b} />).
const JSX_NOT_REGEX = new Set(['<', '}']);

function looksLikeRegex(out, jsx) {
  let k = out.length - 1;
  while (k >= 0 && /\s/.test(out[k])) k--;
  if (k < 0) return true;
  if (jsx && JSX_NOT_REGEX.has(out[k])) return false;
  return REGEX_PREV.has(out[k]) || REGEX_KEYWORDS.test(out.slice(Math.max(0, k - 12), k + 1));
}

/** Regex literal a partir de i (que aponta para "/"). Devolve [texto esvaziado, novo índice]. */
function scanRegex(text, i) {
  let s = '/';
  let j = i + 1;
  let inClass = false;
  while (j < text.length && text[j] !== '\n') {
    const ch = text[j];
    if (ch === '\\') { s += '  '; j += 2; continue; }
    if (ch === '/' && !inClass) break;
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    s += ' ';
    j++;
  }
  if (text[j] === '/') { s += '/'; j++; }
  return [s, j];
}

/**
 * Par de caracteres consumido junto: sequência de escape, `${` que abre interpolação em template literal,
 * ou `""` dentro de string verbatim. Devolve o texto esvaziado e se o par abre interpolação; null fora desses casos.
 */
function parConsumido(text, j, kind) {
  const ch = text[j];
  const next = text[j + 1];
  if (ch === '\\' && kind.escapes) return { s: blank(ch) + blank(next ?? ''), abreInterpolacao: false };
  if (kind.template && ch === '$' && next === '{') return { s: '  ', abreInterpolacao: true };
  if (kind.verbatim && ch === '"' && next === '"') return { s: '  ', abreInterpolacao: false };
  return null;
}

/** `}` que fecha interpolação dentro de template literal. */
const fechaInterpolacao = (text, j, kind, depth) => kind.template && depth > 0 && text[j] === '}';

/**
 * Fim do conteúdo da string: delimitador de fechamento fora de interpolação, ou quebra de linha em string
 * de linha única (string não terminada: não contamina o resto do arquivo).
 */
const fimDaString = (text, j, kind, depth) => (depth === 0 && text.startsWith(kind.quote, j)) || (text[j] === '\n' && kind.singleLine);

/** Fim do conteúdo de uma string: devolve [texto esvaziado, índice do delimitador de fechamento]. */
function scanBody(text, j, kind) {
  let s = '';
  let depth = 0;
  for (;;) {
    const par = parConsumido(text, j, kind);
    if (par) {
      if (par.abreInterpolacao) depth++;
      s += par.s;
      j += 2;
      continue;
    }
    if (fechaInterpolacao(text, j, kind, depth)) { depth--; s += ' '; j++; continue; }
    if (j >= text.length || fimDaString(text, j, kind, depth)) break;
    s += blank(text[j]);
    j++;
  }
  return [s, j];
}

/** Abre string nesta posição? Aspas simples ou dupla sempre; crase só quando a linguagem tem template literal. */
const abreString = (c, o) => c === '"' || c === "'" || Boolean(o.template && c === '`');

/** Prefixo `r`/`R` de string bruta: vem logo antes da aspa e não faz parte de um identificador. */
function stringBruta(text, i) {
  return /[rR]/.test(text[i - 1] ?? '') && !/[\w$]/.test(text[i - 2] ?? '');
}

function stringKind(text, i, o) {
  const c = text[i];
  if (!abreString(c, o)) return null;
  const template = c === '`';
  const verbatim = Boolean(o.verbatim) && c === '"' && text[i - 1] === '@';
  const triple = Boolean(o.triple) && text[i + 1] === c && text[i + 2] === c;
  const raw = Boolean(o.rawPrefix) && stringBruta(text, i);
  return {
    quote: triple ? c.repeat(3) : c,
    escapes: !raw && !verbatim,
    template,
    verbatim,
    singleLine: !triple && !template,
  };
}

export function stripLiterals(text, lang) {
  const o = OPTIONS[lang];
  if (!o || text == null) return text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    const end = commentEnd(text, i, o);
    if (end !== -1) { out += text.slice(i, end); i = end; continue; }
    if (o.regex && text[i] === '/' && looksLikeRegex(out, o.jsx)) {
      const [s, j] = scanRegex(text, i);
      out += s;
      i = j;
      continue;
    }
    const kind = stringKind(text, i, o);
    if (kind) {
      const [body, j] = scanBody(text, i + kind.quote.length, kind);
      out += kind.quote + body;
      i = j;
      if (text.startsWith(kind.quote, i)) { out += kind.quote; i += kind.quote.length; }
      continue;
    }
    out += text[i];
    i++;
  }
  return out;
}

// ---------------------------------------------------------------- comentário de UMA linha

/** Linguagens de config/script (fora do stripLiterals): só comentário `#`. */
const OPS_HASH = { hashComments: true };
const ARQUIVO_HASH = /\.(ya?ml|toml|conf|ini|properties|cfg|sh|bash|zsh|py|rb)$/i;
const NOME_HASH = /(^|\/)(\.env[^/]*|Dockerfile|Makefile)$/;

/** Opções de comentário da entrada: pela linguagem, quando o stripLiterals a conhece; senão pela
 *  extensão/nome do arquivo (`#` em yaml/conf/env/shell…, `//` no resto). Antes `.conf`/`.env` com
 *  lang nula recebiam marcador `//` e um `# sslmode=disable` comentado reprova. */
const opcoesDe = (lang, path) => OPTIONS[lang] || (lang === 'shell' ? OPS_HASH : ARQUIVO_HASH.test(path || '') || NOME_HASH.test(path || '') ? OPS_HASH : { slashComments: true });

/** Corta o comentário de UMA linha fora de strings (escapes respeitados: `"it's // x"` é string
 *  inteira; comentário de bloco C sai do código). `dentro` = a linha começa dentro de um bloco
 *  aberto antes: só o código depois do fechamento sobra. Devolve { codigo, terminaEmBloco } — o
 *  estado alimenta a linha seguinte (código "apagado" em bloco comentado não é código: FP em BLOCK). */
/** Índice seguinte à string que abre em `i` (escapes pulados); string não fechada vai até o fim. */
function fimDaAspas(linha, i) {
  let j = i + 1;
  while (j < linha.length && linha[j] !== linha[i]) {
    if (linha[j] === '\\') j++;
    j++;
  }
  return Math.min(j + 1, linha.length);
}

/** Índice seguinte ao fechamento do bloco a partir de `de`; -1 se a linha termina ainda dentro. */
const fimDoBloco = (linha, de) => {
  const fim = linha.indexOf('*/', de);
  return fim === -1 ? -1 : fim + 2;
};

/** Abre string nesta posição? Aspas simples ou dupla sempre; crase só com template literal. */
const abreAspas = (c, o) => c === '"' || c === "'" || Boolean(o.template && c === '`');

/** Marcador de comentário de LINHA nesta posição, conforme a linguagem. */
const marcaDeLinha = (linha, i, o) => (o.slashComments && linha.startsWith('//', i)) || (o.hashComments && linha[i] === '#');

export function cortarComentario(linha, lang, path, dentro) {
  const o = opcoesDe(lang, path);
  let codigo = '';
  let i = dentro === true ? -1 : 0;
  while (i < linha.length) {
    const abriuBloco = i === -1 || (o.slashComments && linha.startsWith('/*', i));
    if (abriuBloco) {
      i = fimDoBloco(linha, i === -1 ? 0 : i + 2);
      if (i === -1) return { codigo, terminaEmBloco: true };
      continue;
    }
    if (marcaDeLinha(linha, i, o)) break;
    if (abreAspas(linha[i], o)) {
      const fim = fimDaAspas(linha, i);
      codigo += linha.slice(i, fim);
      i = fim;
      continue;
    }
    codigo += linha[i];
    i++;
  }
  return { codigo, terminaEmBloco: false };
}

/** Só o código de uma linha (comentário de linha e de bloco removidos, strings preservadas). */
export const semComentario = (linha, lang, path) => cortarComentario(linha, lang, path, false).codigo;

/** Estado de comentário de bloco C no INÍCIO de cada linha (1-based) de um texto: os gates por
 *  linha pulam o que é bloco multi-linha. */
export function blocosPorLinha(texto, lang, path) {
  const estados = new Map();
  let dentro = false;
  String(texto).split('\n').forEach((l, i) => {
    estados.set(i + 1, dentro);
    dentro = cortarComentario(l, lang, path, dentro).terminaEmBloco;
  });
  return estados;
}
