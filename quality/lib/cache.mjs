// Caches de DESEMPENHO em `quality/.state/*.cache.json`. Nunca mudam um veredito: só evitam repetir
// uma medição cujo resultado já é conhecido — quem decide continua decidindo fora daqui, a partir das
// métricas. Invariantes:
//   1. A chave é a assinatura do que foi medido (md5 do texto, `mtimeMs-size` do grafo, PATH do doctor).
//      Assinatura mudou = MISS automático: não há invalidação manual a esquecer.
//   2. Leitura falha (ausente, corrompido, assinatura diferente, formato errado) é miss: quem chama
//      mede de novo — fail-open, o mesmo padrão do estado de sessão.
//   3. Gravação é melhor-esforço e sem lock (tmp + rename): processos concorrentes no máximo perdem
//      entradas um do outro, o que custa um spawn a mais, nunca um resultado errado.
//   4. `QUALITY_NO_CACHE=1` desliga leitura e escrita; `pruneState` (lib/state.mjs) apaga caches parados.
// Usuários: `tools.lizardBatch` (métricas do lizard), `scripts/test-map.mjs` (símbolo → testes do
// grafo) e `bin/chiros-swe-loop-harness.mjs doctor` (probes das ferramentas, com validade de 1 h).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir, readJson } from './util.mjs';

/** Tetos por cache: entradas e bytes serializados. Acima disso saem as da frente (as menos usadas). */
const CACHE_MAX_ENTRADAS = 2000;
const CACHE_MAX_BYTES = 1.5 * 1024 * 1024;

const cacheDesligado = (env = process.env) => env.QUALITY_NO_CACHE === '1';

/** Assinatura curta e estável de um conteúdo (md5, 12 hex). */
export const hashDe = (texto) => createHash('md5').update(texto).digest('hex').slice(0, 12);

/** Assinatura de um arquivo no disco: `mtimeMs-size`. null quando ele não existe (o cache fica em miss). */
export function assinaturaArquivo(file) {
  try {
    const st = fs.statSync(file);
    return `${st.mtimeMs}-${st.size}`;
  } catch {
    return null;
  }
}

/** Lê `quality/.state/<nome>`: as entradas quando a assinatura bate; senão null (miss). */
export function loadCache(nome, sig, dir = stateDir()) {
  if (cacheDesligado() || sig == null) return null;
  const data = readJson(path.join(dir, nome), null);
  if (data == null || data.sig !== sig) return null;
  const entries = data.entries;
  if (entries == null || typeof entries !== 'object' || Array.isArray(entries)) return null;
  return entries;
}

/** Só as últimas `max` entradas, dentro do teto de bytes (sai o quartil mais antigo por passo). */
function dentroDoTeto(entries) {
  let chaves = Object.keys(entries).slice(-CACHE_MAX_ENTRADAS);
  while (chaves.length > 0) {
    const corte = Object.fromEntries(chaves.map((k) => [k, entries[k]]));
    if (JSON.stringify(corte).length <= CACHE_MAX_BYTES) return corte;
    chaves = chaves.slice(Math.ceil(chaves.length / 4));
  }
  return {};
}

/** Grava o cache inteiro com a sua assinatura, dentro dos tetos. Melhor-esforço: devolve se gravou. */
export function saveCache(nome, sig, entries, dir = stateDir()) {
  if (cacheDesligado() || sig == null) return false;
  const file = path.join(dir, nome);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ sig, entries: dentroDoTeto(entries), at: new Date().toISOString() }));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/** Mantém só as últimas `max` entradas (ordem de inserção; quem chama põe as usadas na frente). Puro. */
export function limita(entries, max) {
  const chaves = Object.keys(entries);
  if (chaves.length <= max) return entries;
  return Object.fromEntries(chaves.slice(chaves.length - max).map((k) => [k, entries[k]]));
}

/** Mesmas entradas com as `usadas` (Set de chaves) na frente: no limite, saem primeiro as que ninguém usou. Puro. */
export function prioriza(entries, usadas) {
  const frente = {};
  const tras = {};
  for (const [k, v] of Object.entries(entries)) {
    if (usadas.has(k)) frente[k] = v;
    else tras[k] = v;
  }
  return { ...frente, ...tras };
}

/** Entradas com carimbo `at` dentro da validade (cache com TTL, ex.: probes do doctor). Puro. */
export function vigentes(entries, ttlMs, agora = Date.now()) {
  const out = {};
  for (const [k, v] of Object.entries(entries == null ? {} : entries)) {
    if (v == null || typeof v.ok !== 'boolean') continue;
    if (agora - Date.parse(v.at) < ttlMs) out[k] = v;
  }
  return out;
}

/** Carimba `at` (agora) nas entradas novas; as que já têm carimbo (vieram válidas do cache) ficam como estão. Puro. */
export function carimbar(entries, agora = new Date()) {
  const out = {};
  for (const [k, v] of Object.entries(entries)) out[k] = typeof v.at === 'string' ? v : { ok: v.ok, at: agora.toISOString() };
  return out;
}
