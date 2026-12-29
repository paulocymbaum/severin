// Catálogo de mensagens do harness em três idiomas (en = default, pt-BR, es). A fonte do idioma, em
// ordem: HARNESS_LOCALE (override explícito, p/ testes e sessões pontuais) → perfil do hospedeiro
// (locale) → 'en'. Chave ausente no catálogo escolhido cai no catálogo EN (referência); chave
// ausente nos dois = erro, pois o gate de paridade impede catálogos que divergem.
// Resolução LAZY (memoizada no primeiro uso, ver estadoCatalogo()): o idioma efetivo é o do
// primeiro CONSUMO — pins de teste funcionam em qualquer ordem de import (review 2026-12-19).
// `idioma()` devolve a instrução que os hooks injetam nos PROMPTS do agente — ao mudar o idioma,
// toda saída voltada a agente pede que ele responda no idioma correto.
import fs from 'node:fs';
import path from 'node:path';
import { QUALITY_DIR } from './util.mjs';
import { PROFILE } from './profile.mjs';

/** Idiomas suportados e a normalização de variantes (en-US → en, pt → pt-BR, es-419 → es). */
export const IDIOMAS = ['en', 'pt-BR', 'es'];
const NORMALIZACAO = { 'en-us': 'en', 'en_gb': 'en', 'en-us-posix': 'en', pt: 'pt-BR', 'pt-br': 'pt-BR', 'es-419': 'es', 'es-es': 'es' };

export function normalizarLocale(locale) {
  const l = String(locale ?? '').trim();
  if (!l) return null;
  const direto = IDIOMAS.find((i) => i.toLowerCase() === l.toLowerCase());
  if (direto) return direto;
  return NORMALIZACAO[l.toLowerCase()] ?? null;
}

/** O idioma efetivo: HARNESS_LOCALE vence, depois o perfil, depois en (default do harness). */
export function idiomaAtual() {
  return normalizarLocale(process.env.HARNESS_LOCALE) || normalizarLocale(PROFILE.locale) || 'en';
}

/** Estado do catálogo resolvido LAZY (memoizado no primeiro uso): o locale efetivo é o do PRIMEIRO
 *  CONSUMO (t/fmtNumber/statusLabel), não o do primeiro import — assim os pins de teste
 *  (quality/test/locale-ptbr.mjs) funcionam em qualquer ordem de import (review 2026-12-19). */
let estado = null;
export let catalog; // live binding: atribuído na primeira resolução (consumidores leem depois, em runtime)

export function estadoCatalogo() {
  if (estado) return estado;
  const locale = idiomaAtual();
  const { escolhido, referencia } = loadCatalog(locale);
  estado = {
    locale,
    escolhido,
    referencia,
    nf: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
  };
  catalog = escolhido;
  return estado;
}

/** Catálogo do idioma; chave ausente cai no catálogo EN (referência). Catálogo EN ausente = erro real. */
function loadCatalog(locale) {
  const carrega = (arquivo) => JSON.parse(fs.readFileSync(path.join(QUALITY_DIR, `messages.${arquivo}.json`), 'utf8'));
  const escolhido = carrega(locale);
  const referencia = locale === 'en' ? escolhido : carrega('en');
  return { escolhido, referencia };
}

const RAW_PARAMS = new Set(['line', 'hash', 'sha', 'code', 'seconds']);

export function fmtNumber(n) {
  return estadoCatalogo().nf.format(n);
}

export function fmtPercent(ratio) {
  const { locale, nf } = estadoCatalogo();
  return locale === 'en' ? `${nf.format(ratio * 100)}%` : `${nf.format(ratio * 100)} %`;
}

/** A mensagem `key` no catálogo escolhido; ausente, na referência EN; ausente nos dois = erro. */
function template(key) {
  const { escolhido, referencia } = estadoCatalogo();
  const busca = (cat) => {
    if (typeof cat[key] === 'string') return cat[key];
    const partes = key.split('.');
    if (partes.length !== 2) return undefined;
    const grupo = cat[partes[0]];
    return grupo ? grupo[partes[1]] : undefined;
  };
  const tpl = busca(escolhido);
  if (typeof tpl === 'string') return tpl;
  const doEn = busca(referencia);
  if (typeof doEn === 'string') return doEn;
  throw new Error(`Mensagem ausente no catálogo / Missing catalog message: ${key}`);
}

/** Formata a mensagem `key`. Números seguem o idioma, exceto parâmetros crus (linha, hash…). */
export function t(key, params = {}) {
  return template(key).replace(/\{(\w+)\}/g, (_, name) => {
    const v = params[name];
    if (v === undefined || v === null) return '—';
    if (typeof v === 'number' && !RAW_PARAMS.has(name)) return fmtNumber(v);
    return String(v);
  });
}

export const statusLabel = (s) => {
  const { escolhido, referencia } = estadoCatalogo();
  return escolhido.status[s] ?? referencia.status[s];
};
export const levelLabel = (l) => {
  const { escolhido, referencia } = estadoCatalogo();
  return escolhido.level[l] ?? referencia.level[l];
};
export const tierLabel = (tier) => {
  const { escolhido, referencia } = estadoCatalogo();
  return escolhido.tier[tier] ?? referencia.tier[tier];
};

/** A instrução de idioma que os hooks injetam nos prompts do agente (traduzida no catálogo). */
export function idioma() {
  return template('idioma.instrucao');
}
