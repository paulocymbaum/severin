// Saúde da suíte do núcleo (quality/test/**): roda os chunks por diretório, soma o TAP e, quando algo
// reprova, RE-RODA cada arquivo com falha em ISOLAMENTO para classificar o que é:
//   - FALHO: reprova também sozinho — falha real (o gate `testes` reprova e o CLI sai 1);
//   - INSTÁVEL: passa sozinho — instabilidade de carga (a suíte paralela disputa CPU/lock e perde:
//     comLock é fail-open por desenho e o vigia pode estourar a espera com a suíte cheia). O gate
//     fica em ALERTA em vez de reprovar, e o CLI sai 0 com o aviso.
// Chunk que não rodou até o fim (timeout, ferramenta ausente) não tem evidência: os arquivos dele
// entram como suspeitos e a classificação é pelo isolamento. Dois executores injetáveis: `rodar`
// (os chunks — o relatório passa o que registra orçamento; CLI usa o padrão) e `rodarIsolado`
// (o re-run por arquivo). Sem optional chaining (gate G5 do quality/lib).
import { spawnSync } from 'node:child_process';
import { workerFlags } from './limits.mjs';
import { chunksDeTeste } from './testes-nucleo.mjs';

const contagemTAP = (stdout, campo) => {
  const m = new RegExp(`^# ${campo} (\\d+)`, 'm').exec(stdout || '');
  return m ? Number(m[1]) : 0;
};

/**
 * Arquivos .test.mjs com reprovação no TAP: o resultado por arquivo (`not ok N - <caminho>`) e a
 * `location:` dos subtestes reprovados (com sufixo :linha:coluna, que é descartado). Deduplicado na
 * ordem do TAP. Um chunk que rompeu SEM TAP legível não gera nada aqui — quem chama decide o que
 * fazer com a falta de evidência (saúde trata todos os arquivos do chunk como suspeitos).
 */
export function arquivosDeFalha(stdout) {
  const vistos = new Set();
  const achados = [];
  const add = (arquivo) => {
    const a = String(arquivo || '').trim();
    if (!a.endsWith('.test.mjs') || vistos.has(a)) return;
    vistos.add(a);
    achados.push(a);
  };
  const reArquivo = /^not ok \d+ - (.+\.test\.mjs)$/gm;
  const reLocation = /^ {2}location: '(.+\.test\.mjs)(?::\d+:\d+)?'$/gm;
  let m;
  while ((m = reArquivo.exec(stdout || ''))) add(m[1]);
  while ((m = reLocation.exec(stdout || ''))) add(m[1]);
  return achados;
}

/** Roda padrão (sem orçamento do relatório): um `node --test` para os arquivos, com o paralelismo
 *  preso aos workers do engine (a mesma disciplina dos gates). Nunca lança: null quando não mede. */
export function rodarTestes(arquivos, { cwd = process.cwd(), timeoutMs = 600_000, env = process.env } = {}) {
  const r = spawnSync(process.execPath, ['--test', ...workerFlags(env).nodeTest, ...arquivos], { cwd, encoding: 'utf8', timeout: timeoutMs });
  if (r.error) return null;
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** Suspeitos de um chunk: os arquivos com reprovação no TAP; chunk que não rodou ou rompeu sem TAP
 *  legível não tem evidência — todos os arquivos dele são suspeitos. */
function suspeitosDe(chunk) {
  if (chunk.r && chunk.r.code === 0) return [];
  const achados = chunk.r ? arquivosDeFalha(chunk.r.stdout) : [];
  return achados.length ? achados : chunk.arquivos;
}

/**
 * Classifica os suspeitos de um run com reprovação: cada arquivo re-roda em isolamento e quem passa
 * sozinho é instabilidade de carga; quem reprova de novo é falha real.
 */
function classificar(rodado, isola, { cwd, timeoutMs, env }) {
  const suspeitos = new Set();
  for (const c of rodado) for (const a of suspeitosDe(c)) suspeitos.add(a);
  const instaveis = [];
  const falhos = [];
  for (const a of suspeitos) {
    const r = isola(a, { cwd, timeoutMs, env });
    (r && r.code === 0 && contagemTAP(r.stdout, 'fail') === 0 ? instaveis : falhos).push(a);
  }
  return { instaveis, falhos };
}

/** Contagens do TAP agregadas sobre os chunks medidos, com a saída concatenada. */
function contagens(rodado, medidos) {
  const soma = (campo) => medidos.reduce((n, c) => n + contagemTAP(c.r.stdout, campo), 0);
  return {
    total: rodado.reduce((n, c) => n + c.arquivos.length, 0),
    pass: soma('pass'),
    fail: soma('fail'),
    skipped: soma('skipped'),
    saida: medidos.map((c) => c.r.stdout).join('\n'),
  };
}

/**
 * Saúde da suíte em `dir`. Retorna { saude: 'ok'|'degradado'|'doente', ok, total, pass, fail,
 * skipped, instaveis, falhos, saida } — null quando `dir` não tem suíte. `ok` só com TODOS os
 * chunks medidos e verdes; qualquer reprovação ou chunk rompido leva à classificação por isolamento.
 */
export function saude({ dir, cwd = process.cwd(), rodar = rodarTestes, rodarIsolado, timeoutMs = 600_000, env = process.env } = {}) {
  const chunks = chunksDeTeste(dir);
  if (!chunks.length) return null;
  const rodado = chunks.map((c) => ({ arquivos: c.arquivos, r: rodar(c.arquivos, { cwd, timeoutMs, env }) }));
  const medidos = rodado.filter((c) => c.r);
  const base = contagens(rodado, medidos);
  const rompidos = medidos.filter((c) => c.r.code !== 0).length + rodado.length - medidos.length;
  if (rompidos === 0) return { saude: 'ok', ok: true, fail: 0, instaveis: [], falhos: [], ...base };
  const { instaveis, falhos } = classificar(rodado, rodarIsolado || ((arquivo, opcoes) => rodarTestes([arquivo], opcoes)), { cwd, timeoutMs, env });
  return { saude: falhos.length ? 'doente' : 'degradado', ok: false, instaveis, falhos, ...base };
}
