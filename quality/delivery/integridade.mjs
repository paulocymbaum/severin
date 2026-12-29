#!/usr/bin/env node
// Detector de force-pass: inspeciona o backlog.json em busca de sinais de
// que uma tarefa foi marcada done sem passar pelos gates.
// Uso:  node quality/delivery/integridade.mjs <dir>
// Como módulo: import { checkIntegrity } from './integridade.mjs'
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { readBacklog, taskById, gatesForTask } from './lib.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, lerPosicionais, primeiroMotivo } from '../lib/cli.mjs';

// ── biblioteca ────────────────────────────────────────────────────────────────

/**
 * Inspeciona o backlog e devolve suspeitas de force-pass.
 * Cada achado: { task, severity: 'warn'|'error', reason }
 */
export function checkIntegrity(dir) {
  const backlog = readBacklog(dir);
  const findings = [];
  for (const task of backlog.tasks ?? []) {
    if (task.status !== 'done') continue;
    checkTimestamp(task, findings);
    checkDependencies(backlog, task, findings);
  }
  return findings;
}

function checkTimestamp(task, findings) {
  if (!task.done_at) {
    findings.push({
      task: task.id,
      severity: 'warn',
      reason: `done_at ausente — tarefa marcada done sem timestamp de encerramento`,
    });
  }
}

function checkDependencies(backlog, task, findings) {
  for (const depId of task.depends_on ?? []) {
    const dep = taskById(backlog, depId);
    if (dep && dep.status !== 'done') {
      findings.push({
        task: task.id,
        severity: 'error',
        reason: `dependência ${depId} está ${dep.status} mas a tarefa está done — possível force-pass`,
      });
    }
  }
}

// ── CLI ───────────────────────────────────────────────────────────────────────

const AJUDA = textoAjuda({
  programa: 'node quality/delivery/integridade.mjs',
  usos: '<dir>',
  descricao: 'Detector de force-pass: inspeciona o backlog.json da entrega em busca de sinais de que uma\ntarefa foi marcada done sem passar pelos gates.',
  codigos: [
    ['0', 'sem suspeita, ou só avisos'],
    ['1', 'suspeita de severidade "error" — force-pass detectado'],
    ['2', 'pedido inválido: argumento ausente ou desconhecido, diretório sem backlog.json'],
  ],
});

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
  const { motivo, dados: [dir] } = lerPosicionais(argv, { obrigatorios: ['<dir>'] });
  const problema = motivo || primeiroMotivo([[dir && !fs.existsSync(path.join(dir, 'backlog.json')), `backlog.json não encontrado em ${dir}`]]);
  if (problema) usoInvalido(problema, AJUDA);

  let findings;
  try {
    findings = checkIntegrity(path.resolve(dir));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  if (!findings.length) {
    console.log('Nenhuma suspeita de force-pass encontrada.');
    process.exit(0);
  }

  const errors = findings.filter((f) => f.severity === 'error');
  for (const f of findings) {
    const label = f.severity === 'error' ? '✗' : '⚠';
    console.log(`${label} ${f.task}: ${f.reason}`);
  }
  process.exit(errors.length > 0 ? 1 : 0);
}
