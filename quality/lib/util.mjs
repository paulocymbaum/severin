import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv, isLimited } from './limits.mjs';
import { dirDeEstado } from './estado.mjs';

export const QUALITY_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Raiz do repositório avaliado. QUALITY_ROOT permite apontar para um repo de teste. */
export function repoRoot() {
  return process.env.QUALITY_ROOT || path.dirname(QUALITY_DIR);
}

/** O diretório de estado do harness — delega ao módulo folha (estado.mjs), a fonte única do caminho. */
export function stateDir() {
  return dirDeEstado(process.env);
}

export function loadConfig(name) {
  return JSON.parse(fs.readFileSync(path.join(QUALITY_DIR, 'config', `${name}.json`), 'utf8'));
}

/** Teto (MB) da saída de um filho lida em memória; QUALITY_MAX_BUFFER_MB sobrescreve (para reproduzir o limite em teste). */
function maxBufferMb() {
  const pedido = Number(process.env.QUALITY_MAX_BUFFER_MB);
  if (Number.isFinite(pedido) && pedido > 0) return pedido;
  return isLimited() ? 64 : 256;
}

/** Executa um processo sem shell. Nunca lança: devolve code/stdout/stderr e flags de erro. */
export function run(cmd, args = [], { cwd = repoRoot(), input, timeoutMs = 60_000, env } = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    input,
    encoding: 'utf8',
    timeout: timeoutMs,
    // Com limites ligados o buffer em memória cai de 256 MB para 64 MB; saída maior reprova o passo.
    // Estourado, o Node mata o filho e o stdout vem TRUNCADO: quem lê dado decide com bufferExceeded.
    maxBuffer: maxBufferMb() * 1024 * 1024,
    env: { ...process.env, ...childEnv(), ...env },
  });
  const erro = res.error || {};
  return {
    code: res.status,
    signal: res.signal ?? null,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    // ENOBUFS (saída acima do maxBuffer) mata o filho com SIGTERM: não é timeout, é falha do passo.
    bufferExceeded: erro.code === 'ENOBUFS',
    timedOut: erro.code !== 'ENOBUFS' && (erro.code === 'ETIMEDOUT' || (res.signal === 'SIGTERM' && res.status === null)),
    missing: erro.code === 'ENOENT',
  };
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** Caminho relativo à raiz, ou null se estiver fora do repositório. */
export function relToRoot(file, root = repoRoot()) {
  if (!file) return null;
  const abs = path.isAbsolute(file) ? file : path.join(root, file);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return toPosix(rel);
}

export function countNonBlank(text) {
  if (!text) return 0;
  let n = 0;
  for (const line of text.split('\n')) if (line.trim()) n++;
  return n;
}

export function countMatches(text, regex) {
  if (!text) return 0;
  const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  return (text.match(re) || []).length;
}

/** Distância de edição (Levenshtein) entre dois textos, em duas linhas de memória. Usado pelo gate
 *  `grafia`: um token a ≤ 2 edições de um termo protegido do perfil é typo dele. */
export function distanciaDeEdicao(a, b) {
  const x = String(a);
  const y = String(b);
  let anterior = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const atual = [i];
    for (let j = 1; j <= y.length; j++) {
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    anterior = atual;
  }
  return anterior[y.length];
}

/** Comparador ÚNICO de versões do núcleo (pin de engine G32, plano de ferramentas): `versao` é
 *  estritamente menor que `minimo` comparando segmentos numéricos; sufixo `-`/`+` é ignorado;
 *  segmento não numérico (NaN, "latest", "v17") conta como ABAIXO do mínimo — versão ilegível
 *  nunca satisfaz um requisito. Havia duas cópias com semântica oposta para NaN. */
export function versaoMenor(versao, minimo) {
  const segmentos = (v) => String(v).split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10));
  const a = segmentos(versao);
  const b = segmentos(minimo);
  if (a.some((n) => Number.isNaN(n))) return true;
  if (b.some((n) => Number.isNaN(n))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x < y) return true;
    if (x > y) return false;
  }
  return false;
}

/** É diretório? Item ilegível (stat falhou) é tratado como arquivo e some na leitura de quem consome. */
function ehDiretorio(fsLike, p) {
  try { return fsLike.statSync(p).isDirectory(); } catch { return false; }
}

/** Caminhos relativos dos arquivos sob `raiz` (caminhada ÚNICA do núcleo). `pularNomes` casa o
 *  nome de cada item; `pularCaminhos` são caminhos relativos exatos (ex.: quality/examples) —
 *  as três caminhadas manuais do plano de ferramentas, do G33 e do G34 viraram esta.
 *  `fsLike` injetável (testes); pasta ilegível é pulada; profundidade e total têm teto. */
export function listarArquivos(raiz, opts) {
  const o = opts || {};
  const fsLike = o.fs || fs;
  const pularNomes = o.pularNomes || /(node_modules|\.git$)/;
  const pularCaminhos = o.pularCaminhos || [];
  const teto = o.teto == null ? Infinity : o.teto;
  const maxProf = o.maxProfundidade == null ? 8 : o.maxProfundidade;
  const out = [];
  const andar = (dir, rel, prof) => {
    if (out.length >= teto || prof > maxProf) return;
    let nomes = [];
    try { nomes = fsLike.readdirSync(dir); } catch { return; }
    for (const nome of nomes) {
      if (out.length >= teto) return;
      const cheio = path.join(dir, nome);
      const relCheio = rel ? `${rel}/${nome}` : nome;
      if (pularNomes.test(nome) || pularCaminhos.includes(relCheio)) continue;
      if (ehDiretorio(fsLike, cheio)) andar(cheio, relCheio, prof + 1);
      else out.push(relCheio);
    }
  };
  andar(raiz, '', 0);
  return out;
}

export const LEVELS = ['baixo', 'medio', 'alto', 'critico'];
export const TIERS = ['rapido', 'rotina', 'completo'];

export function maxLevel(a, b) {
  return LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b;
}
