// Gates poka-yoke de SMOKE HTTP (G26–G30 — fase 3, tier completo): rodam contra
// `pokayoke.smoke.baseUrl` do perfil. Sem ambiente = skip "não auditado" (nunca silêncio) —
// também quando o perfil não declara o recorte de um gate. fetch injetável para o teste
// validar cada asserção contra um servidor http efêmero.
import { julga, pokayokeCfg } from './_engine.mjs';

const SEM_SMOKE = 'smoke não configurado (pokayoke.smoke.baseUrl)';
const STACKTRACE = /at\s+[\w$.]+\s*\(|node_modules|Exception:|Traceback/i;
const METADATA = /ami-|AccessKeyId|secretAccessKey|iam\/security-credentials/i;

function cfgDe(opts) {
  const o = opts || {};
  return { cfg: pokayokeCfg(o.cfg), fetchFn: o.fetch || globalThis.fetch };
}

function cabecalho(r, nome) {
  if (r.headers && typeof r.headers.get === 'function') return r.headers.get(nome);
  const mapa = r.headers || {};
  return mapa[nome] || mapa[nome.toLowerCase()] || null;
}

/** Pegue tolerante: falha de rede vira {status: 0} e o gate devolve "não auditado" por ela —
 *  resposta vazia nunca vira aprovação. `redirect: 'manual'`: o G29 precisa ver a 3xx (o fetch
 *  padrão segue o Location e entrega o destino final, ou erro de rede). */
async function pegue(fetchFn, url) {
  try {
    const res = await fetchFn(url, { redirect: 'manual' });
    return { status: res.status, headers: res.headers || {}, corpo: await res.text() };
  } catch (erro) {
    return { status: 0, headers: {}, corpo: '', erro: String(erro && erro.message ? erro.message : erro) };
  }
}

/** Motivo de "não auditado" quando o ambiente não respondeu; null quando respondeu. */
function inalcancavel(r) {
  return r.status === 0 ? `ambiente inalcançável: ${r.erro}` : null;
}

// ---------------------------------------------------------------- G26 smoke-headers
/** CORS wildcard com credenciais: qualquer origem lê resposta autenticada. */
function corsLargo(r) {
  return cabecalho(r, 'access-control-allow-origin') === '*' && /true/i.test(cabecalho(r, 'access-control-allow-credentials') || '');
}

/** Padrões de header inseguro numa resposta (R1: cada asserção é determinística por header). */
function padroesDeHeaders(r, smoke) {
  const padroes = [];
  const csp = cabecalho(r, 'content-security-policy');
  if (!csp) padroes.push('CSP ausente');
  else if (/unsafe-inline|unsafe-eval/.test(csp)) padroes.push('CSP com unsafe-inline/eval');
  if (!cabecalho(r, 'x-frame-options') && !(csp && csp.includes('frame-ancestors'))) {
    padroes.push('sem frame-ancestors/X-Frame-Options');
  }
  if (smoke.baseUrl.startsWith('https') && !cabecalho(r, 'strict-transport-security')) padroes.push('sem HSTS');
  if (corsLargo(r)) padroes.push('CORS wildcard com credenciais');
  return padroes;
}

export async function g26SmokeHeaders(entries, opts) {
  const { cfg, fetchFn } = cfgDe(opts);
  const gate = 'pokayoke-g26';
  const smoke = cfg.smoke || {};
  if (!smoke.baseUrl) return julga({ gate, hits: [], cfg, na: SEM_SMOKE });
  const hits = [];
  for (const rota of smoke.rotas && smoke.rotas.length ? smoke.rotas : ['/']) {
    const r = await pegue(fetchFn, smoke.baseUrl + rota);
    const fora = inalcancavel(r);
    if (fora) return julga({ gate, hits: [], cfg, na: `${fora} (${rota})` });
    for (const pattern of padroesDeHeaders(r, smoke)) hits.push({ file: rota, line: null, pattern });
  }
  return julga({ gate, hits, pattern: 'header de segurança ausente/largo', cfg });
}

// ---------------------------------------------------------------- G27 smoke-static
const ROTAS_ESTATICAS = ['/.env', '/.git/config', '/console', '/debug', '/swagger'];

export async function g27SmokeStatic(entries, opts) {
  const { cfg, fetchFn } = cfgDe(opts);
  const gate = 'pokayoke-g27';
  const smoke = cfg.smoke || {};
  if (!smoke.baseUrl) return julga({ gate, hits: [], cfg, na: SEM_SMOKE });
  const hits = [];
  for (const rota of ROTAS_ESTATICAS) {
    const r = await pegue(fetchFn, smoke.baseUrl + rota);
    const fora = inalcancavel(r);
    if (fora) return julga({ gate, hits: [], cfg, na: `${fora} (${rota})` });
    if (r.status === 200) hits.push({ file: rota, line: null, pattern: 'rota sensível acessível (200)' });
    else if (r.status === 401 && !smoke.authExplicita) {
      hits.push({ file: rota, line: null, pattern: '401 sem auth explícita declarada no perfil' });
    }
  }
  return julga({ gate, hits, pattern: 'rota sensível acessível', cfg });
}

// ---------------------------------------------------------------- G28 smoke-error
export async function g28SmokeError(entries, opts) {
  const { cfg, fetchFn } = cfgDe(opts);
  const gate = 'pokayoke-g28';
  const smoke = cfg.smoke || {};
  if (!smoke.baseUrl) return julga({ gate, hits: [], cfg, na: SEM_SMOKE });
  if (!smoke.erro) return julga({ gate, hits: [], cfg, na: 'rota de erro não configurada (pokayoke.smoke.erro)' });
  const r = await pegue(fetchFn, smoke.baseUrl + smoke.erro);
  const fora = inalcancavel(r);
  if (fora) return julga({ gate, hits: [], cfg, na: `${fora} (${smoke.erro})` });
  const hits = STACKTRACE.test(r.corpo)
    ? [{ file: smoke.erro, line: null, pattern: 'stacktrace/detalhe interno exposto na resposta de erro' }]
    : [];
  return julga({ gate, hits, pattern: 'erro verboso', cfg });
}

// ---------------------------------------------------------------- G29 smoke-redirect
/** Open redirect: Location absoluto fora da allowlist do perfil; relativo/host na lista = ok. */
function openRedirect(location, redirect) {
  if (!location || !/^https?:\/\//i.test(location)) return null;
  if ((redirect.allowlist || []).some((host) => location.includes(host))) return null;
  return `open redirect para ${location}`;
}

export async function g29SmokeRedirect(entries, opts) {
  const { cfg, fetchFn } = cfgDe(opts);
  const gate = 'pokayoke-g29';
  const smoke = cfg.smoke || {};
  if (!smoke.baseUrl) return julga({ gate, hits: [], cfg, na: SEM_SMOKE });
  const redirect = smoke.redirect || {};
  if (!redirect.rota || !redirect.param) {
    return julga({ gate, hits: [], cfg, na: 'redirect não configurado (pokayoke.smoke.redirect)' });
  }
  const alvo = encodeURIComponent('https://evil.example/test');
  const r = await pegue(fetchFn, `${smoke.baseUrl}${redirect.rota}?${redirect.param}=${alvo}`);
  const fora = inalcancavel(r);
  if (fora) return julga({ gate, hits: [], cfg, na: `${fora} (${redirect.rota})` });
  const hits = [];
  if (r.status >= 300 && r.status < 400) {
    const padrao = openRedirect(cabecalho(r, 'location'), redirect);
    if (padrao) hits.push({ file: redirect.rota, line: null, pattern: padrao });
  }
  return julga({ gate, hits, pattern: 'open redirect', cfg });
}

// ---------------------------------------------------------------- G30 smoke-ssrf
const PROBE_SSRF = 'http://169.254.169.254/latest/meta-data/';

export async function g30SmokeSsrf(entries, opts) {
  const { cfg, fetchFn } = cfgDe(opts);
  const gate = 'pokayoke-g30';
  const smoke = cfg.smoke || {};
  if (!smoke.baseUrl) return julga({ gate, hits: [], cfg, na: SEM_SMOKE });
  const endpoints = smoke.fetchEndpoints || [];
  if (!endpoints.length) return julga({ gate, hits: [], cfg, na: 'endpoints de fetch por URL não inventariados (pokayoke.smoke.fetchEndpoints)' });
  const hits = [];
  for (const ep of endpoints) {
    const r = await pegue(fetchFn, `${ep}?url=${encodeURIComponent(PROBE_SSRF)}`);
    const fora = inalcancavel(r);
    if (fora) return julga({ gate, hits: [], cfg, na: `${fora} (${ep})` });
    if (METADATA.test(r.corpo)) hits.push({ file: ep, line: null, pattern: 'endpoint devolve metadados de cloud (SSRF)' });
  }
  return julga({ gate, hits, pattern: 'SSRF para metadata', cfg });
}

/** Gates de smoke de uma execução completa (composição assíncrona). */
export async function pokayokeSmokeGates(entries, opts) {
  const out = [];
  out.push(...(await g26SmokeHeaders(entries, opts)));
  out.push(...(await g27SmokeStatic(entries, opts)));
  out.push(...(await g28SmokeError(entries, opts)));
  out.push(...(await g29SmokeRedirect(entries, opts)));
  out.push(...(await g30SmokeSsrf(entries, opts)));
  return out;
}
