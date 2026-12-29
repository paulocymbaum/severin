#!/usr/bin/env node
// Gera ou atualiza o grafo do graphify (graphify-out/) sob o teto de recursos dos gates
// (quality/config/resources.json): escopo cgroup com limite de memória e CPU, prioridade mínima
// e poucos workers. Mais lento que o `graphify extract` solto (que abre núcleos-1 processos),
// porém não trava a máquina. Só código (--code-only), sem LLM e sem chave de API.
//   node quality/agents/graphify-build.mjs            primeira geração / regeneração completa
//   node quality/agents/graphify-build.mjs --update   atualização incremental depois de editar código
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { childEnv, enforceLimits, loadLimits } from '../lib/limits.mjs';
import { repoRoot } from '../lib/util.mjs';
import { isMain } from '../lib/is-main.mjs';
import { ensureGraphLink, podarSnapshots } from '../lib/graph-storage.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, problemasComuns, primeiroMotivo } from '../lib/cli.mjs';

export { ensureGraphLink, graphStorageDir } from '../lib/graph-storage.mjs';

/** Chaves de provedor de LLM: nunca vão no ambiente do filho — o build é só código, sem depender de flag da CLI. */
const CHAVES_DE_API = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];

/** Ambiente do filho do graphify: limites dos gates, backend de LLM desligado e nenhuma chave de API. */
export function envDoGraphify(env = process.env) {
  const limpo = { ...env };
  for (const chave of CHAVES_DE_API) delete limpo[chave];
  return { ...limpo, ...childEnv(), GRAPHIFY_BACKEND: 'none' };
}

/** Argumentos da CLI do graphify para o modo pedido. */
export function graphifyArgs(update, workers) {
  return update ? ['update', '.'] : ['extract', '.', '--code-only', '--no-viz', '--max-workers', String(workers)];
}

const AJUDA = textoAjuda({
  programa: 'node quality/agents/graphify-build.mjs',
  usos: '[--update]',
  descricao: 'Gera ou atualiza o grafo do graphify (graphify-out/) sob o teto de recursos dos gates (quality/config/resources.json):\nescopo cgroup com limite de memória e CPU, prioridade mínima e poucos workers. Mais lento que o `graphify extract`\nsolto, porém não trava a máquina. Só código (--code-only), sem LLM e sem chave de API.',
  opcoes: [['--update', 'atualização incremental depois de editar código; sem ela, regeneração completa']],
  codigos: [
    ['0', 'grafo gerado ou atualizado'],
    ['1', 'o graphify falhou, ou não está no PATH (instale com: uv tool install graphifyy)'],
    ['2', 'pedido inválido: flag desconhecida'],
  ],
});

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
  // Antes de qualquer efeito: --help e o erro de uso não podem iniciar a extração do grafo.
  const motivo = primeiroMotivo(problemasComuns(argv, { aceitas: ['--update'] }));
  if (motivo) usoInvalido(motivo, AJUDA);
  enforceLimits({ vigiar: true, repo: repoRoot(), tier: 'graphify' });
  const limits = loadLimits();
  const storage = ensureGraphLink(repoRoot());
  if (storage.mode === 'link') process.stderr.write(`Grafo armazenado fora da árvore: ${storage.target}\n`);
  const probe = spawnSync('graphify', ['--help'], { stdio: 'ignore' });
  if (probe.error) {
    process.stderr.write('✗ graphify não encontrado no PATH. Instale com: uv tool install graphifyy\n');
    process.exit(EXIT.FALHA);
  }
  const r = spawnSync('graphify', graphifyArgs(argv.includes('--update'), limits.workers), {
    cwd: repoRoot(),
    stdio: 'inherit',
    env: envDoGraphify(),
  });
  if (r.status === 0) {
    const dir = storage.mode === 'link' ? storage.target : path.join(repoRoot(), 'graphify-out');
    const podados = podarSnapshots(dir, 3);
    if (podados.length) process.stderr.write(`Snapshots antigos do grafo removidos: ${podados.join(', ')}\n`);
  }
  process.exit(r.status ?? 1);
}
