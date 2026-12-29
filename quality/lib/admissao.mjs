// Admissão de execuções pesadas na máquina: o teto por run existe (escopo cgroup), mas NADA
// contava quantos runs estavam EM VOO — N sessões, hosts e subagentes no mesmo repo somam
// N × orçamento, e é exatamente aí que a máquina e o IDE travavam. Cada run pesado toma UMA
// vaga (lease com pid vivo, em diretório de runtime da máquina) antes de começar; sem vaga no
// prazo, degrada para o modo eco com aviso — nunca bloqueia indefinidamente e nunca muda o que
// os gates verificam, só o ritmo. Stop espera por um run do MESMO alvo (repo+hash) em vez de
// duplicá-lo: a evidência dele já serve (findEvidence).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dorme, vivo } from './vigia.mjs';

const VIDA_MAXIMA_MS = 2 * 3600 * 1000;
const SONO_SONDA_MS = 500;

/** Onde ficam as vagas da máquina: runtime (some no reboot) ou override de teste. */
export function dirDeAdmissao(env = process.env) {
  return env.HARNESS_ADMISSAO || path.join(env.XDG_RUNTIME_DIR || os.tmpdir(), 'chiros-swe-loop-harness');
}

/** Teto de memória da máquina para runs pesados somados: orçamento por run × multConcorrencia. */
export function tetoDaMaquina(limits) {
  return Math.floor(limits.memoryMaxMB * (limits.multConcorrencia || 2));
}

/** Vagas vivas (dono vivo, dentro da idade máxima). Órfãs — pid morto,lease velho ou ilegível —
 *  são apagadas na varredura: um hook morto pelo host nunca segura a máquina para sempre. */
/** Lease conta como vaga viva? PID inteiro positivo, dono vivo e dentro da idade máxima. */
function leaseValido(lease, agora) {
  if (lease == null || !Number.isInteger(lease.pid) || lease.pid <= 0) return false;
  return vivo(lease.pid) && (agora - (lease.inicioMs || 0)) <= VIDA_MAXIMA_MS;
}

export function vagasAtivas(env = process.env, agora = Date.now()) {
  const dir = dirDeAdmissao(env);
  let nomes = [];
  try { nomes = fs.readdirSync(dir).filter((f) => f.startsWith('lease-') && f.endsWith('.json')); } catch { return []; }
  const vivas = [];
  for (const nome of nomes) {
    const arquivo = path.join(dir, nome);
    let lease = null;
    try { lease = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { lease = null; }
    if (!leaseValido(lease, agora)) { try { fs.rmSync(arquivo, { force: true }); } catch { /* segue */ } continue; }
    vivas.push({ ...lease, arquivo });
  }
  return vivas;
}

/** Toma a vaga deste run (lease com o pid de quem espera pelo run). Melhor-esforço: falha ao
 *  gravar = segue SEM admissão, como antes (fail-open documentado). */
export function tomarVaga({ env = process.env, limits, repo = '', hash = '', tier = '' } = {}) {
  const dir = dirDeAdmissao(env);
  const arquivo = path.join(dir, `lease-${process.pid}-${Math.random().toString(16).slice(2, 8)}.json`);
  const lease = { pid: process.pid, inicioMs: Date.now(), memoriaMB: limits.memoryMaxMB, repo, hash, tier };
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(arquivo, `${JSON.stringify(lease)}\n`);
    return { arquivo, lease };
  } catch { return { arquivo: null, lease: null }; }
}

/** Solta a vaga — no `exit` limpo do processo que a tomou. Melhor-esforço. */
export function soltarVaga(vaga) {
  if (!vaga || !vaga.arquivo) return;
  try { fs.rmSync(vaga.arquivo, { force: true }); } catch { /* segue */ }
}

/** Há vaga para MAIS este orçamento na máquina? (soma das vagas vivas contra o teto somado) */
function temVaga(env, limits) {
  const usada = vagasAtivas(env).reduce((n, v) => n + (v.memoriaMB || 0), 0);
  return usada + limits.memoryMaxMB <= tetoDaMaquina(limits);
}

/** Espera (limitada) por vaga na máquina e a toma. Sem vaga no prazo, toma com o orçamento
 *  DEGRADADO (limitesDegrade, modo eco) e avisa: `degradado: true` vira ALERTA no relatório.
 *  Prazos: hooks esperam pouco (o deadline do hook corre), CLI espera mais. */
export function pedirVaga({ env = process.env, limits, limitesDegrade, repo = '', hash = '', tier = '', esperarMs = 30_000, agora = Date.now() } = {}) {
  const inicio = agora;
  for (;;) {
    if (temVaga(env, limits)) return { ...tomarVaga({ env, limits, repo, hash, tier }), degradado: false, esperadoMs: Date.now() - inicio };
    if (Date.now() - inicio >= esperarMs) {
      const vaga = tomarVaga({ env, limits: limitesDegrade ?? limits, repo, hash, tier });
      return { ...vaga, degradado: true, esperadoMs: Date.now() - inicio };
    }
    dorme(SONO_SONDA_MS);
  }
}

/** Há run pesado EM VOO para o mesmo alvo (repo+hash)? Quem espera ignora a PRÓPRIA vaga
 *  (ignorarPid: no filho refeito do escopo, a vaga do pai é a nossa). Espera limitada. */
export function aguardarMesmoAlvo({ env = process.env, repo, hash, ignorarPid = 0, esperarMs = 20_000, agora = Date.now() } = {}) {
  const inicio = agora;
  for (;;) {
    const mesmo = vagasAtivas(env).filter((v) => v.repo === repo && v.hash === hash && v.pid !== ignorarPid);
    if (mesmo.length === 0) return { esperadoMs: Date.now() - inicio, havia: false };
    if (Date.now() - inicio >= esperarMs) return { esperadoMs: Date.now() - inicio, havia: true };
    dorme(SONO_SONDA_MS);
  }
}
