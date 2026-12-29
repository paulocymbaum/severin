import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, loadConfig } from './util.mjs';
import { hashDe, loadCache, prioriza, saveCache } from './cache.mjs';
import { stripLiterals } from './sanitize.mjs';
import { timeFactor } from './limits.mjs';

/** Procura um executável no PATH sem executá-lo (rápido e sem efeitos colaterais). */
export function which(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, name);
    try {
      fs.accessSync(p, fs.constants.X_OK);
      if (fs.statSync(p).isFile()) return p;
    } catch { /* continua */ }
  }
  return null;
}

let lizardCmd;
let lizardVer;

/** Versão EXATA do lizard (config/tools.json): a métrica do ratchet não pode mudar com o dia. */
export function lizardSpec() {
  return process.env.QUALITY_LIZARD_SPEC || loadConfig('tools').lizard;
}

/** Lizard pelo uv (cache local, sem rede), sempre na versão fixada. */
export const comandoUvxDoLizard = () => ['uvx', '--offline', lizardSpec()];

/** lizard instalado, ou via `uvx --offline` (cache local, sem rede). null se indisponível. */
export function lizardCommand() {
  if (lizardCmd !== undefined) return lizardCmd;
  if (process.env.QUALITY_NO_LIZARD === '1') return (lizardCmd = null);
  const local = which('lizard') ? run('lizard', ['--version'], { timeoutMs: 10_000 }) : null;
  if (local && local.code === 0) {
    lizardVer = local.stdout.trim();
    return (lizardCmd = ['lizard']);
  }
  const viaUvx = which('uvx') ? run('uvx', [...comandoUvxDoLizard().slice(1), '--version'], { timeoutMs: 20_000 }) : null;
  if (viaUvx && viaUvx.code === 0) {
    lizardVer = viaUvx.stdout.trim();
    return (lizardCmd = comandoUvxDoLizard());
  }
  return (lizardCmd = null);
}

/**
 * Versão do lizard em uso (ex.: `lizard 1.17.10`): faz parte da assinatura do cache de métricas.
 * Descobre o comando antes (ele é quem lê a versão) — senão a 1ª medição de um processo assinaria
 * o cache sem versão e a 2ª com versão, e nunca haveria hit.
 */
export function lizardVersao() {
  if (!lizardCommand()) return '';
  return lizardVer ?? '';
}

/** Põe no cache do uv a versão FIXADA do lizard (usado no SessionStart, com rede). */
export function warmLizard() {
  if (which('lizard') || !which('uvx')) return;
  run('uvx', [lizardSpec(), '--version'], { timeoutMs: 60_000 });
  lizardCmd = undefined;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Métricas por função via lizard (CSV com -Ehalstead): nloc, ccn, tokens, params, length, location,
 * file, function, long_name, start, end, volume, difficulty, effort. O lizard roda UMA vez por
 * árvore, sempre com Halstead: as 11 primeiras colunas são idênticas às do modo sem -E (medido:
 * mesmo número de linhas, colunas 1–11 iguais), então cc e halstead saem da mesma medição —
 * `semHalstead` faz a projeção para quem só quer cc.
 */
function parseLizardEntry(f) {
  return {
    nloc: Number(f[0]), ccn: Number(f[1]), params: Number(f[3]),
    file: f[6], name: f[7], longName: f[8], start: Number(f[9]), end: Number(f[10]),
    hVolume: Number(f[11]), hDifficulty: Number(f[12]),
  };
}

/** Timeout de uma medição por texto; QUALITY_LIZARD_TIMEOUT_MS ajusta (máquina lenta ou teste). Escala com os limites. */
const textTimeoutMs = () => (Number(process.env.QUALITY_LIZARD_TIMEOUT_MS) || 30_000) * timeFactor();

function lizardFunctions(files, { cwd, timeoutMs = 120_000 * timeFactor() } = {}) {
  const cmd = lizardCommand();
  if (!cmd) return null;
  const out = [];
  for (let i = 0; i < files.length; i += 400) {
    const chunk = files.slice(i, i + 400);
    const r = run(cmd[0], [...cmd.slice(1), '--csv', '-Ehalstead', ...chunk], { cwd, timeoutMs });
    if (r.timedOut) return null;
    for (const line of r.stdout.split('\n')) {
      if (!line.trim()) continue;
      const f = parseCsvLine(line);
      if (f.length < 14 || Number.isNaN(Number(f[1]))) continue;
      out.push(parseLizardEntry(f));
    }
  }
  return out;
}

/**
 * Escolhe, por arquivo, entre a análise do texto original e a do texto sanitizado.
 * Quando um parse quebra (aspas em regex, JSX…), funções se fundem: fica a versão que separa
 * mais funções e, no empate, a sanitizada. Determinístico.
 */
function pickPerFile(raw, sanitized) {
  const group = (fns) => {
    const m = new Map();
    for (const f of fns ?? []) { if (!m.has(f.file)) m.set(f.file, []); m.get(f.file).push(f); }
    return m;
  };
  const a = group(raw);
  const b = group(sanitized);
  const out = [];
  for (const file of new Set([...a.keys(), ...b.keys()])) {
    const r = a.get(file) ?? [];
    const s = b.get(file) ?? [];
    out.push(...(r.length > s.length ? r : s));
  }
  return out;
}

function writeTree(dir, files, contentOf) {
  for (const f of files) {
    const text = contentOf(f);
    if (text == null) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
}

function lizardBoth(files, contentOf, languageOf, timeoutMs) {
  const rawDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qliz-raw-'));
  const sanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qliz-san-'));
  try {
    writeTree(rawDir, files, contentOf);
    writeTree(sanDir, files, (f) => stripLiterals(contentOf(f), languageOf(f)));
    const raw = lizardFunctions(files, { cwd: rawDir, timeoutMs });
    const san = lizardFunctions(files, { cwd: sanDir, timeoutMs });
    if (raw == null || san == null) return raw ?? san;
    return pickPerFile(raw, san);
  } finally {
    fs.rmSync(rawDir, { recursive: true, force: true });
    fs.rmSync(sanDir, { recursive: true, force: true });
  }
}

/**
 * Medição de UM texto (gates por arquivo do nível rápido) pelo cache do lizard: um texto já medido
 * por um gate é reusado pelos demais e pela próxima rodada — mesmo texto, mesmo lizard, zero spawns.
 * Devolve a medição COMPLETA (cc + halstead); [] para texto nulo; null quando o lizard não mediu
 * (o gate avisa lizard.unmeasured) — null nunca entra no cache.
 */
function textoMedido(text, ext, lang) {
  if (text == null) return [];
  const cache = new CacheLizard();
  const k = cache.chave(lang, text, ext);
  const emCache = cache.pegaChave(k);
  if (emCache) return emCache;
  const medido = lizardBoth([`src${ext}`], () => text, () => lang, textTimeoutMs());
  if (medido == null) return null;
  cache.poem(k, medido);
  adiaGravacao(); // fica em memória; vai ao disco uma vez, no fim do processo (ou no próximo lizardBatch)
  return medido;
}

/** Métricas por função de um texto, sem as colunas Halstead (null = lizard não mediu). */
export function lizardOnText(text, ext, lang) {
  const medido = textoMedido(text, ext, lang);
  return medido == null ? null : semHalstead(medido);
}

/** Mesmas funções sem as colunas Halstead — a forma exata que o modo cc sempre devolveu. */
function semHalstead(fns) {
  return fns.map((f) => ({
    nloc: f.nloc, ccn: f.ccn, params: f.params, file: f.file, name: f.name, longName: f.longName, start: f.start, end: f.end,
  }));
}

// Entradas já carregadas NESTE processo: os gates por arquivo consultam o cache várias vezes por
// rodada, e reler/parsear o arquivo a cada consulta custaria mais do que se ganha. A chave é o
// conteúdo, então compartilhar entre instâncias só evita trabalho — nunca muda um resultado.
let entradasEmMemoria = null;
let assinaturaEmMemoria = null;
let gravacaoPendente = false;
let saidaRegistrada = false;

/** Grava o que só está em memória: UMA vez por processo (no exit), não uma por texto medido. */
function gravaSePendente() {
  if (!gravacaoPendente || entradasEmMemoria == null || assinaturaEmMemoria == null) return;
  gravacaoPendente = false;
  saveCache(LIZARD_CACHE, assinaturaEmMemoria, entradasEmMemoria);
}

/** Anota que há medição só em memória e garante a gravação no fim do processo. */
function adiaGravacao() {
  gravacaoPendente = true;
  if (saidaRegistrada) return;
  saidaRegistrada = true;
  process.on('exit', gravaSePendente);
}

/**
 * Esquece o que este processo já carregou do cache do lizard. Grava antes o que estava pendente —
 * é o que aconteceria no fim de um processo de verdade, então quem chama (teste) simula a próxima
 * rodada encontrando em disco exatamente o que a rodada anterior mediu.
 */
export function zeraCacheLizard() {
  gravaSePendente();
  entradasEmMemoria = null;
  assinaturaEmMemoria = null;
}

const LIZARD_CACHE = 'lizard.cache.json';
const extensaoDe = (p) => p.slice(p.lastIndexOf('.'));

/** Só medição com números de verdade vai ao cache: o JSON transformaria NaN em null. */
const finitas = (fns) => fns.every((f) => [f.ccn, f.nloc, f.params, f.hVolume, f.hDifficulty].every(Number.isFinite));

/**
 * Cache das métricas do lizard: chave = idioma + md5 do texto + extensão — a MESMA nos gates por
 * arquivo (lizardOnText) e no lote (lizardBatch): o que um mediu, o outro reusa. A entrada é a
 * medição completa (cc + halstead), sob a assinatura `versão do lizard`: um texto, uma medição,
 * dois modos. Só entra medição não vazia e com números finitos — arquivo sem funções medidas
 * continua ausente do Map (lizard.unmeasured), igual sem cache.
 */
class CacheLizard {
  constructor() {
    this.sig = `lizard:${lizardVersao()}`;
    this.usadas = new Set();
    this.entries = assinaturaEmMemoria === this.sig && entradasEmMemoria ? entradasEmMemoria : null;
    if (this.entries == null) {
      this.entries = loadCache(LIZARD_CACHE, this.sig) ?? {};
      entradasEmMemoria = this.entries;
      assinaturaEmMemoria = this.sig;
    }
  }

  chave(lang, text, ext) {
    return `${lang}:${hashDe(text)}:${ext}`;
  }

  /** Entrada do cache por chave exata: as funções medidas (completas), ou null (miss). */
  pegaChave(k) {
    const fns = this.entries[k];
    if (!Array.isArray(fns)) return null;
    this.usadas.add(k);
    return fns;
  }

  /** Guarda UMA medição — só se não vazia (vazio continua unmeasured, igual sem cache). */
  poem(k, fns) {
    if (fns.length === 0 || !finitas(fns)) return;
    this.entries[k] = fns;
    this.usadas.add(k);
  }

  /** Divide o lote: o que já está no cache vai direto ao Map; o resto volta para medir. */
  separar(items, languageOf, porArquivo) {
    const pendentes = [];
    for (const item of items) {
      const fns = item.text == null ? null : this.pegaChave(this.chave(languageOf(item.path), item.text, extensaoDe(item.path)));
      if (fns) porArquivo.set(item.path, fns.map((f) => ({ ...f, file: item.path })));
      else pendentes.push(item);
    }
    return pendentes;
  }

  /** Guarda as medições do chunk (o `poem` descarta as vazias). */
  guardar(chunk, porArquivo, languageOf) {
    for (const item of chunk) {
      if (item.text == null) continue;
      this.poem(this.chave(languageOf(item.path), item.text, extensaoDe(item.path)), porArquivo.get(item.path) ?? []);
    }
  }

  /** Grava tudo o que está em memória — inclusive o que os gates por arquivo adiaram — e zera a pendência. */
  fecha() {
    saveCache(LIZARD_CACHE, this.sig, prioriza(this.entries, this.usadas));
    gravacaoPendente = false;
  }
}

/** Soma as funções medidas no Map path → funções[]. */
function acumular(porArquivo, funcoes) {
  for (const f of funcoes) {
    if (!porArquivo.has(f.file)) porArquivo.set(f.file, []);
    porArquivo.get(f.file).push(f);
  }
}

/** Mede, em chunks de 400, os itens que não estavam no cache e guarda as medições não vazias.
 *  Chunk que o lizard mediu de fato marca TODOS os seus arquivos: arquivo sem nenhuma função (vazio,
 *  só constantes) é "medido, zero funções" — não "não medido". O `medir` injetável devolve lista
 *  simples e continua significando "ausente do mapa = não medido" (contrato dos testes). */
function medirPendentes(pendentes, ctx) {
  for (let i = 0; i < pendentes.length; i += 400) {
    const chunk = pendentes.slice(i, i + 400);
    const medido = ctx.medir(chunk, ctx.languageOf, ctx.cmd);
    acumular(ctx.porArquivo, medido);
    for (const arquivo of (medido && medido.medidos) || []) if (!ctx.porArquivo.has(arquivo)) ctx.porArquivo.set(arquivo, []);
    ctx.cache.guardar(chunk, ctx.porArquivo, ctx.languageOf);
  }
}

/**
 * Métricas por função em LOTE — 1 spawn lizard raw + 1 sanitizado por chunk de 400 arquivos
 * (em vez de 2 por arquivo no lizardOnText). items: [{ path, text }] com os caminhos relativos
 * do repo; devolve Map path → funções[] (mesmos caminhos na saída). Chunk não medido fica fora
 * do Map (o chamador trata como lizard.unmeasured).
 * Texto já medido (mesmo md5, mesmo lizard) sai do cache e não volta ao lizard: re-rodar um nível,
 * ou medir como "antigo" o texto que era o "novo" da rodada anterior, custa só o que mudou.
 * `halstead` só escolhe a forma da saída — a medição é uma só (cc + halstead na mesma execução).
 * `medir` é injetável (teste): recebe (chunk, languageOf, cmd) e devolve funções[].
 */
export function lizardBatch(items, languageOf, opts = {}) {
  const { halstead = false, medir = lizardChunk } = opts;
  const cmd = lizardCommand();
  if (!cmd) return null;
  const cache = new CacheLizard();
  const porArquivo = new Map();
  const pendentes = cache.separar(items, languageOf, porArquivo);
  medirPendentes(pendentes, { porArquivo, cache, languageOf, medir, cmd });
  cache.fecha();
  return halstead ? porArquivo : new Map([...porArquivo].map(([p, fns]) => [p, semHalstead(fns)]));
}

/** 1 chunk = 1 spawn raw + 1 sanitizado; chunk não medido devolve lista vazia. */
function lizardChunk(chunk, languageOf, cmd) {
  const files = chunk.map((c) => c.path);
  const porPath = new Map(chunk.map((c) => [c.path, c.text]));
  const rawDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qliz-raw-'));
  const sanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qliz-san-'));
  try {
    writeTree(rawDir, files, (f) => porPath.get(f) ?? null);
    writeTree(sanDir, files, (f) => { const t = porPath.get(f); return t == null ? null : stripLiterals(t, languageOf(f)); });
    const raw = lizardFunctions(files, { cwd: rawDir, timeoutMs: 600_000 });
    const san = lizardFunctions(files, { cwd: sanDir, timeoutMs: 600_000 });
    if (raw == null && san == null) return [];
    return Object.assign(pickPerFile(raw, san), { medidos: files });
  } finally {
    fs.rmSync(rawDir, { recursive: true, force: true });
    fs.rmSync(sanDir, { recursive: true, force: true });
  }
}

/** Métricas por função de UM texto na forma completa: com as colunas Halstead (hVolume, hDifficulty). */
export function lizardHalsteadOnText(text, ext, lang) {
  return textoMedido(text, ext, lang);
}

/** Métricas por função de arquivos do repositório (mesmos caminhos relativos na saída). */
export function lizardOnFiles(root, files, languageOf, { halstead = false } = {}) {
  const read = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } };
  const fns = lizardBoth(files, read, languageOf, 600_000);
  return fns == null ? null : (halstead ? fns : semHalstead(fns));
}

export function toolInventory() {
  return {
    lizard: Boolean(lizardCommand()),
    dart: Boolean(which('dart')),
    flutter: Boolean(which('flutter')),
    dotnet: Boolean(which('dotnet')),
    pnpm: Boolean(which('pnpm')),
    uv: Boolean(which('uv')),
    docker: Boolean(which('docker')),
    firebase: Boolean(which('firebase')),
    'osv-scanner': Boolean(which('osv-scanner')),
  };
}
