#!/usr/bin/env node
// PostToolUse (Edit|Write|MultiEdit|NotebookEdit) do Claude Code: depois de editar CÓDIGO, atualiza
// o grafo do graphify em segundo plano (`graphify-build --update`, incremental, offline, sob o teto
// de memória e CPU). Sem isso o grafo envelhece e o agente conclui que um símbolo novo "não existe".
// Debounce de 10 min (lock), só com grafo já gerado e a CLI instalada. HARNESS_GRAPH_AUTOUPDATE=0
// desliga. Falha aberta: nunca bloqueia a edição.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readStdinJson, repoRoot } from '../lib/util.mjs';
import { vivo } from '../lib/vigia.mjs';
import { PROFILE } from '../lib/profile.mjs';
import { envOff } from '../lib/env.mjs';
import { isMain } from '../lib/is-main.mjs';
import { graphifyAvailable } from '../lib/search-guard.mjs';
import { healGraphLink } from '../lib/graph-storage.mjs';

export const DEBOUNCE_MS = 10 * 60 * 1000;
const CODE_EXTENSIONS = /\.(dart|cs|ts|tsx|js|mjs|cjs|py|swift|kt|java)$/;
// Globs de exclusão do grafo vêm do perfil do projeto (R1).
const NOT_IN_GRAPH = new RegExp(PROFILE.graphify.exclude || '^$');

/** Estado do lock de atualização do grafo: 'rodando' (dono vivo — NUNCA um segundo build em
 *  paralelo), 'debounced' (recente, sem dono vivo: o grafo acabou de ser atualizado) ou
 *  'liberado'. Lock legado (timestamp puro) continua valendo pelo mtime. Lock órfão NÃO prende:
 *  pid morto libera depois do debounce. */
function estadoDoLock(conteudo, mtimeMs, agora = Date.now()) {
  let pid = 0;
  try { pid = Number(JSON.parse(conteudo).pid) || 0; } catch { pid = 0; }
  if (pid > 0 && vivo(pid)) return 'rodando';
  return (agora - (Number(mtimeMs) || 0)) < DEBOUNCE_MS ? 'debounced' : 'liberado';
}

/** Lê o lock do repo e diz se ele libera a atualização agora. */
function lockDoRepo(root, now) {
  const lock = path.join(root, '.claude', '.state', 'graphify-update.lock');
  let conteudo = '';
  let mtime = 0;
  try { conteudo = readFileSync(lock, 'utf8'); mtime = statSync(lock).mtimeMs; } catch { /* sem lock ainda */ }
  return { lock, livre: estadoDoLock(conteudo, mtime, now) === 'liberado' };
}

/** Rel a ser excluído do grafo (docs/assets/… do perfil). Exportado para o gate. */
function notInGraph(rel) {
  return NOT_IN_GRAPH.test(rel);
}

/** Decide se esta edição deve disparar a atualização do grafo (puro quanto ao disparo). */
export function planUpdate({ root, rel, env = process.env, now = Date.now() }) {
  if (envOff('GRAPH_AUTOUPDATE', env) || env.GRAPHIFY_HOOK_STRICT === '0') return { action: 'off' };
  if (!rel || rel.startsWith('..') || !CODE_EXTENSIONS.test(rel) || notInGraph(rel)) return { action: 'ignore' };
  healGraphLink(root, env);
  if (!existsSync(path.join(root, 'graphify-out', 'graph.json')) || !graphifyAvailable(env)) return { action: 'no-graph' };
  const { lock, livre } = lockDoRepo(root, now);
  if (!livre) return { action: 'debounced' };
  return { action: 'update', lock };
}

function main() {
  const input = readStdinJson();
  const file = input.tool_input?.file_path;
  if (!file) return;
  const root = repoRoot();
  const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
  const plan = planUpdate({ root, rel });
  if (plan.action !== 'update') return;
  mkdirSync(path.dirname(plan.lock), { recursive: true });
  const log = openSync(path.join(root, '.claude', '.state', 'graphify-update.log'), 'a');
  // O lock nasce com o PID DO BUILD (spawn antes de gravar): um segundo build não começa
  // enquanto este estiver vivo, e um build morto libera depois do debounce.
  const filho = spawn(process.execPath, [path.join(root, 'quality', 'agents', 'graphify-build.mjs'), '--update'], { cwd: root, detached: true, stdio: ['ignore', log, log] });
  writeFileSync(plan.lock, `${JSON.stringify({ pid: filho.pid ?? 0, inicio: Date.now() })}\n`);
  filho.unref();
}

if (isMain(import.meta.url)) {
  try { main(); } catch { /* falha aberta */ }
  process.exit(0);
}
