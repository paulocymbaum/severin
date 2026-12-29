#!/usr/bin/env node
// PostToolUse hook: quando uma entrega está ativa (entrega-ativa.json),
// avisa se uma edição sair do escopo definido para a tarefa.
// Desligar: apagar quality/.state/entrega-ativa.json
import fs from 'node:fs';
import path from 'node:path';
import { readFileSync } from 'node:fs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const primeiro = (a, b) => (a != null ? a : b);

/** Estado da entrega ativa (tarefa em curso e escopo), ou null quando não há entrega ativa legível. */
function entregaAtiva(root) {
  const stateFile = path.join(
    process.env.QUALITY_STATE_DIR || path.join(root, 'quality', '.state'),
    'entrega-ativa.json',
  );
  let state;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return null; }
  if (!state || !state.taskId || !Array.isArray(state.scope)) return null;
  return state;
}

/** Arquivo editado, relativo à raiz do repo com barras normais; null sem arquivo ou quando está fora do repo. */
function arquivoEditado(input, root) {
  const params = input.tool_input;
  const file = primeiro(primeiro(params && params.file_path, params && params.path), '');
  if (!file) return null;
  const rel = path.relative(root, path.isAbsolute(file) ? file : path.join(root, file))
    .split(path.sep).join('/');
  return rel.startsWith('..') ? null : rel; // fora do repo
}

/** O arquivo está no escopo da entrega ativa (igual a um item, ou dentro da pasta de um item)? */
const noEscopo = (state, rel) => state.scope.some((s) => rel === s || rel.startsWith(s + '/'));

function avisoForaDoEscopo(state, rel) {
  return [
    `⚠ guarda-entrega: edição fora do escopo da entrega ativa (${state.taskId}).`,
    `  Arquivo: ${rel}`,
    `  Escopo: ${state.scope.join(', ') || '(vazio)'}`,
    `  Se a edição for necessária, atualize o campo "scope" em quality/.state/entrega-ativa.json`,
    `  ou apague o arquivo para desativar o guarda.`,
  ].join('\n');
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  if (!EDIT_TOOLS.has(input.tool_name ?? '')) return null;
  const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const state = entregaAtiva(root);
  if (!state) return null;
  const rel = arquivoEditado(input, root);
  if (!rel || noEscopo(state, rel)) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: avisoForaDoEscopo(state, rel),
    },
  };
}

let out = null;
try { out = main(); } catch (err) { process.stderr.write(`guarda-entrega: ${err.stack ?? err}\n`); }
if (out) process.stdout.write(JSON.stringify(out));
process.exit(0);
