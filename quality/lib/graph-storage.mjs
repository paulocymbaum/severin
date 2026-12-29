// Onde o grafo do graphify fica de verdade e como o link `graphify-out` se mantém de pé.
// O grafo mora FORA da árvore (`~/.cache/fluxo-graph/<hash do repo>/graphify-out`) e `graphify-out/`
// é só um symlink: assim `graphify query` e o guard seguem achando o grafo sem flags, e um
// `git clean` ou o `checkpoint restore` do Cline (que já apagou o link) só remove o atalho, nunca
// os 60 MB do grafo. `healGraphLink` recria o atalho sozinho quando o grafo ainda existe no cache.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** HARNESS_GRAPH_DIR=in-tree mantém o diretório dentro do repo; outro valor muda a base do cache. */
export function graphStorageDir(root, env = process.env) {
  const base = env.HARNESS_GRAPH_DIR || path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'chiros-swe-loop-harness-graph');
  return path.join(base, createHash('sha1').update(root).digest('hex').slice(0, 12), 'graphify-out');
}

/** Garante o symlink `graphify-out` → armazenamento externo. Diretório real legado é mantido. */
export function ensureGraphLink(root, env = process.env) {
  if (env.HARNESS_GRAPH_DIR === 'in-tree') return { mode: 'in-tree' };
  const link = path.join(root, 'graphify-out');
  let stat = null;
  try { stat = fs.lstatSync(link); } catch { /* ainda não existe */ }
  if (stat && !stat.isSymbolicLink()) return { mode: 'in-tree' };
  const target = graphStorageDir(root, env);
  fs.mkdirSync(target, { recursive: true });
  if (stat && fs.readlinkSync(link) === target) return { mode: 'link', target, created: false };
  if (stat) fs.unlinkSync(link); // symlink apontando para outro lugar
  fs.symlinkSync(target, link, 'dir');
  return { mode: 'link', target, created: true };
}

/**
 * Remove snapshots datados (AAAA-MM-DD) antigos do storage do grafo, mantendo os `manter`
 * mais novos. O grafo ativo (`graph.json`) fica na raiz do storage e nunca é tocado.
 * Melhor-esforço: diretório ilegível devolve [], falha ao remover é ignorada.
 */
export function podarSnapshots(dir, manter = 3) {
  let entradas = [];
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const datados = entradas
    .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
  const velhos = datados.slice(manter);
  for (const nome of velhos) {
    try { fs.rmSync(path.join(dir, nome), { recursive: true, force: true }); } catch { /* segue */ }
  }
  return velhos;
}

/**
 * Recria o link quando ele sumiu mas o grafo ainda está no cache. Só age se existir
 * `graph.json` lá (nunca cria diretório vazio) e se não houver nada em `graphify-out`.
 * Devolve true quando recriou.
 */
export function healGraphLink(root, env = process.env) {
  if (env.HARNESS_GRAPH_DIR === 'in-tree') return false;
  const link = path.join(root, 'graphify-out');
  try { fs.lstatSync(link); return false; } catch { /* sumiu: tenta reparar */ }
  const target = graphStorageDir(root, env);
  if (!fs.existsSync(path.join(target, 'graph.json'))) return false;
  try { fs.symlinkSync(target, link, 'dir'); return true; } catch { return false; }
}
