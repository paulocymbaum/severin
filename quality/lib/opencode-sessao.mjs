// Eventos de sessão do OpenCode (ADR-0004): o que o Claude Code tem no SessionStart e no Stop, medido no
// OpenCode 2.5.1 (binário instalado + plugin vivo; evidência no ADR):
//   ctx.session.hook('context', handler)           payload { sessionID, system, messages, model, … }. O
//                                                  servidor monta o prompt DEPOIS do hook, então mutar
//                                                  payload.system injeta contexto na sessão (SessionStart).
//   ctx.session.hook('experimental.idle', handler) payload { sessionID, background: […] }. Disparado e
//                                                  AGUARDADO entre turnos; se entrar input, o turno segue (Stop).
//   ctx.session.synthetic({ sessionID, text })     entra como mensagem sintética — é assim que o recurso
//                                                  "goal" do próprio OpenCode faz o modelo continuar; é o
//                                                  bloqueio do Stop.
// Falha aberta em tudo: ctx sem o hook, nome recusado, payload inesperado ou synthetic rejeitado nunca
// derruba a sessão — o motivo que não consegui entrar vira lembrete no próximo contexto.
// Estado por sessão só em memória: o plugin recarrega, o contexto entra de novo (uma vez por recarga).
// Sem optional chaining (gate do quality/lib).
import fs from 'node:fs';
import path from 'node:path';
import { dirDeEstado } from './estado.mjs';
import { cortar, saidaDeHook } from './saida-de-hook.mjs';

/** O hook do SessionStart e os dois do Stop, na ordem do .claude/settings.json. */
const CONTEXTO = 'quality/hooks/session-start.mjs';
export const STOP = ['quality/hooks/stop.mjs', '.claude/hooks/lembrar-documentacao.mjs'];
/** O Stop do Claude Code tem 300 s no settings.json; o spawn deixa margem e o hook sabe o próprio prazo. */
export const STOP_TIMEOUT_MS = 240_000;
/** Teto do texto que entra na sessão — o relatório integral fica no CLI. */
const INICIO_CONTEXTO = '<chiros-swe-loop-harness-contexto>';
const FIM_CONTEXTO = '</chiros-swe-loop-harness-contexto>';
const INICIO_LEMBRETE = '<chiros-swe-loop-harness-lembrete>';
const FIM_LEMBRETE = '</chiros-swe-loop-harness-lembrete>';
const AVISOS = new Set();

/** Corte com marcador: texto acima do teto entra só o começo, apontando o caminho do relatório integral. */
/** Bloqueio (decision:block ou exit 2 + stderr) e aviso de um hook do núcleo, no formato da sessão. */
export function lerVeredito(r) {
  const { bloqueio, avisos } = saidaDeHook(r);
  return { bloqueio, aviso: avisos.join('\n') || null };
}

/** Aviso único por motivo no stderr do servidor (não há outro canal para o dono do plugin). */
function avisaUmaVez(motivo) {
  if (AVISOS.has(motivo)) return;
  AVISOS.add(motivo);
  try { process.stderr.write(`chiros-swe-loop-harness: ${motivo}\n`); } catch { /* melhor-esforço */ }
}

/**
 * Registro de medição, desligado por padrão: com o arquivo-flag `quality/.state/opencode-medicao` presente,
 * cada evento da sessão vira uma linha JSON em `quality/.state/opencode-medicao.log` (o runbook do doc 11
 * diz quando ligar). Nunca lança.
 */
function criarRegistro(root) {
  return (evento, dados) => {
    try {
      const dir = dirDeEstado(process.env, root);
      if (!fs.existsSync(path.join(dir, 'opencode-medicao'))) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'opencode-medicao.log'), `${JSON.stringify({ quando: new Date().toISOString(), evento, ...dados })}\n`);
    } catch { /* melhor-esforço */ }
  };
}

/** Texto que falta entrar no prompt: o contexto da sessão (uma vez) e o lembrete pendente do Stop. */
function textoNovo(s, atual) {
  let resultado = atual;
  if (s.contexto && !resultado.includes(INICIO_CONTEXTO)) resultado += `\n\n${INICIO_CONTEXTO}\n${s.contexto}\n${FIM_CONTEXTO}`;
  if (s.lembrete && !resultado.includes(INICIO_LEMBRETE)) {
    resultado += `\n\n${INICIO_LEMBRETE}\n${s.lembrete}\n${FIM_LEMBRETE}`;
    s.lembrete = null;
  }
  return resultado;
}

const emTrabalhoDeFundo = (payload) => Array.isArray(payload.background) && payload.background.length > 0;

/**
 * Os dois handlers de sessão sobre costuras injetáveis: `rodar(script, payload)` roda um hook do núcleo e
 * devolve (ou resolve) { code, stdout, stderr, json } — na ponte é assíncrono, para não bloquear o servidor;
 * `sintetizar(mensagem)` é ctx.session.synthetic; `registro` é o log de medição. Devolve
 * { noContexto, noFimDoTurno } — nunca lançam.
 */
export function criarSessao({ rodar, sintetizar, registro = () => {}, agora = Date.now }) {
  const sessoes = new Map();
  const anota = (evento, dados) => { try { registro(evento, dados); } catch { /* melhor-esforço */ } };
  const estado = (id) => {
    if (!sessoes.has(id)) sessoes.set(id, { contexto: undefined, pendente: null, lembrete: null, continuando: false });
    return sessoes.get(id);
  };
  /** O contexto do harness da sessão, calculado UMA vez (o SessionStart do Claude Code roda uma vez por sessão). */
  async function contextoDaSessao(id) {
    const inicio = agora();
    const contexto = lerVeredito(await rodar(CONTEXTO, { session_id: id, event: 'SessionStart' })).aviso;
    anota('contexto', { sessionID: id, ms: agora() - inicio, injetado: Boolean(contexto) });
    return contexto;
  }

  /** SessionStart: o contexto do harness entra no system prompt da sessão, uma vez (a marca evita repetição). */
  async function noContexto(payload) {
    try {
      const id = payload && payload.sessionID;
      if (!id || !payload.system) return;
      const s = estado(id);
      // Dois pedidos do modelo antes de o primeiro terminar: o mesmo cálculo, não dois.
      if (s.contexto === undefined) {
        s.pendente = s.pendente || contextoDaSessao(id);
        s.contexto = await s.pendente;
        s.pendente = null;
      }
      if (!s.contexto && !s.lembrete) return;
      if (typeof payload.system === 'string') payload.system = textoNovo(s, payload.system);
      else injetarNasPartes(payload.system, s);
    } catch (erro) {
      avisaUmaVez(`contexto da sessão não injetado — ${erro.message}`);
    }
  }

  /** `system` é lista de partes: o texto entra na primeira parte de texto (mesma leitura do prompt). */
  function injetarNasPartes(partes, s) {
    if (!Array.isArray(partes)) return;
    const alvo = partes.find((parte) => parte && typeof parte.text === 'string');
    if (alvo) alvo.text = textoNovo(s, alvo.text);
  }

  /** Stop: bloqueio faz a sessão continuar com o motivo; aviso vira lembrete do próximo contexto. */
  async function noFimDoTurno(payload) {
    const id = payload && payload.sessionID;
    if (!id || emTrabalhoDeFundo(payload)) return;
    const s = estado(id);
    const vereditos = await rodarStop(id, s);
    if (!vereditos) return;
    const lista = cortar(vereditos.map((v) => v.bloqueio || v.aviso).filter(Boolean).join('\n\n'));
    if (vereditos.some((v) => v.bloqueio)) return continuar(id, s, lista);
    s.continuando = false;
    s.lembrete = lista || null;
  }

  /** Os dois hooks do Stop para a sessão; null quando não rodaram (falha aberta, um aviso no stderr). */
  async function rodarStop(id, s) {
    const base = { session_id: id, event: 'Stop', stop_hook_active: s.continuando };
    const inicio = agora();
    try {
      const vereditos = [];
      for (const script of STOP) vereditos.push(lerVeredito(await rodar(script, base)));
      anota('fim-do-turno', { sessionID: id, ms: agora() - inicio, bloqueios: vereditos.filter((v) => v.bloqueio).length, continuando: s.continuando });
      return vereditos;
    } catch (erro) {
      avisaUmaVez(`Stop não rodou — ${erro.message}`);
      return null;
    }
  }

  /** Bloqueio do Stop: a sessão continua com o motivo (mensagem sintética). Sem canal, o motivo vira lembrete. */
  async function continuar(id, s, textoDoBloqueio) {
    s.continuando = true;
    try {
      await sintetizar({ sessionID: id, text: textoDoBloqueio, metadata: { source: 'chiros-swe-loop-harness' } });
      anota('continuado', { sessionID: id });
    } catch (erro) {
      s.continuando = false;
      s.lembrete = textoDoBloqueio;
      avisaUmaVez(`sessão não continuou após o Stop — ${erro.message}`);
    }
  }

  return { noContexto, noFimDoTurno };
}

/**
 * Registra os handlers no ctx do plugin. `rodarStop` roda os hooks com o orçamento do Stop (HOOK_TIMEOUT_MS
 * no ambiente do filho). Hook recusado pelo host é falha aberta: os demais seguem registrados.
 */
export async function registrarSessao(ctx, root, rodarStop) {
  const s = (ctx && ctx.session) || {};
  const registro = criarRegistro(root);
  if (typeof s.hook !== 'function') return;
  const sessao = criarSessao({ rodar: rodarStop, sintetizar: (mensagem) => s.synthetic(mensagem), registro });
  for (const [nome, handler] of [['context', sessao.noContexto], ['experimental.idle', sessao.noFimDoTurno]]) {
    try {
      await s.hook(nome, handler);
      registro('hook-registrado', { nome });
    } catch (erro) {
      registro('hook-recusado', { nome, erro: String((erro && erro.message) || erro) });
      avisaUmaVez(`session.hook(${nome}) recusado — ${erro.message}`);
    }
  }
}
