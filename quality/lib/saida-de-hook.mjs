// Como uma ponte lê a resposta de um hook do núcleo que ela mesma executou ({ code, stdout, stderr, json }).
// Uma leitura só, três consumidores: o Cline (cline-bridge.mjs), a ponte do OpenCode (opencode-bridge.mjs)
// e os eventos de sessão do OpenCode (opencode-sessao.mjs). A semântica é a do protocolo do Claude Code:
//   - bloqueio de ANTES: exit 2 com stderr, ou permissionDecision deny (o texto que o Claude Code devolve
//     ao agente para ele corrigir). Fail-closed: exit 2 sem stderr nega com o motivo genérico;
//   - bloqueio de DEPOIS: informativo (o host informa; só o Claude Code recusa pelo exit 2);
//   - avisos de DEPOIS: additionalContext (contexto) e systemMessage (mensagem), na ordem do protocolo.
// Sem optional chaining (gate G5 do quality/lib).

const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Teto padrão do texto que uma ponte manda ao agente — o relatório integral fica no CLI. */
const TETO_PADRAO = 6_000;

/** Corte com marcador: acima do teto, o prefixo é preservado e o aviso aponta o texto integral via CLI. */
export function cortar(texto, teto = TETO_PADRAO) {
  const t = String(texto ?? '');
  return t.length > teto ? `${t.slice(0, teto)}\n…(truncado pelo harness no teto de ${teto} caracteres — texto integral via CLI)` : t;
}

const jsonDe = (r) => (r && typeof r.json === 'object' && r.json) || {};

/**
 * Motivo de bloqueio de um hook de ANTES da chamada: exit 2 + stderr, ou permissionDecision deny
 * (permissionDecisionReason, com o motivo genérico quando o hook não explica). null libera a chamada.
 */
export function negacaoDeHook(r) {
  const recusado = r && r.code === 2 ? (texto(r.stderr) || 'bloqueado pelo harness') : null;
  if (recusado) return recusado;
  const h = jsonDe(r).hookSpecificOutput;
  return h && h.permissionDecision === 'deny' ? (texto(h.permissionDecisionReason) || 'bloqueado pelo harness') : null;
}

/**
 * O que um hook de DEPOIS da chamada manda ao agente: `bloqueio` (a reprovação que o Claude Code devolve
 * pelo exit 2 ou pelo decision:block) e `avisos` (additionalContext e systemMessage, na ordem do protocolo).
 * Um hook que sai 2 sem stderr não tem o que dizer: segue informativo (avisos do JSON).
 */
export function saidaDeHook(r) {
  const j = jsonDe(r);
  const recusado = r && r.code === 2 ? texto(r.stderr) : null;
  const bloqueio = recusado || (j.decision === 'block' && j.reason ? j.reason : null);
  const avisos = [(j.hookSpecificOutput && j.hookSpecificOutput.additionalContext) || null, j.systemMessage || null].filter(Boolean);
  return { bloqueio, avisos };
}
