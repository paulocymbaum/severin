#!/usr/bin/env node
// Arquiva entregas concluídas para evitar crescimento de contexto.
// Uma entrega está "concluída" quando todas as tarefas são done/cancelled/blocked-externo.
//
// O que faz:
//   1. Move docs/entregas/<slug>/ → docs/entregas/archive/<slug>/
//   2. Remove quality/.state/entrega-ativa.json se apontar para a entrega arquivada
//   3. Atualiza README_AGENT_WORKFLOW.md com ponteiro para o arquivo
//   4. Preserva sempre: backlog.json, SUMMARY.md, specs/
//   5. Remove opcionalmente: evidências e logs temporários
//
// Uso:  node quality/delivery/overflow-roadmap.mjs <slug> [--dry-run] [--remove-evidence]
import fs from 'node:fs';
import path from 'node:path';
import { readBacklog } from './lib.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, lerPosicionais, primeiroMotivo } from '../lib/cli.mjs';
import { repoRoot, stateDir } from '../lib/util.mjs';

// Mesma raiz dos demais CLIs: QUALITY_ROOT permite apontar para um repositório de teste.
const ROOT = repoRoot();

const AJUDA = textoAjuda({
  programa: 'node quality/delivery/overflow-roadmap.mjs',
  usos: '<slug> [--dry-run] [--remove-evidence] [--force]',
  descricao: 'Arquiva uma entrega concluída para evitar crescimento de contexto: move docs/entregas/<slug>/ para\ndocs/entregas/archive/ e remove o entrega-ativa.json se ele apontar para essa entrega.\nPreserva sempre backlog.json, SUMMARY.md e specs/.',
  opcoes: [
    ['--dry-run', 'só mostra o que seria arquivado'],
    ['--remove-evidence', 'remove as evidências da entrega arquivada'],
    ['--force', 'arquiva mesmo com tarefas ainda abertas'],
  ],
  codigos: [
    ['0', 'arquivado (ou simulado, com --dry-run)'],
    ['1', 'há tarefas abertas: conclua ou use --force com consciência'],
    ['2', 'pedido inválido: slug ausente, flag desconhecida ou entrega não encontrada'],
  ],
});

const argv = process.argv.slice(2);
if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
const { motivo, dados: [slug] } = lerPosicionais(argv, { obrigatorios: ['<slug>'], aceitas: ['--dry-run', '--remove-evidence', '--force'] });
// O caminho só existe com slug: montá-lo antes de saber disso lançaria em `path.join`.
const srcDir = slug ? path.join(ROOT, 'docs', 'entregas', slug) : null;
const problema = motivo || primeiroMotivo([[slug && !fs.existsSync(srcDir), `entrega não encontrada: docs/entregas/${slug}`]]);
if (problema) usoInvalido(problema, AJUDA);
const flags = argv;
const DRY = flags.includes('--dry-run');
const REMOVE_EVIDENCE = flags.includes('--remove-evidence');

const archiveDir = path.join(ROOT, 'docs', 'entregas', 'archive', slug);

/** Nome da pasta da entrega ativa (último segmento de `dir`), em caminho relativo, absoluto ou com barra final. */
const pastaDaEntregaAtiva = (dir) => path.basename(String(dir ?? '').replace(/[\\/]+$/, ''));

// verifica se está concluída
const backlog = readBacklog(srcDir);
const open = (backlog.tasks ?? []).filter((t) => !['done', 'cancelled'].includes(t.status) &&
  !(t.status === 'blocked' && t.motivo));
if (open.length && !flags.includes('--force')) {
  console.error(`${open.length} tarefa(s) ainda abertas. Use --force para arquivar mesmo assim.`);
  open.forEach((t) => console.error(`  ${t.id}: ${t.status}`));
  process.exit(1);
}

console.log(`${DRY ? '[dry-run] ' : ''}Arquivando ${slug} → archive/${slug}`);

if (!DRY) {
  fs.mkdirSync(path.join(ROOT, 'docs', 'entregas', 'archive'), { recursive: true });
  fs.renameSync(srcDir, archiveDir);

  // limpar evidências se solicitado
  if (REMOVE_EVIDENCE) {
    const evidenceDir = path.join(archiveDir, 'evidence');
    if (fs.existsSync(evidenceDir)) {
      fs.rmSync(evidenceDir, { recursive: true, force: true });
      console.log('  evidências removidas');
    }
  }

  // limpar entrega-ativa se apontar para esta entrega: compara a pasta pelo nome exato, nunca por subcadeia
  // (arquivar `fluxo` não pode apagar o estado de `fluxo-v2`)
  const stateFile = path.join(stateDir(), 'entrega-ativa.json');
  if (fs.existsSync(stateFile)) {
    try {
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (pastaDaEntregaAtiva(state.dir) === slug) {
        fs.unlinkSync(stateFile);
        console.log('  entrega-ativa.json removido');
      }
    } catch { /* ignorar */ }
  }
}

const counts = {};
for (const t of backlog.tasks ?? []) counts[t.status] = (counts[t.status] ?? 0) + 1;
console.log(`  ${backlog.tasks?.length ?? 0} tarefas — ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(' · ')}`);
console.log(`  Arquivado em: docs/entregas/archive/${slug}/`);
