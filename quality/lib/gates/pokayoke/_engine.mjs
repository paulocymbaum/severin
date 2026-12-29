// Motor compartilhado dos gates poka-yoke (G10–G35 — docs/pokayoke-gates.md).
// Regras do livro (§2 do doc): R1 dois passos (linha → contexto), R2 escopo por perfil
// (generatedGlobs/testGlobs), R3 exceção auditável `pokayoke-allow` com prazo, R4 âncora
// de taint (literal isento), R5 whitelist por gate no perfil, R7 veredito em dois níveis
// (BLOCK com FP ≤ 5% medido; senão MEDIDA), R9 baseline (todo gate nasce em MEDIDA).
// Status de saída: fail = BLOCK · warn = MEDIDA (não bloqueia, nunca silêncio) ·
// pass = sem ocorrência (ou exceção válida) · skip = não auditado (motivo na linha).
import fs from 'node:fs';
import path from 'node:path';
import { result } from '../../report.mjs';
import { PROFILE } from '../../profile.mjs';
import { matchAny } from '../../glob.mjs';
import { ehSemeadoPeloHarness, isGenerated, isTest, languageOf } from '../../layers.mjs';
import { blocosPorLinha, cortarComentario } from '../../sanitize.mjs';
import { repoRoot } from '../../util.mjs';

/** Config `pokayoke` do perfil; hosts sem o campo rodam tudo em MEDIDA (compatibilidade gradual). */
export function pokayokeCfg(sobrepor) {
  const base = PROFILE.pokayoke || {};
  return sobrepor ? Object.assign({}, base, sobrepor) : base;
}

function hojeDe(hoje) {
  return hoje ? String(hoje) : new Date().toISOString().slice(0, 10);
}

/** R3 — exceção { gate, globs?, motivo, ate }: expirada não vale mais e vira alerta separado. */
export function allowDe(cfg, gate, arquivo, hoje) {
  for (const a of cfg.allow || []) {
    if (a.gate !== gate) continue;
    if (a.globs && !matchAny(arquivo, a.globs)) continue;
    if (a.ate && String(a.ate) < hojeDe(hoje)) return { permitido: false, expirada: a };
    return { permitido: true, expirada: null, motivo: a.motivo || '' };
  }
  return { permitido: false, expirada: null };
}

/** R5 — whitelist por gate: lista de regex no perfil (`pokayoke.safe.<gate>`). */
export function safeBate(cfg, gate, texto) {
  const lista = (cfg.safe || {})[gate] || [];
  return lista.some((re) => new RegExp(re).test(texto));
}

/** R1/R8 — contexto do passo 2: texto ao redor da linha (1-based). */
export function janela(texto, linhaNum, n) {
  const tamanho = n || 3;
  if (texto == null) return '';
  const linhas = String(texto).split('\n');
  const i = Math.max(0, Math.min(linhas.length, linhaNum || 1) - 1);
  return linhas.slice(Math.max(0, i - tamanho), i + tamanho + 1).join('\n');
}

/** Fora de escopo por entrada (comum aos gates de config/deps/negativo): deletado, sem texto,
 *  gerado ou teste. Os gates de código (`gateDeLinha`) acrescentam a autorreferência e o alvo. */
export const foraDeEscopoComum = (e) => e.status === 'D' || e.newText == null || isGenerated(e.path) || isTest(e.path);

/** Parte do veredito quando existe exceção: expirada vira alerta; válida vira pass com motivo.
 *  `arquivo` (quando o gate audita arquivo a arquivo) vira a localização da linha no relatório. */
function resultadosDeAllow(gate, allow, arquivo) {
  const out = [];
  if (allow && allow.expirada) {
    out.push(result(gate, 'warn', 'pokayoke.allowExpired', { gate, ate: allow.expirada.ate || '', file: arquivo }));
  }
  if (allow && allow.permitido) out.push(result(gate, 'pass', 'pokayoke.allowOk', { gate, allow: allow.motivo, file: arquivo }));
  return out;
}

/** Parte do veredito para os hits: BLOCK fail / MEDIDA warn (cap 3 como no G1). O pass cita o
 *  arquivo auditado (`arquivo`) — gates por linha rodam N vezes com o MESMO id, e sem o caminho
 *  o relatório vira uma pilha de linhas idênticas impossíveis de distinguir (feedback do dono,
 *  2026-12-27). Gates agregados (varredura de escopo inteiro) não passam arquivo e continuam
 *  com a linha genérica. */
function resultadosDeHits(gate, hits, pattern, cfg, arquivo) {
  if (!hits.length) return [result(gate, 'pass', 'pokayoke.pass', { gate, file: arquivo })];
  const block = (cfg.block || []).includes(gate);
  const status = block ? 'fail' : 'warn';
  const key = block ? 'pokayoke.fail' : 'pokayoke.medida';
  if (!block) registraMedida(gate, hits);
  const out = [];
  for (const h of hits.slice(0, 3)) {
    out.push(result(gate, status, key, { gate, pattern: h.pattern || pattern, file: h.file, line: h.line, count: hits.length }));
  }
  return out;
}

// --- baseline MEDIDA (R9): todo hit em MEDIDA é gravado em quality/.state/pokayoke/<gate>.json
// para a promoção a BLOCK ser decidida com evidência de runs reais (scripts/pokayoke-precision --status).
// Ativo só pelo wiring real (index.mjs) — testes e corpus não gravam.
let registroAtivo = false;
let diretorioRegistro = null; // teste injeta um diretório próprio; o host grava em quality/.state
const TETO_REGISTRO = 200;

export function ativaRegistro(ativo, diretorio) {
  registroAtivo = !!ativo;
  diretorioRegistro = diretorio || null;
}

function baselineAtual(arquivo, gate) {
  if (!fs.existsSync(arquivo)) return { gate, total: 0, ocorrencias: [] };
  return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
}

const ocorrenciaDe = (h, quando) => ({ file: h.file, line: h.line == null ? null : h.line, pattern: h.pattern || '', quando });

/** Grava os hits de MEDIDA no baseline. Sob o node:test só grava em diretório INJETADO: o baseline do
 *  host é evidência de runs reais (R9) — fixtures de teste não podem decidir uma promoção a BLOCK. */
function registraMedida(gate, hits) {
  if (!registroAtivo || !hits.length) return;
  if (!diretorioRegistro && process.env.NODE_TEST_CONTEXT) return;
  try {
    const dir = diretorioRegistro || path.join(repoRoot(), 'quality', '.state', 'pokayoke');
    fs.mkdirSync(dir, { recursive: true });
    const arquivo = path.join(dir, `${gate}.json`);
    const atual = baselineAtual(arquivo, gate);
    const quando = new Date().toISOString();
    for (const h of hits.slice(0, TETO_REGISTRO)) atual.ocorrencias.push(ocorrenciaDe(h, quando));
    atual.total += hits.length;
    atual.ocorrencias = atual.ocorrencias.slice(-TETO_REGISTRO);
    fs.writeFileSync(arquivo, `${JSON.stringify(atual, null, 2)}\n`);
  } catch (erro) {
    // O registro nunca derruba o veredito, mas também nunca falha em silêncio: a falha vai para stderr.
    process.stderr.write(`[pokayoke] baseline de ${gate} NÃO gravado: ${erro && erro.message ? erro.message : erro}\n`);
  }
}

/** Veredito comum — campos lidos: { gate, hits, pattern, cfg, na, allow, arquivo }: na ⇒ skip;
 *  exceção válida ⇒ pass com o motivo; hits ⇒ BLOCK/MEDIDA (+ baseline em MEDIDA); vazio ⇒ pass.
 *  `arquivo` é opcional e opcionalmente vira a localização (`arquivo:linha`) da linha do relatório. */
export function julga(dados) {
  const gate = dados.gate;
  const arquivo = dados.arquivo;
  if (dados.na) return [result(gate, 'skip', 'pokayoke.na', { gate, motivo: dados.na, file: arquivo })];
  const comAllow = resultadosDeAllow(gate, dados.allow, arquivo);
  if (comAllow.length && dados.allow && dados.allow.permitido) return comAllow;
  return comAllow.concat(resultadosDeHits(gate, dados.hits || [], dados.pattern || '', dados.cfg || {}, arquivo));
}

/** Padrão efetivo do gate: função (lang) ⇒ regex, regex única ou mapa {lang|'*': regex}. */
function padraoDe(def, e) {
  const lang = linguagemDe(def, e);
  const p = def.padroes;
  if (typeof p === 'function') return p(lang);
  if (p instanceof RegExp) return p;
  if (p && typeof p === 'object') return p[lang || '*'] || p['*'] || null;
  return null;
}

/** Passo 1: linhas adicionadas × padrão; passo 2 (`def.step2`) isenta por contexto (R1/R4/R8). */
function linguagemDe(def, e) {
  return (def.lang ? def.lang(e.path) : null) || languageOf(e.path);
}

/** Passos 1 e 2 de UMA linha adicionada: { file, line, pattern } quando há hit, null senão. */
function hitDaLinha(def, e, cfg, ctx, a) {
  const dentro = ctx.blocos.get(a.line) === true;
  const bruta = dentro ? cortarComentario(String(a.text || ''), ctx.lang, e.path, true).codigo : String(a.text || '');
  const linha = def.preprocess ? def.preprocess(bruta, e) : bruta;
  if (!ctx.padrao.test(linha)) return null;
  if (def.step2 && def.step2({ e, linha, bruta, texto: e.newText, cfg, num: a.line })) return null;
  return { file: e.path, line: a.line, pattern: def.nome };
}

function varreLinhas(def, e, cfg) {
  const padrao = padraoDe(def, e);
  if (!padrao) return [];
  const lang = linguagemDe(def, e);
  const blocos = blocosPorLinha(e.newText, lang, e.path); // linha dentro de comentário de bloco ≠ código
  const hits = [];
  for (const a of e.added || []) {
    const hit = hitDaLinha(def, e, cfg, { lang, blocos, padrao }, a);
    if (hit) hits.push(hit);
  }
  return hits;
}

/** Autorreferência estrutural (R2-complemento): o material do PRÓPRIO harness que o init semeou no
 *  hospedeiro (manifesto quality/semeadura.json → ehSemeadoPeloHarness). No repositório do harness, que
 *  não tem manifesto, vale o fallback DO_HARNESS (motor + bin) para manter o dogfooding. Esses diretórios
 *  carregam os padrões como texto e comandos legítimos de execução (run/spawn) e não são código
 *  do hospedeiro. NADA mais é isento por caminho: `bin/` do hospedeiro (bin/www, bin/deploy,
 *  bin/*.js) é código dele e é auditado. */
const DO_HARNESS = /^(quality\/(lib|hooks|agents)\/|bin\/chiros-swe-loop-harness\.mjs$)/;

/** Fora de escopo: deletado, sem texto, gerado, teste (salvo inclusão explícita) ou sem alvo. */
function foraDeEscopo(def, e, opts) {
  if (e.status === 'D' || e.newText == null) return true;
  if (opts.skipEscopo) return false;
  if (DO_HARNESS.test(e.path) || ehSemeadoPeloHarness(e.path)) return true;
  if (isGenerated(e.path)) return true;
  if (def.incluiTeste !== true && isTest(e.path)) return true;
  return !!(def.alvo && !def.alvo(e));
}

/** Fábrica de gate por linha. `opts`: { cfg (override p/ teste), hoje, skipEscopo (corpus). */
export function gateDeLinha(def) {
  return function gate(e, opts) {
    const o = opts || {};
    const cfg = pokayokeCfg(o.cfg);
    const na = def.na ? def.na(e, cfg) : null;
    if (na) return julga({ gate: def.id, hits: [], cfg, na, arquivo: e.path });
    if (foraDeEscopo(def, e, o)) return [];
    const allow = allowDe(cfg, def.id, e.path, o.hoje);
    if (allow.permitido) return julga({ gate: def.id, hits: [], cfg, allow, arquivo: e.path });
    const hits = varreLinhas(def, e, cfg);
    return julga({ gate: def.id, hits, pattern: def.nome, cfg, allow, arquivo: e.path });
  };
}
