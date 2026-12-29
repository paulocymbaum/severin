// Loop de convergência determinístico (R-loop): um MANIFESTO mapeia as etapas — cada uma com um
// comando de verificação (exit 0 = sem pendências) e, opcionalmente, um comando de correção —
// e cada tick executa UMA ação na ordem do manifesto. Estado persiste em quality/.state/loop/
// para retomar de onde parou. Terminações explícitas (nunca loop infinito):
//   pronto     todas as etapas convergidas (zero pendências)
//   bloqueada  etapa falhou sem correção mapeada (ou tentativas esgotadas) — exige humano/agente
//   teto       tetoTicks esgotado sem convergir — pendências seguem abertas e mapeadas
// Determinismo: verificar/corrigir são ARRAYS de argumentos do manifesto (sem shell, sem
// heurística no motor); mesma entrada → mesma sequência de ticks. Agente controla o ritmo com
// --tick (um passo por chamada) ou deixa o modo automático rodar até a terminação.
import fs from 'node:fs';
import path from 'node:path';
import { run, readJson, writeJson, repoRoot, stateDir } from './util.mjs';
import { workerFlags } from './limits.mjs';

/** Manifesto padrão, com a concorrência dos self-tests presa aos workers (mesma regra do relatório). */
export function manifestoPadrao() {
  return {
    id: 'convergencia',
    nome: 'Convergência de qualidade do núcleo',
    tetoTicks: 8,
    pasta: 'docs/loop',
    etapas: [
      { id: 'gates', nome: 'Gates rápidos sem reprovação', verificar: ['node', 'quality/run.mjs', '--tier', 'rapido'], corrigir: ['node', 'quality/run.mjs', '--fix'], tentativas: 3 },
      ...(fs.existsSync(path.join(repoRoot(), 'quality', 'test'))
        ? [{ id: 'testes', nome: 'Self-tests do núcleo', verificar: ['node', '--test', ...workerFlags().nodeTest, 'quality/test/*.test.mjs'], corrigir: [], tentativas: 1 }]
        : []),
    ],
  };
}

/** Manifesto padrão avaliado na carga do módulo (compatibilidade: docs e testes o citam). */
export const MANIFESTO_PADRAO = manifestoPadrao();

const TETO_MS_PADRAO = 600_000;
const TETO_MS_MINIMO = 100;
const PASTA_PADRAO = 'docs/loop';

const STATUS = { PENDENTE: 'pendente', CONVERGIDA: 'convergida', BLOQUEADA: 'bloqueada' };
const AGUARDANDO = { VERIFICAR: 'verificar', CORRIGIR: 'corrigir' };
const TETO_MS_COMANDO = 600_000;

const ehLista = (v) => Array.isArray(v) && v.length > 0;
const listaDeArgs = (v) => Array.isArray(v) && v.length > 0 && v.every((arg) => typeof arg === 'string' && arg.trim());

/** Valida uma etapa: id, verificar/corrigir (listas de strings) e tetoMs por etapa. */
function validarEtapa(etapa, erros) {
  if (!etapa || typeof etapa !== 'object') { erros.push('etapa deve ser objeto'); return; }
  const id = typeof etapa.id === 'string' ? etapa.id.trim() : '';
  const quem = id ? `etapa ${id}` : 'etapa sem id';
  if (!id) erros.push(`${quem}: id deve ser string não vazia`);
  if (!listaDeArgs(etapa.verificar)) erros.push(`${quem}: verificar deve ser lista de argumentos string não vazios`);
  if (etapa.corrigir != null && (!Array.isArray(etapa.corrigir) || etapa.corrigir.some((arg) => typeof arg !== 'string' || !arg.trim()))) erros.push(`${quem}: corrigir deve ser lista de argumentos string não vazios (ou omitida; lista vazia = sem correção)`);
  if (etapa.tetoMs != null && (!Number.isInteger(etapa.tetoMs) || etapa.tetoMs < TETO_MS_MINIMO)) erros.push(`${quem}: tetoMs deve ser inteiro >= ${TETO_MS_MINIMO}`);
}

/** Valida id/tetoTicks do cabeçalho. */
function validarCabecalho(raw, erros) {
  if (typeof raw.id !== 'string' || !raw.id.trim()) erros.push('manifesto.id deve ser string não vazia');
  if (raw.tetoTicks != null && (!Number.isInteger(raw.tetoTicks) || raw.tetoTicks < 1)) erros.push('manifesto.tetoTicks deve ser inteiro >= 1');
}

/** Valida a pasta de artefatos: relativa, sem ".." — nunca escreve fora do repositório. */
function validarPasta(pasta, erros) {
  if (pasta == null) return;
  if (typeof pasta !== 'string' || !pasta.trim()) { erros.push('manifesto.pasta deve ser string não vazia'); return; }
  if (path.isAbsolute(pasta) || pasta.split(/[\\/]/).includes('..')) {
    erros.push('manifesto.pasta deve ser caminho relativo dentro do repositório (sem ".." e sem raiz absoluta)');
  }
}

/** Valida a lista de etapas: não vazia, cada etapa válida, sem id duplicado. */
function validarListaEtapas(raw, erros) {
  if (!Array.isArray(raw.etapas) || raw.etapas.length === 0) {
    erros.push('manifesto.etapas deve ser lista não vazia');
    return;
  }
  const vistas = new Set();
  for (const etapa of raw.etapas) {
    validarEtapa(etapa, erros);
    const id = etapa && typeof etapa.id === 'string' ? etapa.id.trim() : '';
    if (!id) continue;
    if (vistas.has(id)) erros.push(`etapa ${id}: id duplicado no manifesto`);
    vistas.add(id);
  }
}

/** Valida o manifesto sem lançar: problema vira erros[] e o chamador decide (padrão do motor). */
export function validarManifesto(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return { erros: ['manifesto deve ser objeto'] };
  const erros = [];
  validarCabecalho(raw, erros);
  validarPasta(raw.pasta, erros);
  validarListaEtapas(raw, erros);
  return { erros };
}

/** Manifesto do usuário (--manifesto) ou o padrão. Erro nunca derruba: cai no padrão com erros[]. */
export function carregarManifesto(caminho) {
  if (!caminho) return { manifesto: manifestoPadrao(), erros: [] };
  const raw = readJson(caminho, null);
  const { erros } = validarManifesto(raw);
  if (raw == null || erros.length) {
    return { manifesto: manifestoPadrao(), erros: erros.length ? erros : [`manifesto ilegível (JSON inválido): ${caminho}`] };
  }
  const manifesto = { tetoTicks: 8, pasta: PASTA_PADRAO, ...raw, etapas: raw.etapas.map((e) => ({ tentativas: 1, corrigir: [], ...e })) };
  // O id vira NOME DE PASTA (docs/loop/<id>) e nome de arquivo de estado: sanitiza para nunca
  // atravessar o repositório (mesma classe do bug do --nome no harness-init).
  manifesto.id = String(manifesto.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
  return { manifesto, erros: [] };
}

function estadoInicial(manifesto) {
  const etapas = {};
  for (const etapa of manifesto.etapas) {
    etapas[etapa.id] = { status: STATUS.PENDENTE, aguardando: AGUARDANDO.VERIFICAR, tentativas: 0, resumo: '' };
  }
  return { manifestoId: manifesto.id, tetoTicks: manifesto.tetoTicks, ticks: 0, etapas, historico: [] };
}

export function arquivoEstado(manifesto, base = stateDir()) {
  return path.join(base, 'loop', `${manifesto.id}.json`);
}

/** Estado persistido; ausente/incompatível → estado inicial. Etapas novas herdam pendente. */
export function carregarEstado(manifesto, base = stateDir()) {
  const salvo = readJson(arquivoEstado(manifesto, base), null);
  if (salvo == null || salvo.manifestoId !== manifesto.id || typeof salvo.ticks !== 'number' || typeof salvo.etapas !== 'object' || salvo.etapas == null) {
    return estadoInicial(manifesto);
  }
  const estado = { ...salvo, etapas: { ...salvo.etapas } };
  for (const etapa of manifesto.etapas) {
    if (!estado.etapas[etapa.id]) estado.etapas[etapa.id] = { status: STATUS.PENDENTE, aguardando: AGUARDANDO.VERIFICAR, tentativas: 0, resumo: '' };
  }
  return estado;
}

export function salvarEstado(manifesto, estado, base = stateDir()) {
  writeJson(arquivoEstado(manifesto, base), estado);
}

export function resetarEstado(manifesto, base = stateDir()) {
  const estado = estadoInicial(manifesto);
  salvarEstado(manifesto, estado, base);
  return estado;
}

/** Últimas linhas úteis da verificação — o resumo honesto que o relatório do loop mostra. */
function resumoDe(r) {
  const linhas = `${r.stderr}\n${r.stdout}`.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3);
  const causa = linhas.length ? ` — ${linhas.join(' | ')}` : '';
  return `exit ${r.code}${causa}`.slice(0, 240);
}

function etapaDe(manifesto, id) {
  return manifesto.etapas.find((e) => e.id === id) ?? null;
}

function podeCorrigir(manifesto, id, st) {
  const etapa = etapaDe(manifesto, id);
  // st.tentativas = correções JÁ EXECUTADAS. Falha com correção disponível agenda a correção;
  // falha com o teto esgotado (usadas == max) bloqueia direto — a última correção mapeada roda.
  return etapa != null && Array.isArray(etapa.corrigir) && etapa.corrigir.length > 0 && st.tentativas < etapa.tentativas;
}

/**
 * DECISÃO do próximo tick — função PURA (sem I/O): mesmo manifesto+estado → mesma decisão.
 * Ordem determinística: teto global → primeira etapa bloqueada → primeira etapa não convergida
 * (verificar; ou corrigir quando a verificação anterior falhou e há correção mapeada) → pronto.
 */
export function planejarTick(manifesto, estado) {
  if (estado.ticks >= manifesto.tetoTicks) {
    const abertas = manifesto.etapas.filter((e) => estado.etapas[e.id].status !== STATUS.CONVERGIDA).map((e) => e.id);
    return { tipo: 'teto', abertas };
  }
  for (const etapa of manifesto.etapas) {
    const st = estado.etapas[etapa.id];
    if (st.status === STATUS.CONVERGIDA) continue;
    if (st.status === STATUS.BLOQUEADA) return { tipo: 'bloqueada', etapa: etapa.id, motivo: st.motivo || st.resumo };
    if (st.aguardando === AGUARDANDO.CORRIGIR) {
      if (!podeCorrigir(manifesto, etapa.id, st)) {
        return { tipo: 'bloqueada', etapa: etapa.id, motivo: st.motivo || `${st.resumo} — sem correção disponível` };
      }
      return { tipo: 'corrigir', etapa: etapa.id, comando: etapa.corrigir, tetoMs: tetoMsDa(etapa) };
    }
    return { tipo: 'verificar', etapa: etapa.id, comando: etapa.verificar, tetoMs: tetoMsDa(etapa) };
  }
  return { tipo: 'pronto', ticks: estado.ticks };
}

const tetoMsDa = (etapa) => (Number.isInteger(etapa.tetoMs) && etapa.tetoMs >= TETO_MS_MINIMO ? etapa.tetoMs : TETO_MS_PADRAO);

/** Executor injetável (seam de teste); em produção roda o comando sem shell, com teto de tempo. */
export function executarComando(comando, cwd = repoRoot(), timeoutMs = TETO_MS_PADRAO) {
  return run(comando[0], comando.slice(1), { cwd, timeoutMs });
}

/** Desfecho de uma VERIFICAÇÃO no estado da etapa: convergida, agenda correção ou bloqueia com motivo. */
function aplicarVerificacao(manifesto, st, id, r, resumo) {
  if (r.code === 0) {
    st.status = STATUS.CONVERGIDA;
    st.aguardando = AGUARDANDO.VERIFICAR;
    st.resumo = '';
    return;
  }
  if (podeCorrigir(manifesto, id, st)) {
    st.aguardando = AGUARDANDO.CORRIGIR;
    st.resumo = resumo;
    return;
  }
  const etapa = etapaDe(manifesto, id);
  const comCorrecao = etapa != null && Array.isArray(etapa.corrigir) && etapa.corrigir.length > 0;
  st.status = STATUS.BLOQUEADA;
  st.resumo = resumo;
  st.motivo = comCorrecao
    ? `${resumo} — tentativas esgotadas (${st.tentativas}/${etapa.tentativas})`
    : `${resumo} — sem correção mapeada para esta etapa`;
}

/** Executa a decisão do tick e MUTA o estado (o chamador persiste em seguida). */
export function aplicarTick(manifesto, estado, decisao, executor = executarComando, cwd = repoRoot()) {
  if (decisao.tipo !== 'verificar' && decisao.tipo !== 'corrigir') return decisao;
  const r = executor(decisao.comando, cwd, decisao.tetoMs);
  estado.ticks += 1;
  const st = estado.etapas[decisao.etapa];
  const resumo = resumoDe(r);
  if (decisao.tipo === 'verificar') {
    aplicarVerificacao(manifesto, st, decisao.etapa, r, resumo);
  } else {
    // Correção é best-effort e CONTA como tentativa usada: quem decide se convergiu
    // é a VERIFICAÇÃO do próximo tick.
    st.aguardando = AGUARDANDO.VERIFICAR;
    st.tentativas += 1;
    if (!st.resumo) st.resumo = resumo;
  }
  estado.historico.push({ tick: estado.ticks, tipo: decisao.tipo, etapa: decisao.etapa, code: r.code, resumo });
  if (estado.historico.length > 200) estado.historico = estado.historico.slice(-200);
  return decisao;
}

/** Roda ticks automáticos até a terminação (pronto/bloqueada/teto), persistindo a cada tick. */
export function convergir(manifesto, estado, { executor = executarComando, cwd = repoRoot(), persistir = salvarEstado, base = stateDir() } = {}) {
  let decisao = planejarTick(manifesto, estado);
  const ticks = [];
  while (decisao.tipo === 'verificar' || decisao.tipo === 'corrigir') {
    aplicarTick(manifesto, estado, decisao, executor, cwd);
    persistir(manifesto, estado, base);
    ticks.push(decisao);
    decisao = planejarTick(manifesto, estado);
  }
  return { decisao, ticks };
}

// ------------------------------------------------------------------ artefatos locais (docs/loop)
// O loop mantém PASTA LOCAL com o rastro: backlog (pendências abertas mapeadas), decisões
// (diário por tick) e documentação (contrato + como rodar) — regenerados a cada tick.

export function renderBacklog(manifesto, estado) {
  const linhas = [`# Backlog do loop ${manifesto.id}`, '', `Atualizado em ${new Date().toISOString()} — tick ${estado.ticks}/${manifesto.tetoTicks}.`, ''];
  const abertas = [];
  for (const etapa of manifesto.etapas) {
    const st = estado.etapas[etapa.id];
    const usado = st.tentativas ? ` (tentativas usadas: ${st.tentativas}/${etapa.tentativas})` : '';
    linhas.push(`- [${st.status === STATUS.CONVERGIDA ? 'x' : ' '}] ${etapa.id} — ${st.status}${usado}`);
    if (st.status !== STATUS.CONVERGIDA) abertas.push({ id: etapa.id, st });
  }
  linhas.push('');
  if (!abertas.length) {
    linhas.push('**Zero pendências** — todas as etapas convergidas.');
    return linhas.join('\n');
  }
  linhas.push('## Pendências abertas', '');
  for (const a of abertas) linhas.push(`- **${a.id}**: ${a.st.motivo || a.st.resumo || 'pendente (aguardando tick)'}`);
  linhas.push('');
  return linhas.join('\n');
}

export function renderDecisoes(manifesto, estado) {
  const linhas = [`# Decisões do loop ${manifesto.id}`, '', 'Diário de execução: uma linha por tick (verificação ou correção).', ''];
  if (!estado.historico.length) linhas.push('- (nenhum tick executado ainda)');
  for (const h of estado.historico) {
    linhas.push(`- [tick ${h.tick}] ${h.tipo} "${h.etapa}" → exit ${h.code}${h.resumo ? ` · ${h.resumo}` : ''}`);
  }
  linhas.push('');
  return linhas.join('\n');
}

export function renderDocumentacao(manifesto, estado) {
  const etapas = manifesto.etapas.map((e) => {
    const corrigir = Array.isArray(e.corrigir) && e.corrigir.length ? ` · corrigir \`${e.corrigir.join(' ')}\` (tentativas: ${e.tentativas})` : ' · sem correção mapeada (bloqueia se falhar)';
    return `- **${e.id}** — verificar \`${e.verificar.join(' ')}\`${corrigir}`;
  });
  return [
    `# Loop ${manifesto.id} — documentação`, '',
    `Manifesto com ${manifesto.etapas.length} etapa(s); teto de ${manifesto.tetoTicks} ticks; artefatos em \`${manifesto.pasta || PASTA_PADRAO}/${manifesto.id}\`.`, '',
    '## Etapas mapeadas', '', ...etapas, '',
    '## Como rodar', '', '```bash', 'node quality/loop.mjs --manifesto <este manifesto>   # ticks automáticos até zero pendências', 'node quality/loop.mjs --status                      # mapa sem executar nada', '```', '',
    'Terminações: **pronto** (exit 0) · **bloqueada** (exit 1, pendência nomeada) · **teto** (exit 1).', '',
    `Última atualização: ${new Date().toISOString()} (tick ${estado.ticks}).`,
  ].join('\n');
}

/** Regenera a pasta de artefatos do loop (backlog, decisões, documentação, cópia do manifesto). */
export function salvarArtefatos(manifesto, estado, { cwd = repoRoot() } = {}) {
  const pasta = path.join(cwd, manifesto.pasta || PASTA_PADRAO, manifesto.id);
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'backlog.md'), renderBacklog(manifesto, estado));
  fs.writeFileSync(path.join(pasta, 'decisoes.md'), renderDecisoes(manifesto, estado));
  fs.writeFileSync(path.join(pasta, 'documentacao.md'), renderDocumentacao(manifesto, estado));
  fs.writeFileSync(path.join(pasta, 'manifesto.json'), `${JSON.stringify(manifesto, null, 2)}\n`);
  return pasta;
}
