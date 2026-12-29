// Teto de recursos dos gates e do build do graphify: poupar CPU e memória mesmo que demore
// mais, sem mudar o que é verificado. Quatro camadas que se reforçam:
//  1. escopo cgroup do systemd (--user --scope): MemoryMax é o teto duro (estourou, o processo é
//     encerrado na hora e o gate REPROVA com tool.oom) e CPUQuota limita os núcleos, para toda a
//     árvore. NÃO usar MemoryHigh: sem swap ele estrangula em vez de matar e o gate fica rastejando
//     por minutos sem terminar (medido: >40 s preso contra 0,14 s para morrer só com MemoryMax);
//  2. processos do harness são os primeiros sacrificados pelo kernel (OOMScoreAdjust): quando a
//     memória acaba por qualquer motivo, quem morre é o worker do gate — nunca o IDE;
//  3. prioridade mínima (nice, ionice idle) e limites por ferramenta (workers, heap do Node,
//     GC do .NET), via variáveis de ambiente e flags;
//  4. os tetos de tempo dos gates escalam por `timeFactor`, para que um gate lento não estoure
//     o prazo e vire "não medido" (isso seria um bypass disfarçado).
// Sem systemd-run/cgroup (macOS, contêiner, sem sessão de usuário): segue com 2–4 e avisa; o
// vigia (quality/lib/vigia.mjs) observa o RSS da árvore e mata o maior consumidor no teto.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sondarCapacidade, lerRecursosLocais, resolverLimites, POLITICA_PADRAO } from './recursos.mjs';
import { pedirVaga, soltarVaga } from './admissao.mjs';
import { dirDeEstado } from './estado.mjs';

const CONFIG = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'config', 'resources.json');
const VIGIA_MJS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vigia.mjs');
/** A raiz do repo do ENGINE (lib → quality → repo): âncora do estado do vigia, imune a QUALITY_ROOT. */
const RAIZ_DO_ENGINE = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const OOM_SCORE_ADJ = 500;

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : fallback);

let capacidadeCache;
/** Capacidade da máquina, medida UMA vez por processo: a fração da RAM total é estável entre
 *  rodadas e recalcular a cada passo só custaria I/O (childEnv é chamado por passo). */
function capacidadeDaMaquina() {
  if (capacidadeCache === undefined) capacidadeCache = sondarCapacidade();
  return capacidadeCache;
}

/** Configuração efetiva: política do repo (frações e tetos) + arquivo local da máquina + env
 *  QUALITY_*, sobre a capacidade medida. `enabled: false` em CI ou com QUALITY_RESOURCES=off. */
export function loadLimits(env = process.env) {
  let arquivo = {};
  try { arquivo = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { /* usa a política padrão */ }
  const politica = { ...POLITICA_PADRAO, ...arquivo };
  const capacidade = capacidadeDaMaquina();
  const resolvido = resolverLimites({ env, local: lerRecursosLocais(env), politica, capacidade });
  return {
    enabled: env.QUALITY_RESOURCES !== 'off',
    emCI: env.CI === 'true',
    modo: resolvido.modo,
    memoryMaxMB: resolvido.memoriaMaxMB,
    cpuQuotaPercent: resolvido.cpuQuotaPercent,
    workers: resolvido.workers,
    grupos: resolvido.grupos,
    concTestes: resolvido.concTestes,
    nodeHeapMB: resolvido.nodeHeapMB,
    nice: Math.min(19, Math.max(0, positive(politica.nice, 19))),
    timeFactor: resolvido.fatorTempo,
    toolHeapMB: { ...politica.toolHeapMB },
    multConcorrencia: positive(politica.multConcorrencia, 2),
    origem: resolvido.origem,
    capacidade,
  };
}

/** Os limites já estão valendo neste processo (ele roda dentro do escopo ou já se limitou)? */
export const isLimited = (env = process.env) => env.QUALITY_LIMITED === '1';

/** Fator de escala dos tetos de tempo: 1 sem limites, `timeFactor` com limites. Em CI vale 1:
 *  o runner não divide a máquina com um IDE, não há por que compensar. */
export function timeFactor(env = process.env) {
  const limits = loadLimits(env);
  if (!limits.enabled || !isLimited(env)) return 1;
  return limits.emCI ? 1 : limits.timeFactor;
}

/** Flags de paralelismo por ferramenta; vazias quando os limites estão desligados. */
export function workerFlags(env = process.env) {
  const limits = loadLimits(env);
  if (!limits.enabled || !isLimited(env)) return { vitest: [], flutter: [], nodeTest: [], dotnetBuild: [] };
  const n = String(limits.workers);
  return {
    vitest: [`--maxWorkers=${n}`],
    flutter: [`--concurrency=${n}`],
    nodeTest: [`--test-concurrency=${n}`],
    dotnetBuild: ['-m:1', '-p:UseSharedCompilation=false'],
  };
}

/** Variáveis de ambiente para os processos filhos (heap do Node, threads, GC do .NET); `tool` escolhe o heap da ferramenta. */
export function childEnv(env = process.env, tool = null) {
  const limits = loadLimits(env);
  if (!limits.enabled || !isLimited(env)) return {};
  const nodeOptions = env.NODE_OPTIONS ?? '';
  const heapMB = positive(env.QUALITY_NODE_HEAP_MB, limits.toolHeapMB[tool] ?? limits.nodeHeapMB);
  const heap = /--max-old-space-size=/.test(nodeOptions) ? nodeOptions : `${nodeOptions} --max-old-space-size=${heapMB}`.trim();
  return {
    NODE_OPTIONS: heap,
    UV_THREADPOOL_SIZE: String(limits.workers),
    DOTNET_gcServer: '0',
    DOTNET_GCHeapHardLimit: `0x${Math.floor((limits.memoryMaxMB * 1024 * 1024) / 2).toString(16)}`,
    MSBUILDDISABLENODEREUSE: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  };
}

/** Argumentos do systemd-run que criam o escopo com teto de memória e CPU. */
export function scopeArgs(limits) {
  return [
    '--user', '--scope', '--quiet',
    '-p', `MemoryMax=${limits.memoryMaxMB}M`,
    '-p', 'MemorySwapMax=0',
    // Padrão (stop): ao matar UM processo por memória o systemd derruba o escopo INTEIRO, inclusive o
    // próprio run.mjs, e nenhum gate é reportado. `continue` mata só o culpado e o gate reprova (tool.oom).
    '-p', 'OOMPolicy=continue',
    // OOMScoreAdjust NÃO vai aqui: systemd antigo rejeita a propriedade e o probe cairia para o modo
    // orientável em toda máquina assim. O sacrifício ao kernel vale do mesmo jeito: o filho refeito
    // escreve /proc/self/oom_score_adj (lowerPriority) e TODOS os workers herdam.
    '-p', `CPUQuota=${limits.cpuQuotaPercent}%`,
  ];
}

let probed;
/** O systemd-run consegue criar um escopo de usuário com limites aqui? (testa uma vez por processo) */
export function scopeAvailable(limits, env = process.env) {
  if (probed !== undefined) return probed;
  const r = spawnSync('systemd-run', [...scopeArgs(limits), 'true'], { env, stdio: 'ignore', timeout: 10_000 });
  return (probed = r.status === 0);
}

/** Orçamento de um hook que roda gates pesados: nunca passa do prazo do hook (HOOK_TIMEOUT_MS,
 *  que o bridge do Cline informa; o padrão cobre o timeout de 300 s do Stop no settings.json),
 *  com piso de 30 s para caber ao menos os gates rápidos. */
export function orcamentoDeHook(env = process.env, tetoMs = 240_000) {
  const prazo = Number(env.HOOK_TIMEOUT_MS);
  const limite = Number.isFinite(prazo) && prazo > 0 ? Math.min(tetoMs, prazo - 15_000) : tetoMs;
  return Math.max(30_000, limite);
}

/** Prioridade mínima de CPU e de disco e sacrifício ao kernel (os filhos herdam). Melhor esforço. */
function lowerPriority(limits = loadLimits()) {
  if (!limits.enabled) return;
  try { os.setPriority(0, limits.nice); } catch { /* sem permissão ou plataforma sem suporte */ }
  try { fs.writeFileSync('/proc/self/oom_score_adj', String(OOM_SCORE_ADJ)); } catch { /* sem /proc (macOS) */ }
  try { spawnSync('ionice', ['-c', '3', '-p', String(process.pid)], { stdio: 'ignore', timeout: 3000 }); } catch { /* ionice ausente */ }
}
// ------------------------------------------------------------------ vigia de órfãos
// O host mata o hook por timeout e o run refeito dentro do escopo segue sozinho (medido). A marca
// existe enquanto o run vive e é apagada num exit limpo; marca órfã = o vigia mata a árvore.

function marcaDoVigia(env, pid) {
  // Âncora fixa no repo do ENGINE (não QUALITY_ROOT: a marca do vigia é do motor, não do repo alvo).
  return path.join(dirDeEstado(env, RAIZ_DO_ENGINE), 'vigia', `${pid}.json`);
}

function criarMarca(env, pid) {
  const f = marcaDoVigia(env, pid);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify({ pid, inicio: new Date().toISOString() })}\n`);
  } catch { return null; }
  return f;
}

function apagarNaSaida(marca) {
  if (!marca) return;
  process.on('exit', () => { try { fs.rmSync(marca, { force: true }); } catch { /* melhor-esforço */ } });
}

/**
 * Nome do escopo transitório que o systemd-run cria para um run — três formatos medidos: `run-<n>.scope`
 * (systemd antigo), `run-r<32 hex>.scope` (systemd 255, esta máquina) e `run-p<pid>-i<inode>.scope`
 * (systemd 256 em diante, runner do GitHub). Só estes são do harness: qualquer outro cgroup (o do IDE,
 * por exemplo) fica fora.
 */
export const ESCOPO_RUN = /\/run-(?:r[0-9a-f]{32}|p\d+-i\d+|\d+)\.scope$/;

/** cgroup.procs do escopo transitório DESTE run (run-*.scope criado pelo systemd-run), só quando
 *  este processo é o filho refeito (QUALITY_WATCH_PID presente). Qualquer OUTRO cgroup devolve
 *  null — em modo orientável o hook vive dentro do escopo do próprio IDE, e matar os PIDs dele
 *  mataria o hospedeiro: aí o vigia usa descendentes do pid vigiado, nunca o escopo alheio. */
function procsDoEscopoProprio(env = process.env) {
  if (!env.QUALITY_WATCH_PID) return null;
  try {
    const cg = fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split(':').pop();
    if (!cg || !ESCOPO_RUN.test(cg)) return null;
    const f = `/sys/fs/cgroup${cg}/cgroup.procs`;
    return fs.existsSync(f) ? f : null;
  } catch { return null; }
}

/** Este processo corre DENTRO do escopo de um run do harness (ex.: `node quality/run.mjs --relatorio`)?
 *  Testes cuja premissa é "sem escopo próprio" (advisory, capacidade da máquina, CI sem cgroup) se
 *  pulam com motivo quando é true: aninhado no próprio escopo a premissa não vale. */
export function dentroDoEscopoDoHarness() {
  try { return ESCOPO_RUN.test(fs.readFileSync('/proc/self/cgroup', 'utf8').trim()); } catch { return false; }
}

/** Vigia destacado: com escopo próprio mata pelos PIDs dele; senão vigia descendentes e, sem
 *  cgroup (sem cap duro), também observa o RSS da árvore e mata o maior consumidor no teto. */
function armarVigia(limits, env = process.env) {
  const watchPid = positive(env.QUALITY_WATCH_PID, 0) || process.pid;
  const marca = criarMarca(env, watchPid) ?? marcaDoVigia(env, watchPid);
  apagarNaSaida(marca);
  const procsFile = procsDoEscopoProprio(env);
  const teto = procsFile ? null : limits.memoryMaxMB;
  try {
    spawn(process.execPath, [VIGIA_MJS, String(watchPid), marca, procsFile ?? '-', teto ? String(teto) : '-'], {
      detached: true,
      stdio: 'ignore',
      env: { ...env, QUALITY_LIMITED: '1' },
    }).unref();
  } catch { /* vigia é melhor-esforço: a execução segue sem ele */ }
}

/** Ramo "já limitado" (filho refeito no escopo, ou advisory que se marcou): aplica prioridade e arma o vigia. */
function seguirLimitado(limits, env, vigiar) {
  lowerPriority(limits);
  if (vigiar) armarVigia(limits, env);
}

/** Ramo CI: PERFIS de recursos (workers, heap, concorrência dos self-tests) valendo sem escopo,
 *  sem nice e sem fator de tempo — runners não dividem a máquina com um IDE, mas também são as
 *  máquinas MENORES do circuito: sem teto eles abriam núcleos-1 workers e estouravam. */
function seguirEmCI(env) {
  process.env.QUALITY_LIMITED = '1';
}

/** Toma a vaga da admissão e a solta no exit limpo (o lease morre com quem espera pelo run). */
function admitir(limits, limitesDegrade, env, stderr) {
  const hook = Number(env.HOOK_TIMEOUT_MS) > 0;
  const vaga = pedirVaga({
    env,
    limits,
    limitesDegrade,
    repo: env.QUALITY_ADMISSAO_REPO ?? '',
    hash: env.QUALITY_ADMISSAO_HASH ?? '',
    tier: env.QUALITY_ADMISSAO_TIER ?? '',
    esperarMs: hook ? 10_000 : 30_000,
  });
  process.on('exit', () => soltarVaga(vaga));
  if (vaga.degradado) {
    stderr.write(`Aviso: sem vaga livre para o orçamento cheio (${vaga.esperadoMs} ms esperados); seguindo em modo eco.\n`);
    return {
      limites: limitesDegrade,
      envDegrade: { QUALITY_MODO: 'eco', QUALITY_DEGRADADO: '1', QUALITY_ESPERADO_MS: String(vaga.esperadoMs) },
    };
  }
  return { limites: limits, envDegrade: {} };
}

/** Relança este CLI dentro do escopo cgroup e encerra com o código dele. */
function refazerNoEscopo(limits, argv, env, extraEnv) {
  apagarNaSaida(criarMarca(env, process.pid));
  const childEnvVars = { ...env, QUALITY_LIMITED: '1', QUALITY_WATCH_PID: String(process.pid), ...(extraEnv ?? {}) };
  const r = spawnSync('systemd-run', [...scopeArgs(limits), 'nice', '-n', String(limits.nice), process.execPath, ...argv], { stdio: 'inherit', env: childEnvVars });
  process.exit(r.status ?? (r.signal === 'SIGKILL' ? 137 : 1));
}

/** Sem cgroup: marca o processo como limitado, aplica prioridade e segue (o vigia cobre o teto). */
function seguirOrientavel(limits, env, stderr, vigiar, extraEnv) {
  stderr.write('Aviso: escopo cgroup indisponível (systemd-run --user); seguindo sem teto rígido de memória, só com prioridade mínima, workers e heap limitados.\n');
  process.env.QUALITY_LIMITED = '1';
  for (const [k, v] of Object.entries(extraEnv ?? {})) process.env[k] = v;
  lowerPriority(limits);
  if (vigiar) armarVigia(limits, env);
}

/**
 * Chamar no início de um CLI pesado. Com limites ligados e fora do escopo, relança o próprio
 * CLI dentro do escopo cgroup e sai com o código dele; sem cgroup, aplica prioridade e variáveis
 * e segue. `vigiar` arma o vigia de órfãos; `repo`/`hash`/`tier` entram na vaga da admissão.
 * Devolve true quando o processo deve continuar a execução normal.
 */
export function enforceLimits({ argv = process.argv.slice(1), env = process.env, stderr = process.stderr, vigiar = false, repo = '', hash = '', tier = '' } = {}) {
  const limits = loadLimits(env);
  if (!limits.enabled) return true;
  if (isLimited(env)) { seguirLimitado(limits, env, vigiar); return true; }
  if (limits.emCI) { seguirEmCI(env); return true; }
  return seguirAdmitido({ argv, env, stderr, vigiar, repo, hash, tier, limits });
}

/** Ramo "fora do escopo e fora do CI": toma a vaga da admissão (degradando para eco se preciso)
 *  e segue orientável ou reexecuta dentro do escopo cgroup. */
function seguirAdmitido({ argv, env, stderr, vigiar, repo, hash, tier, limits }) {
  const limitesDegrade = loadLimits({ ...env, QUALITY_MODO: 'eco' });
  const admission = admitir(limits, limitesDegrade, env, stderr, { repo, hash, tier });
  if (scopeAvailable(admission.limites, env)) refazerNoEscopo(admission.limites, argv, env, admission.envDegrade);
  seguirOrientavel(admission.limites, env, stderr, vigiar, admission.envDegrade);
  return true;
}

/** Quantas vezes o kernel encerrou processos DESTE escopo por falta de memória (memory.events); null se ilegível. */
export function cgroupOomKills() {
  try {
    const cg = fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split(':').pop();
    const events = fs.readFileSync(`/sys/fs/cgroup${cg}/memory.events`, 'utf8');
    const m = /^oom_kill (\d+)$/m.exec(events);
    return m ? Number(m[1]) : 0;
  } catch { return null; }
}

/** O Node encerrou por estourar o próprio heap (--max-old-space-size), sem relação com a cgroup. */
export const isHeapOom = (r) => /JavaScript heap out of memory/i.test(`${(r && r.stderr) || ''}${(r && r.stdout) || ''}`.slice(-4000));

/** O filho foi morto por falta de memória (cgroup, kernel ou heap do V8)? Heurística: prefira cgroupOomKills. */
export function isOutOfMemory(r) {
  if (!r) return false;
  if (r.code === 137 || r.code === 134 || r.signal === 'SIGKILL') return true;
  return /JavaScript heap out of memory|Cannot allocate memory|std::bad_alloc|OutOfMemory/i.test(`${r.stderr ?? ''}${r.stdout ?? ''}`.slice(-4000));
}
