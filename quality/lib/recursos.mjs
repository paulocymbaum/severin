// Capacidade da máquina e derivação do orçamento de recursos (docs/harness/10).
// O teto deixa de ser constante calibrada numa máquina só: SONDA a capacidade (RAM, CPUs, cgroup
// do pai) → DERIVA um orçamento seguro → RESOLVE por precedência (env QUALITY_* > arquivo local
// da máquina > derivado). Determinístico e testável: só `sondarCapacidade` e o arquivo local
// fazem I/O — o resto é puro e coberto por tabela em quality/test/recursos.test.mjs.
// Arquivo local (propriedade do dono, sobrevive a re-init e upgrade do harness):
//   ~/.config/chiros-swe-loop-harness/recursos.json  (HARNESS_RECURSOS aponta outro caminho)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SCHEMA_RECURSOS = 1;

/** Política de recursos do harness (o arquivo do repo sobrescreve campo a campo). Frações e
 *  tetos, nunca valores absolutos: o valor efetivo é derivado da máquina de quem executa. */
export const POLITICA_PADRAO = {
  fracaoMemoria: 0.2,   // da RAM total (estável entre rodadas)
  fracaoLivre: 0.4,     // do disponível AGORA (protege o IDE e o navegador abertos)
  fracaoCpu: 0.25,      // núcleos → CPUQuota e workers
  reservaMB: 1024,      // o resto da máquina nunca desce abaixo disso antes do cálculo
  memoriaMinMB: 1024,
  memoriaMaxMB: 6144,
  cpuMinPct: 100,
  cpuMaxPct: 400,
  gruposMax: 4,
  workersMax: 4,
  concTestesMax: 6,
  heapMinMB: 256,
  heapMaxMB: 3072,
  fatorTempoMax: 4,
  multConcorrencia: 2,  // teto da máquina para runs pesados SOMADOS (admissão): orçamento × isto
  nice: 19,
  toolHeapMB: { tsc: 2048 },
};

const MODOS = { eco: 0.5, padrao: 1, desempenho: 1.5 };
const LER = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const dorme = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* segue */ } };
const positivo = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : fallback);
const dentro = (v, min, max) => Math.min(Math.max(v, min), max);

/** MemAvailable do host (meminfo — desconta cache recuperável, que freemem não desconta). MB. */
export function memoriaDisponivelMB() {
  const m = /^MemAvailable:\s+(\d+) kB/m.exec(LER('/proc/meminfo') ?? '');
  return m ? Math.floor(Number(m[1]) / 1024) : Math.floor(os.freemem() / 1024 / 1024);
}

function swapTotalMB() {
  const m = /^SwapTotal:\s+(\d+) kB/m.exec(LER('/proc/meminfo') ?? '');
  return m ? Math.floor(Number(m[1]) / 1024) : 0;
}

/** memory.max do cgroup v2 DESTE processo (contêiner/WSL/sessão limitada) em MB; null quando ilimitado. */
export function cgroupPaiMB() {
  try {
    const cg = fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split(':').pop();
    const v = fs.readFileSync(`/sys/fs/cgroup${cg}/memory.max`, 'utf8').trim();
    if (!v || v === 'max') return null;
    return Math.floor(Number(v) / 1024 / 1024);
  } catch { return null; }
}

/** Retrato factual da máquina — nada aqui é opinião. Livre = mínimo de 3 amostras (a leitura
 *  única pode pegar um instante de pico). Este processo herda o limite do pai quando existe. */
export function sondarCapacidade() {
  let livre = memoriaDisponivelMB();
  for (let i = 0; i < 2; i++) { dorme(150); livre = Math.min(livre, memoriaDisponivelMB()); }
  return {
    ramTotalMB: Math.floor(os.totalmem() / 1024 / 1024),
    ramLivreMB: livre,
    swapMB: swapTotalMB(),
    cpus: os.availableParallelism(),
    cgroupPaiMB: cgroupPaiMB(),
  };
}

/** Orçamento derivado da capacidade e do modo. Puro: mesma entrada → mesmo orçamento.
 *  Consistência embutida: grupos × heap × 1,5 ≤ teto de memória (heap por filho nunca esgota
 *  o teto com grupos em voo — a incoerência antiga: heap 1536 × 10 grupos sob teto de 3072). */
export function derivarOrcamento(capacidade, politica = POLITICA_PADRAO, modo = 'padrao') {
  const fator = MODOS[modo] ?? 1;
  const memoria = memoriaDoOrcamento(capacidade, politica, fator);
  const nucleos = Math.max(1, Math.floor((capacidade.cpus || 1) * politica.fracaoCpu * fator));
  const cpuQuotaPercent = dentro(nucleos * 100, politica.cpuMinPct, Math.min(politica.cpuMaxPct, (capacidade.cpus || 1) * 100));
  const workers = dentro(nucleos, 1, politica.workersMax);
  const nodeHeapMB = dentro(Math.floor(memoria / (workers * 1.5)), politica.heapMinMB, politica.heapMaxMB);
  const grupos = dentro(Math.floor(memoria / Math.floor(nodeHeapMB * 1.5)), 1, politica.gruposMax);
  return {
    memoriaMaxMB: memoria,
    cpuQuotaPercent,
    workers,
    nodeHeapMB,
    grupos,
    concTestes: dentro(nucleos + 1, 2, politica.concTestesMax),
    fatorTempo: dentro(Math.round(((capacidade.cpus || 1) * 0.5) / Math.max(1, cpuQuotaPercent / 100)), 1, politica.fatorTempoMax),
  };
}

/** Teto de memória do run: fração do total (estável) contra fração do que sobrou agora (protege
 *  o IDE), no modo, entre piso e teto — e nunca acima do memory.max herdado do cgroup do pai. */
function memoriaDoOrcamento(capacidade, politica, fator) {
  const porTotal = Math.floor((capacidade.ramTotalMB || 0) * politica.fracaoMemoria);
  const sobra = Math.max(0, (capacidade.ramLivreMB || 0) - politica.reservaMB);
  const porLivre = Math.floor(sobra * politica.fracaoLivre);
  const tetoMaquina = Math.min(politica.memoriaMaxMB, capacidade.cgroupPaiMB ?? politica.memoriaMaxMB);
  return dentro(Math.floor(Math.min(porTotal, porLivre) * fator), politica.memoriaMinMB, tetoMaquina);
}

/** Um campo do orçamento: env QUALITY_* > sobrescrita do arquivo local > derivado. Inválido
 *  (não numérico positivo) cai para a fonte seguinte. Devolve [valor, origem]. */
function campoDo(campo, chaveEnv, env, sobrescritas, derivado) {
  const doEnv = positivo(env[chaveEnv], 0);
  const doLocal = positivo(sobrescritas[campo], 0);
  if (doEnv) return [doEnv, 'env'];
  if (doLocal) return [doLocal, 'arquivo-local'];
  return [derivado[campo], 'derivado'];
}

function modoEfetivoDe(env, local, padrao) {
  return positivoTexto(env.QUALITY_MODO) || modoDe(local) || (MODOS[padrao] ? padrao : 'padrao');
}

function sobrescritasDe(local) {
  if (local && local.sobrescritas != null && typeof local.sobrescritas === 'object') return local.sobrescritas;
  return {};
}

/** Precedência por campo: env QUALITY_* > sobrescritas do arquivo local > derivado. Inválido
 *  cai para a fonte seguinte (mesma regra do `positive()` antigo). Cada campo carrega a origem. */
export function resolverLimites({ env = {}, local = null, politica = POLITICA_PADRAO, capacidade, modo = 'padrao' } = {}) {
  const modoEfetivo = modoEfetivoDe(env, local, modo);
  const sobrescritas = sobrescritasDe(local);
  const derivado = derivarOrcamento(capacidade, politica, modoEfetivo);
  const origem = {};
  const valores = {};
  const CAMPOS = [
    ['memoriaMaxMB', 'QUALITY_MEM_MAX_MB'], ['cpuQuotaPercent', 'QUALITY_CPU_QUOTA'],
    ['workers', 'QUALITY_WORKERS'], ['nodeHeapMB', 'QUALITY_NODE_HEAP_MB'],
    ['grupos', 'QUALITY_GRUPOS'], ['concTestes', 'QUALITY_CONC_TESTES'], ['fatorTempo', 'QUALITY_TIME_FACTOR'],
  ];
  for (const [campo, chaveEnv] of CAMPOS) {
    const [valor, fonte] = campoDo(campo, chaveEnv, env, sobrescritas, derivado);
    valores[campo] = valor;
    origem[campo] = fonte;
  }
  return { modo: modoEfetivo, ...valores, origem };
}

function positivoTexto(v) {
  return typeof v === 'string' && MODOS[v] ? v : null;
}

function modoDe(local) {
  return local && typeof local.modo === 'string' && MODOS[local.modo] ? local.modo : null;
}

/** Onde mora o arquivo local da máquina (dono edita modo e sobrescritas; init/doctor gravam). */
export function arquivoRecursos(env = process.env) {
  if (env.HARNESS_RECURSOS) return env.HARNESS_RECURSOS;
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'chiros-swe-loop-harness', 'recursos.json');
}

/** Arquivo local legível e no schema; corrompido ou de outra versão = null (cai no derivado). */
export function lerRecursosLocais(env = process.env) {
  const raw = LER(arquivoRecursos(env));
  if (!raw) return null;
  try {
    const dados = JSON.parse(raw);
    if (dados == null || typeof dados !== 'object' || dados.schemaVersion !== SCHEMA_RECURSOS) return null;
    return dados;
  } catch { return null; }
}

/** Grava a capacidade detectada + modo. NUNCA sobrescreve arquivo existente sem `forcar`
 *  (a escolha do dono sobrevive a init/upgrade). Devolve o caminho gravado ou null.
 *  Alvos em filesystem virtual (/proc, /sys, /dev) são recusados sem tentar: mkdir recursivo
 *  DENTRO do procfs TRAVA neste kernel (medido) — e try/catch não salva de travar. */
export function gravarRecursosLocais(env = process.env, dados = {}, { forcar = false } = {}) {
  const arquivo = arquivoRecursos(env);
  if (!forcar && fs.existsSync(arquivo)) return null;
  if (/^\/(proc|sys|dev)\//.test(arquivo)) return null;
  const completo = { schemaVersion: SCHEMA_RECURSOS, gravadoEm: new Date().toISOString(), modo: 'padrao', sobrescritas: {}, ...dados };
  try {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    const tmp = `${arquivo}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(completo, null, 2)}\n`);
    fs.renameSync(tmp, arquivo);
    return arquivo;
  } catch { return null; }
}

/** Linha de resumo para o doctor e o contexto de sessão: o número e de onde ele veio. */
export function resumoRecursos({ limites, politica = POLITICA_PADRAO } = {}) {
  const c = limites.capacidade || {};
  const gb = (mb) => (mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const pai = c.cgroupPaiMB == null ? 'ilimitado' : `${c.cgroupPaiMB} MB`;
  const origemChaves = Object.keys(limites.origem ?? {});
  const origemTexto = origemChaves.map((k) => `${k}=${limites.origem[k]}`).join(', ');
  // Aceita a forma do resolverLimites (fatorTempo, memoriaMaxMB) e a do loadLimits (timeFactor, memoryMaxMB).
  const fator = limites.fatorTempo ?? limites.timeFactor;
  const teto = limites.memoryMaxMB ?? limites.memoriaMaxMB;
  return {
    linhaMaquina: `RAM ${gb(c.ramTotalMB)} GB total / ${gb(c.ramLivreMB)} GB livre · ${c.cpus} CPUs · cgroup do pai: ${pai}`,
    linhaOrcamento: `modo ${limites.modo} → teto ${teto} MB · CPU ${limites.cpuQuotaPercent}% · ${limites.grupos} grupos · heap ${limites.nodeHeapMB} MB · self-tests conc. ${limites.concTestes} · fator de tempo ${fator}`,
    linhaOrigem: `origem: ${origemTexto || 'todos derivados'} · política: fração de memória ${politica.fracaoMemoria}, de CPU ${politica.fracaoCpu}`,
  };
}
