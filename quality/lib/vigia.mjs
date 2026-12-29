#!/usr/bin/env node
// Vigia de processo: um processo pequeno e destacado que mora FORA do run pesado e mata a árvore
// quando o dono morre sem limpar. Motivação medida: o host mata o hook por timeout e o gate
// refez dentro do escopo cgroup segue até o fim sozinho (órfão consumindo o orçamento da máquina
// enquanto o agente começa outro run).
//   node quality/lib/vigia.mjs <pidVigiado> <arquivoMarca> <procsFile|-> <tetoMemoriaMB|-> [intervaloMs]
// Contrato:
//  - `arquivoMarca` existe enquanto o run vive; o dono o apaga num `exit` limpo. Marca sumida =
//    término limpo → o vigia sai SEM matar nada (nunca mata árvore de run que terminou bem).
//  - `pidVigiado` morto COM a marca presente = órfão confirmado → mata as vítimas e sai.
//  - Vítimas: os PIDs de `procsFile` (o escopo cgroup do run — exato mesmo após a morte) ou, sem
//    cgroup, os descendentes de `pidVigiado` fotografados a cada volta (morto o dono, o ppid dos
//    filhos já aponta para o init — a foto de antes da morte é a única lista confiável).
//  - Com `tetoMemoriaMB` (modo orientável, sem cgroup): amostra o RSS das vítimas e mata o maior
//    consumidor quando a soma passa do teto — o cap duro que o systemd daria.
//  - Nunca escreve no stdout, nunca lança, e sai sozinho após um dia (sem vigia eterno).
// O próprio vigia nunca entra na lista de vítimas: ele pode estar no mesmo escopo que o run.
import fs from 'node:fs';
import { isMain } from './is-main.mjs';

const DIA_MS = 24 * 3600 * 1000;
const GRACE_ORFAO_MS = 1500;

/** Processo vivo? (kill 0 não mata: só pergunta) */
export function vivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Sono síncrono curto (Atomics.wait não rouba o evento de ninguém; padrão de state.mjs). */
export const dorme = (ms) => {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* segue sem dormir */ }
};

/** Linhas de /proc: `pid (comm) estado ppid …`. Parse pelo ÚLTIMO ')' — comm pode conter ')' e espaço. */
function parseStat(linha) {
  const texto = String(linha).trim();
  const fim = texto.lastIndexOf(')');
  if (fim < 0) return null;
  const campos = texto.slice(fim + 2).split(' ');
  const pid = Number(texto.slice(0, texto.indexOf(' ')));
  if (!Number.isInteger(pid) || campos.length < 2) return null;
  return { pid, estado: campos[0], ppid: Number(campos[1]) };
}

/** PIDs vivos, sem zumbis. */
export function processos(linhas) {
  const out = [];
  for (const linha of linhas) {
    const p = parseStat(linha);
    if (p && p.estado !== 'Z') out.push(p);
  }
  return out;
}

/** Descendentes de `pid` (filhos, netos e além) a partir das linhas de /proc. Puro. */
export function descendentes(linhas, pid) {
  const filhos = new Map();
  for (const p of processos(linhas)) {
    if (!filhos.has(p.ppid)) filhos.set(p.ppid, []);
    filhos.get(p.ppid).push(p.pid);
  }
  const out = [];
  const fila = [pid];
  while (fila.length) {
    const atual = fila.pop();
    for (const f of filhos.get(atual) ?? []) { out.push(f); fila.push(f); }
  }
  return out;
}

/** RSS de um pid em MB (statm, campo 0 em páginas de 4 KiB); 0 quando ilegível. */
export function rssMB(pid) {
  try {
    const campos = fs.readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(' ');
    return Math.round((Number(campos[0]) * 4096) / 1024 / 1024);
  } catch { return 0; }
}

/** O maior consumidor da lista (empate: o primeiro — determinístico). */
export function maiorConsumidor(pids) {
  let maior = null;
  let rss = 0;
  for (const pid of pids) {
    const m = rssMB(pid);
    if (m > rss) { maior = pid; rss = m; }
  }
  return maior;
}

function lerLinhas(arquivo) {
  try { return fs.readFileSync(arquivo, 'utf8').split('\n'); } catch { return []; }
}

/** Linhas `pid (comm) estado ppid …` de TODOS os processos: um `<pid>/stat` por pid numérico de /proc. */
function linhasDeProc() {
  try {
    return fs.readdirSync('/proc')
      .filter((d) => /^\d+$/.test(d))
      .map((d) => { try { return fs.readFileSync(`/proc/${d}/stat`, 'utf8'); } catch { return ''; } })
      .filter(Boolean);
  } catch { return []; }
}

/** PIDs do cgroup.procs (cada linha é um pid), sem o próprio vigia. */
function pidsDoCgroup(procsFile) {
  return lerLinhas(procsFile)
    .map((l) => Number(l.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
}

/** Vítimas do modo sem cgroup: descendentes do pid vigiado, sem o próprio vigia. */
function pidsDescendentes(watchPid) {
  return descendentes(linhasDeProc(), watchPid).filter((pid) => pid !== process.pid);
}

function matar(pids) {
  let mortos = 0;
  for (const pid of pids) {
    try { process.kill(pid, 'SIGKILL'); mortos++; } catch { /* já morreu ou não é nosso */ }
  }
  return mortos;
}

function apagar(arquivo) {
  try { fs.rmSync(arquivo, { force: true }); } catch { /* melhor-esforço */ }
}

/** Órfão confirmado (dono morto com marca presente): mata a última árvore fotografada e limpa a marca. */
function mataOrfaos(arvore, marcador) {
  dorme(GRACE_ORFAO_MS);
  if (!fs.existsSync(marcador)) return 'limpo';
  matar(arvore);
  apagar(marcador);
  return 'orfao';
}

/** A soma do RSS das vítimas passou do teto? (modo orientável — é o cap duro que o systemd daria) */
function tetoEstourado({ pids, tetoMemoriaMB }) {
  if (!(tetoMemoriaMB > 0)) return false;
  const soma = pids.reduce((n, pid) => n + rssMB(pid), 0);
  return soma > tetoMemoriaMB;
}

/** Vítimas vigiadas agora: os PIDs do escopo cgroup, ou os descendentes do pid vigiado. */
function vitimas({ watchPid, procsFile }) {
  return procsFile ? pidsDoCgroup(procsFile) : pidsDescendentes(watchPid);
}

/**
 * Loop do vigia. A árvore é FOTOGRAFADA a cada volta enquanto o dono vive — morto o dono, os filhos
 * são reparenteados ao init e o ppid deixa de apontar para ele (medido), então a foto é a única
 * lista confiável no modo sem cgroup; com escopo cgroup, `cgroup.procs` segue exato após a morte.
 * Devolve o motivo da saída: 'limpo' (marca sumiu), 'orfao' (dono morto, árvore morta),
 * 'memoria' (teto estourado e o maior consumidor morreu) ou 'vida' (teto de um dia).
 */
export function vigiar({ watchPid, marcador, procsFile, tetoMemoriaMB, intervaloMs = 1000, agora = Date.now() }) {
  const inicio = agora;
  let arvore = [];
  for (;;) {
    if (!fs.existsSync(marcador)) return 'limpo';
    if (!vivo(watchPid)) return mataOrfaos(arvore, marcador);
    arvore = vitimas({ watchPid, procsFile });
    if (tetoEstourado({ pids: arvore, tetoMemoriaMB })) {
      const maior = maiorConsumidor(arvore);
      if (maior) { matar([maior]); return 'memoria'; }
    }
    if (Date.now() - inicio > DIA_MS) return 'vida';
    dorme(intervaloMs);
  }
}

function numeroOuNulo(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** CLI: argumentos posicionais; qualquer falha é silenciosa (hook de infraestrutura, não de gate). */
if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const watchPid = numeroOuNulo(args[0]);
  const marcador = args[1] ?? '';
  if (watchPid && marcador) {
    try {
      vigiar({
        watchPid,
        marcador,
        procsFile: args[2] && args[2] !== '-' ? args[2] : null,
        tetoMemoriaMB: numeroOuNulo(args[3]) ?? 0,
        intervaloMs: numeroOuNulo(args[4]) ?? 1000,
      });
    } catch { /* vigia é melhor-esforço: nunca derruba quem o chamou */ }
  }
}
