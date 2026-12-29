#!/usr/bin/env node
// Encerra os processos que escutam uma ou mais portas TCP locais.
// Uso: node scripts/dev/liberar-portas.mjs <porta|inicio-fim>... [--dry-run] [--force] [--wait <ms>]
//   --dry-run  só lista o que seria encerrado
//   --force    SIGKILL direto (padrão: SIGTERM, espera e escala para SIGKILL)
// Segurança: só portas 1024-65535, só processos em LISTEN, nunca este processo nem seus ancestrais;
// docker-proxy é pulado (use `docker stop <contêiner>`).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, lerPosicionais, rodarCli } from '../../quality/lib/cli.mjs';

const MIN_PORT = 1024;
const MAX_PORT = 65535;
const MAX_PORTS = 50;

export function parsePorts(tokens) {
  const ports = new Set();
  for (const token of tokens) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(token);
    if (!m) throw new Error(`porta inválida: "${token}" (use 8089 ou 8000-8010)`);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (from > to) throw new Error(`faixa invertida: "${token}"`);
    if (from < MIN_PORT || to > MAX_PORT) throw new Error(`porta fora de ${MIN_PORT}-${MAX_PORT}: "${token}"`);
    for (let p = from; p <= to; p++) ports.add(p);
    if (ports.size > MAX_PORTS) throw new Error(`mais de ${MAX_PORTS} portas de uma vez`);
  }
  if (!ports.size) throw new Error('informe ao menos uma porta');
  return [...ports].sort((a, b) => a - b);
}

/** Linhas `p<pid>` e `c<comando>` do lsof -F. Retorna [{ pid, command }]. */
export function parseLsof(output) {
  const found = [];
  let current = null;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) { current = { pid: Number(line.slice(1)), command: '' }; found.push(current); }
    else if (line.startsWith('c') && current) current.command = line.slice(1);
  }
  return found;
}

function listeners(port) {
  const r = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8' });
  if (r.error) throw new Error(`lsof indisponível: ${r.error.message}`);
  return parseLsof(r.stdout ?? '');
}

function ancestors() {
  const pids = new Set();
  let pid = process.pid;
  while (pid > 1 && !pids.has(pid)) {
    pids.add(pid);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch { break; }
  }
  return pids;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AJUDA = textoAjuda({
  programa: 'node scripts/dev/liberar-portas.mjs',
  usos: '<porta|inicio-fim>... [--dry-run] [--force] [--wait <ms>]',
  descricao: 'Encerra os processos que escutam uma ou mais portas TCP locais.\nSegurança: só portas 1024-65535, só processos em LISTEN, nunca este processo nem seus ancestrais;\ndocker-proxy é pulado (use `docker stop <contêiner>`).',
  opcoes: [
    ['--dry-run', 'só lista o que seria encerrado'],
    ['--force', 'SIGKILL direto (padrão: SIGTERM, espera e escala para SIGKILL)'],
    ['--wait <ms>', 'tempo máximo de espera depois do SIGTERM (padrão: 3000)'],
  ],
  codigos: [
    ['0', 'todas as portas ficaram livres (ou já estavam)'],
    ['1', 'algum processo não foi encerrado'],
    ['2', 'pedido inválido: porta fora de 1024-65535, flag desconhecida ou sem valor'],
    ['3', 'nada falhou, mas há contêiner na porta (docker-proxy): encerre com docker stop'],
  ],
});

/** O pedido da linha de comando: as portas (posicionais) já conferidas, ou o motivo de ser inválido. */
function lerPedido(argv) {
  const { motivo, dados: tokens } = lerPosicionais(argv, { obrigatorios: ['<porta|inicio-fim>'], aceitas: ['--dry-run', '--force'], comValor: ['--wait'] });
  if (motivo) return { motivo };
  // Antes de qualquer kill: porta fora do intervalo é pedido inválido (o mesmo texto do parse, com a linha Uso).
  try { parsePorts(tokens); } catch (e) { return { motivo: e.message }; }
  const espera = argv[argv.indexOf('--wait') + 1];
  if (argv.includes('--wait') && !(Number(espera) >= 0)) return { motivo: '--wait precisa de um número de milissegundos >= 0' };
  return { motivo: null, tokens };
}

/** Entrada do CLI: help e erro de uso antes de qualquer efeito; só então o `main`, com as portas já validadas. */
function cli(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const pedido = lerPedido(argv);
  return pedido.motivo ? erroDeUso(pedido.motivo, AJUDA) : main(argv, pedido.tokens);
}

/** Encerra um processo: sinal, espera e escala para SIGKILL. Devolve a linha do relatório e se ficou pendente. */
async function encerrar(pid, command, opcoes) {
  try { process.kill(pid, opcoes.force ? 'SIGKILL' : 'SIGTERM'); }
  catch (e) { return { linha: `falhou em ${command} (${pid}): ${e.code}`, falhou: true }; }
  if (!opcoes.force) {
    for (let waited = 0; waited < opcoes.waitMs && alive(pid); waited += 100) await sleep(100);
    if (alive(pid)) { process.kill(pid, 'SIGKILL'); await sleep(200); }
  }
  const vivo = alive(pid);
  return { linha: `${vivo ? 'AINDA VIVO' : 'encerrado'} ${command} (${pid})`, falhou: vivo };
}

/** Encerra quem escuta na porta: pula este processo e ancestrais, e o docker-proxy; registra o que aconteceu. */
async function liberarPorta(port, opcoes, resultado) {
  const procs = listeners(port);
  if (!procs.length) { console.log(`${port}: livre`); return; }
  for (const { pid, command } of procs) {
    if (opcoes.protegidos.has(pid)) { console.log(`${port}: pulado ${command} (${pid}), é este processo ou ancestral`); continue; }
    // Contêiner não é encerrado aqui: vira o código próprio 3 (2 fica reservado para pedido inválido).
    if (command === 'docker-proxy') { console.log(`${port}: pulado docker-proxy (${pid}); use docker stop <contêiner>`); resultado.soConteiner = true; continue; }
    if (opcoes.dry) { console.log(`${port}: encerraria ${command} (${pid})`); continue; }
    const desfecho = await encerrar(pid, command, opcoes);
    console.log(`${port}: ${desfecho.linha}`);
    if (desfecho.falhou) resultado.falhou = true;
  }
}

async function main(argv, tokens) {
  const flags = new Set(argv.filter((a) => a.startsWith('--') && a !== '--wait'));
  const waitIdx = argv.indexOf('--wait');
  const waitMs = waitIdx >= 0 ? Number(argv[waitIdx + 1]) : 3000;
  const opcoes = { dry: flags.has('--dry-run'), force: flags.has('--force'), waitMs, protegidos: ancestors() };
  const resultado = { falhou: false, soConteiner: false };
  for (const port of parsePorts(tokens)) await liberarPorta(port, opcoes, resultado);
  return codigoFinal(resultado);
}

/** Código de saída: falha ao encerrar (1) prevalece sobre "só contêiner" (3); sem pendências, 0. */
const codigoFinal = ({ falhou, soConteiner }) => (falhou ? EXIT.FALHA : soConteiner ? 3 : EXIT.OK);

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  rodarCli(() => cli(process.argv.slice(2)));
}
