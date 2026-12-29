import fs from 'node:fs';
import path from 'node:path';
import { stateDir, readJson, writeJson, TIERS } from './util.mjs';

const safe = (id) => String(id || 'sem-sessao').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
const sessionFile = (id) => path.join(stateDir(), 'sessions', `${safe(id)}.json`);
const evidenceFile = (hash) => path.join(stateDir(), 'evidence', `${hash}.json`);

export function loadSession(id) {
  return readJson(sessionFile(id), { touched: [], lastLevel: 'baixo', stopBlocks: {} });
}

export function saveSession(id, data) {
  return comLock(sessionFile(id), () => writeJson(sessionFile(id), { ...data, updatedAt: new Date().toISOString() }));
}

const LOCK_TTL_MS = 5_000;
const LOCK_ESPERA_MS = 2_000;

/** Sono síncrono curto entre tentativas de lock (Atomics.wait não rouba o evento de nada). */
const dorme = (ms) => {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* segue sem dormir */ }
};

/**
 * Read-modify-write sob lock exclusivo por arquivo (O_EXCL). Lock órfão é assumido na hora quando o pid
 * gravado nele já não existe (hook morto por timeout deixa lock para trás) ou, sem pid legível, quando o
 * mtime passou do TTL. Espera por LOCK_ESPERA_MS (8 filhos node bootando em paralelo precisam disso —
 * medido: contagem fixa de 3 tentativas perdeu update sob carga). Só depois do prazo, com o dono VIVO e
 * lento, grava sem lock — estado é melhor-effort e perder um tick é melhor que travar o hook.
 * Exportado para reuso (ex.: estado do loop em lib/loop.mjs via lib/loop CLI).
 */
export function comLock(file, fn, { timeoutMs = LOCK_ESPERA_MS } = {}) {
  const lock = `${file}.lock`;
  const inicio = Date.now();
  fs.mkdirSync(path.dirname(lock), { recursive: true }); // 1º uso: o dir pode não existir (sem ele, openSync daria ENOENT e o lock nunca valeria)
  for (;;) {
    let fd;
    try {
      fd = fs.openSync(lock, 'wx');
    } catch (err) {
      if (err.code !== 'EEXIST') return fn(); // falha alheia a lock: segue sem lock
      if (lockOrfao(lock)) { fs.rmSync(lock, { force: true }); continue; }
      if (Date.now() - inicio > timeoutMs) return fn(); // prazo estourado: fail-open documentado
      dorme(20);
      continue;
    }
    try { fs.writeFileSync(fd, String(process.pid)); } catch { /* conteúdo do lock é só diagnóstico */ }
    finally { fs.closeSync(fd); }
    try { return fn(); } finally { fs.rmSync(lock, { force: true }); }
  }
}

/** Situação do dono do lock pelo pid gravado nele: 'vivo', 'morto' ou 'desconhecido' (sem pid legível). */
function situacaoDoDono(lock) {
  let pid;
  try { pid = Number(fs.readFileSync(lock, 'utf8').trim()); } catch (err) { return err.code === 'ENOENT' ? 'morto' : 'desconhecido'; }
  if (!Number.isInteger(pid) || pid <= 0) return 'desconhecido';
  try { process.kill(pid, 0); return 'vivo'; } catch (err) { return err.code === 'EPERM' ? 'vivo' : 'morto'; }
}

/** Lock órfão: de dono morto, ou sem pid legível e mais velho que o TTL. */
function lockOrfao(lock) {
  const dono = situacaoDoDono(lock);
  if (dono === 'vivo') return false;
  if (dono === 'morto') return true;
  try { return Date.now() - fs.statSync(lock).mtimeMs > LOCK_TTL_MS; } catch { return true; } // lock sumiu
}

export function addTouched(id, relPath) {
  const file = sessionFile(id);
  return comLock(file, () => {
    const s = loadSession(id);
    if (!s.touched.includes(relPath)) s.touched.push(relPath);
    writeJson(file, { ...s, updatedAt: new Date().toISOString() });
    return s;
  });
}

/**
 * Registra uma execução de nível. `scope`: 'session' (arquivos da sessão),
 * 'worktree' (todo o diff contra o HEAD) ou 'base:<sha>' (diff contra uma base, p/ push/deploy).
 */
export function recordEvidence(hash, { tier, scope, status, counts, migration }) {
  const file = evidenceFile(hash);
  return comLock(file, () => {
    const data = readJson(file, { runs: [] });
    data.runs.push({ tier, scope, status, counts, ...(migration ? { migration } : {}), at: new Date().toISOString() });
    writeJson(file, data);
    return data;
  });
}

/**
 * Escopo cobre a necessidade? ('session' é o menor; 'worktree' cobre base:<sha>). Fonte única do
 * critério: `findEvidence` filtra por aqui, e é por ela que o auditor de prova
 * (`scripts/prova-dados.mjs`) chega a este teste — sem segunda implementação para driftar.
 */
const coversScope = (have, need) => {
  if (need === 'session') return true;
  if (need === 'worktree') return have === 'worktree' || have.startsWith('base:');
  return have === need;
};

/** Melhor evidência (nível ≥ minTier, escopo compatível). Devolve { pass, lastFail }. */
export function findEvidence(hash, { minTier, scope }) {
  const runs = readJson(evidenceFile(hash), { runs: [] }).runs
    .filter((r) => TIERS.indexOf(r.tier) >= TIERS.indexOf(minTier) && coversScope(r.scope, scope));
  const pass = runs.filter((r) => r.status === 'pass').at(-1) ?? null;
  const lastFail = runs.filter((r) => r.status === 'fail').at(-1) ?? null;
  return { pass, lastFail };
}

/** Apaga de `dir` os arquivos aceitos por `aceita` com mais de `maxAgeMs`. Melhor-esforço. */
function podarAntigos(dir, maxAgeMs, aceita) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return; }
  for (const f of files) {
    if (!aceita(f)) continue;
    const p = path.join(dir, f);
    try { if (Date.now() - fs.statSync(p).mtimeMs > maxAgeMs) fs.rmSync(p); } catch { /* ignora */ }
  }
}

/** Remove estado com mais de 7 dias: sessões, evidências e caches de desempenho (`*.cache.json`) parados;
 *  marcas do vigia com mais de 1 dia (só sobram quando o vigia também morreu antes de limpar). */
export function pruneState(maxAgeMs = 7 * 24 * 3600 * 1000) {
  const tudo = () => true;
  for (const sub of ['sessions', 'evidence', 'vigia']) podarAntigos(path.join(stateDir(), sub), sub === 'vigia' ? 24 * 3600 * 1000 : maxAgeMs, tudo);
  podarAntigos(stateDir(), maxAgeMs, (f) => f.endsWith('.cache.json'));
}
