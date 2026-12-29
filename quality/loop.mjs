#!/usr/bin/env node
// CLI do loop de convergência (R-loop): ticks automáticos até zero pendências — ou --tick para
// UM passo por chamada (o agente controla o ritmo). Estado persiste em quality/.state/loop/
// para retomar entre chamadas. Motor puro em lib/loop.mjs; este arquivo só parseia args,
// executa ticks e renderiza o mapa. Exit: 0 pronto/passos · 1 teto/bloqueada · 2 uso.
// Uso: node quality/loop.mjs [--manifesto <arquivo>] [--tick] [--status] [--reset] [--teto <n>] [--json]
import { repoRoot } from './lib/util.mjs';
import { enforceLimits } from './lib/limits.mjs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, rodarCli } from './lib/cli.mjs';
import { comLock } from './lib/state.mjs';
import {
  carregarManifesto, carregarEstado, planejarTick, aplicarTick,
  salvarEstado, resetarEstado, executarComando, salvarArtefatos, arquivoEstado,
} from './lib/loop.mjs';

const BANDEIRAS = { '--tick': 'tick', '--status': 'status', '--reset': 'reset', '--json': 'json' };
const COM_VALOR = ['--manifesto', '--pasta', '--teto'];

function parseArgs(argv) {
  const a = { manifesto: null, pasta: null, tick: false, status: false, reset: false, json: false, teto: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--manifesto') a.manifesto = argv[++i];
    else if (k === '--pasta') a.pasta = argv[++i];
    else if (k === '--teto') a.teto = argv[++i];
    else if (BANDEIRAS[k]) a[BANDEIRAS[k]] = true;
  }
  return a;
}

const AJUDA = textoAjuda({
  programa: 'node quality/loop.mjs',
  usos: '[--manifesto <arquivo>] [--pasta <dir>] [--tick | --status | --reset] [--teto <n>] [--json]',
  descricao: 'Loop de convergência determinístico: manifesto de etapas + tick automático até zero pendências.\nSem flags, roda ticks até a terminação; o estado persiste em quality/.state/loop/ entre chamadas.',
  opcoes: [
    ['--manifesto <arquivo>', 'etapas customizadas (padrão: gates rápidos + self-tests do núcleo)'],
    ['--pasta <dir>', 'pasta local de artefatos (decisões/backlog/docs); padrão docs/loop'],
    ['--tick', 'executa UM tick e sai; sem ela, roda ticks até a terminação'],
    ['--status', 'mostra o mapa atual (etapas, estado, ticks) sem executar nada'],
    ['--reset', 'volta o estado do loop ao inicial'],
    ['--teto <n>', 'sobrescreve o teto de ticks do manifesto'],
    ['--json', 'saída em JSON'],
  ],
  codigos: [
    ['0', 'pronto (zero pendências), passos dados, --status ou --reset'],
    ['1', 'teto de ticks atingido, ou etapa bloqueada'],
    ['2', 'uso ou manifesto inválido'],
  ],
});

const GLIFO = { convergida: '✓', bloqueada: '✗', pendente: '·' };

function renderMapa(manifesto, estado) {
  const linhas = [`Loop ${manifesto.id} — tick ${estado.ticks}/${manifesto.tetoTicks}`];
  for (const etapa of manifesto.etapas) {
    const st = estado.etapas[etapa.id];
    const extra = st.status === 'convergida' ? ''
      : st.resumo ? ` — ${st.resumo}` : '';
    const tentativas = st.tentativas ? ` (tentativas: ${st.tentativas}/${etapa.tentativas})` : '';
    linhas.push(`  ${GLIFO[st.status] ?? '·'} ${etapa.id} — ${st.status}${st.aguardando === 'corrigir' ? ' (corrigir na sequência)' : ''}${tentativas}${extra}`);
  }
  return linhas;
}

function renderTerminal(manifesto, estado, decisao) {
  if (decisao.tipo === 'pronto') return `✓ zero pendências — todas as etapas convergidas (ticks: ${estado.ticks}/${manifesto.tetoTicks})`;
  if (decisao.tipo === 'teto') {
    return `✗ teto de ticks (${manifesto.tetoTicks}) atingido sem convergir — pendências abertas: ${decisao.abertas.join(', ')}`;
  }
  return `✗ loop bloqueado em "${decisao.etapa}" — ${decisao.motivo}`;
}

const TERMINAIS = ['pronto', 'bloqueada', 'teto'];

/** Saída comum de --status e das terminações; devolve o código de saída do CLI. */
function finalizar(manifesto, estado, decisao, args) {
  const terminal = decisao != null && TERMINAIS.includes(decisao.tipo);
  const codigo = terminal && decisao.tipo !== 'pronto' ? 1 : 0;
  if (args.json) {
    console.log(JSON.stringify({ estado, decisao, codigo }, null, 2));
    return codigo;
  }
  console.log(renderMapa(manifesto, estado).join('\n'));
  if (decisao == null) return codigo;
  if (terminal) console.log(renderTerminal(manifesto, estado, decisao));
  else console.log(`→ próxima ação: ${decisao.tipo}${decisao.etapa ? ` "${decisao.etapa}"` : ''}`);
  return codigo;
}

/** Sobrescreve o teto do manifesto com --teto; devolve { ok, erro? }. */
function aplicarTeto(manifesto, bruto) {
  if (bruto == null) return { ok: true };
  const teto = Number(bruto);
  if (!Number.isFinite(teto) || teto < 1) return { ok: false, erro: '--teto deve ser um número >= 1' };
  manifesto.tetoTicks = Math.round(teto);
  return { ok: true };
}

/** Valida args + manifesto + teto; devolve { manifesto } ou { codigo, mensagem }. */
function preparar(args) {
  const { manifesto, erros } = carregarManifesto(args.manifesto);
  if (erros.length) return { codigo: 2, mensagem: `manifesto inválido: ${erros.join('; ')}` };
  const teto = aplicarTeto(manifesto, args.teto);
  if (!teto.ok) return { codigo: 2, mensagem: teto.erro };
  if (args.pasta) manifesto.pasta = args.pasta;
  return { manifesto };
}

/** Modo ticks: automático até a terminação, ou UM passo com --tick. Cada tick roda SOB LOCK
 *  no arquivo de estado (dois loops simultâneos no mesmo manifesto nunca perdem ticks). */
function rodarTicks(args, manifesto) {
  if (args.status) {
    const estado = carregarEstado(manifesto);
    return finalizar(manifesto, estado, planejarTick(manifesto, estado), args);
  }
  for (;;) {
    const resultado = comLock(arquivoEstado(manifesto), () => {
      const estado = carregarEstado(manifesto);
      const decisao = planejarTick(manifesto, estado);
      if (TERMINAIS.includes(decisao.tipo)) {
        salvarEstado(manifesto, estado);
        salvarArtefatos(manifesto, estado, { cwd: repoRoot() });
        return { decisao, terminal: true, estado };
      }
      aplicarTick(manifesto, estado, decisao, executarComando, repoRoot());
      salvarEstado(manifesto, estado);
      salvarArtefatos(manifesto, estado, { cwd: repoRoot() });
      return { decisao, terminal: false, estado };
    });
    if (resultado.terminal) return finalizar(manifesto, resultado.estado, resultado.decisao, args);
    if (args.tick) return finalizar(manifesto, resultado.estado, planejarTick(manifesto, resultado.estado), args);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const args = parseArgs(argv);
  const motivo = primeiroMotivo([
    ...problemasComuns(argv, { aceitas: Object.keys(BANDEIRAS), comValor: COM_VALOR }),
    [(args.tick && args.status) || (args.reset && args.status), '--status não combina com --tick nem com --reset'],
  ]);
  if (motivo) return erroDeUso(motivo, AJUDA);
  const preparado = preparar(args);
  if (preparado.codigo != null) return erroDeUso(preparado.mensagem, AJUDA);
  // Ticks executam gates e self-tests (pesados): mesmo teto do motor. --status/--reset não executam nada.
  if (!args.status && !args.reset) enforceLimits({ vigiar: true, repo: repoRoot(), tier: 'loop' });
  if (args.reset) {
    const estado = comLock(arquivoEstado(preparado.manifesto), () => resetarEstado(preparado.manifesto));
    salvarArtefatos(preparado.manifesto, estado, { cwd: repoRoot() });
    return finalizar(preparado.manifesto, estado, planejarTick(preparado.manifesto, estado), args);
  }
  return rodarTicks(args, preparado.manifesto);
}

rodarCli(main);
