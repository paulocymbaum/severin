// Gates poka-yoke de CONFIGURAÇÃO (G21–G25 — fase 2, tier rotina): compose/Dockerfile,
// Firestore/Firebase Hosting, nginx, migrations e workflows de CI. Mesmo contrato do
// _engine (R1–R5, R7/R9); escopo = entradas de diff desses arquivos.
import { allowDe, foraDeEscopoComum, janela, julga, pokayokeCfg, safeBate } from './_engine.mjs';

const foraDeEscopo = foraDeEscopoComum;

/** Veredito de um gate de configuração: perfil (block → fail, senão warn), exceção R3 do perfil
 *  (`pokayoke.allow`) e baseline MEDIDA — tudo pelo `julga` do _engine, como os gates de código. */
function julgaConfig(gate, hits, cfg, o, e) {
  const allow = allowDe(cfg, gate, e.path, o.hoje);
  return julga({ gate, hits, pattern: hits.length ? hits[0].pattern : '', cfg, allow });
}

function linhasAdicionadas(e) {
  return (e.added || []).map((a) => ({ num: a.line, texto: String(a.text || '') }));
}

// ---------------------------------------------------------------- G21 compose-hardening
const PADROES_G21 = [
  ['porta de infraestrutura publicada', /["']?[^"'\n]*:(5432|3306|27017|6379|2375|9229)["']?\s*$/],
  ['docker.sock montado no container', /\/var\/run\/docker\.sock/],
  ['container privilegiado', /privileged:\s*true/],
  ['cap_add com SYS_ADMIN', /SYS_ADMIN/],
];

function primeiroPadraoG21(linha) {
  for (const [nome, re] of PADROES_G21) if (re.test(linha)) return nome;
  return null;
}

export function g21ComposeHardening(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (foraDeEscopo(e) || !/compose[^/]*\.ya?ml$|docker-compose|Dockerfile/i.test(e.path)) return [];
  if (e.newText.includes('profiles:')) return []; // compose de desenvolvimento (R2)
  const hits = [];
  for (const { num, texto } of linhasAdicionadas(e)) {
    const nome = primeiroPadraoG21(texto);
    if (nome) hits.push({ file: e.path, line: num, pattern: nome });
  }
  return julgaConfig('pokayoke-g21', hits, cfg, o, e);
}

// ---------------------------------------------------------------- G22 firebase-config
const COLECAO_PUBLICA = /match\s+\/(?:public|config|_)/i;
const REGRA_ABERTA = /allow\s+(?:read|write)[^:]*:\s*(?:if\s+true\s*;?|;\s*$)/;

function colecaoPublica(texto, num, cfg) {
  const acima = janela(texto, num, 8);
  if (COLECAO_PUBLICA.test(acima)) return true;
  return safeBate(cfg, 'pokayoke-g22', acima); // whitelist por gate (R5): chave `pokayoke-g22`
}

function hitsDeRegras(e, cfg) {
  const hits = [];
  for (const { num, texto } of linhasAdicionadas(e)) {
    if (!REGRA_ABERTA.test(texto)) continue;
    if (colecaoPublica(e.newText, num, cfg)) continue;
    hits.push({ file: e.path, line: num, pattern: 'regra aberta em coleção de dados' });
  }
  return hits;
}

function hitsDeHosting(e) {
  if (!e.newText.includes('"headers"')) {
    return [{ file: e.path, line: 1, pattern: 'Firebase Hosting sem headers de segurança' }];
  }
  return [];
}

export function g22FirebaseConfig(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (foraDeEscopo(e) || !/firestore\.rules$|firebase\.json$/.test(e.path)) return [];
  const hits = e.path.endsWith('firestore.rules') ? hitsDeRegras(e, cfg) : hitsDeHosting(e);
  return julgaConfig('pokayoke-g22', hits, cfg, o, e);
}

// ---------------------------------------------------------------- G23 nginx-hardening
function numeroDaLinha(texto, re) {
  const linhas = String(texto).split('\n');
  for (let i = 0; i < linhas.length; i++) if (re.test(linhas[i])) return i + 1;
  return 1;
}

export function g23NginxHardening(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (foraDeEscopo(e) || !/\.conf$|nginx/i.test(e.path)) return [];
  if (/dev/i.test(e.path)) return []; // config de desenvolvimento (R2)
  const texto = e.newText;
  const hits = [];
  if (/try_files[^\n]*\/index\.html/.test(texto) && !/location\s+~\s+\/\\?\./.test(texto)) {
    hits.push({ file: e.path, line: numeroDaLinha(texto, /try_files/), pattern: 'SPA fallback sem deny de dotfiles' });
  }
  if (!texto.includes('Strict-Transport-Security') && !texto.includes('frame-ancestors')) {
    hits.push({ file: e.path, line: 1, pattern: 'sem HSTS/frame-ancestors no server' });
  }
  return julgaConfig('pokayoke-g23', hits, cfg, o, e);
}

// ---------------------------------------------------------------- G24 migration-guard
const DESTRUTIVA = /\bDROP\s+(?:TABLE|COLUMN)\b|\bTRUNCATE\b/i;

function migracaoIsenta(e, num, texto) {
  if (/BEGIN|TRANSACTION/i.test(janela(texto, num, 6))) return true;
  return /alembic|prisma|drizzle/i.test(e.path); // framework transacional (R5)
}

export function g24MigrationGuard(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (foraDeEscopo(e) || !( /migrations?\//i.test(e.path) || e.path.endsWith('.sql'))) return [];
  const hits = [];
  for (const { num, texto } of linhasAdicionadas(e)) {
    if (!DESTRUTIVA.test(texto)) continue;
    if (migracaoIsenta(e, num, e.newText)) continue;
    hits.push({ file: e.path, line: num, pattern: 'migração destrutiva sem transação' });
  }
  return julgaConfig('pokayoke-g24', hits, cfg, o, e);
}

// ---------------------------------------------------------------- G25 ci-input
/** A interpolação cai num `run:`? Procura a diretiva mais próxima acima, INCLUINDO a própria
 *  linha (`- run: echo "${{ github.event.x }}"` é a forma canônica de script injection) (R8). */
function dentroDeRun(linhas, num) {
  for (let i = num - 1; i >= 0 && num - i <= 8; i--) {
    const linha = linhas[i] || '';
    if (/run:/.test(linha)) return true;
    if (/(?:uses:|- name:)/.test(linha)) return false;
  }
  return false;
}

export function g25CiInput(e, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  if (foraDeEscopo(e) || !e.path.startsWith('.github/workflows/') || !/\.ya?ml$/.test(e.path)) return [];
  const linhas = String(e.newText).split('\n');
  const hits = [];
  for (const { num, texto } of linhasAdicionadas(e)) {
    if (!/\$\{\{\s*github\.event\./.test(texto)) continue;
    if (!dentroDeRun(linhas, num)) continue;
    hits.push({ file: e.path, line: num, pattern: 'input de evento do GitHub interpolado em run:' });
  }
  return julgaConfig('pokayoke-g25', hits, cfg, o, e);
}

/** Gates de configuração de uma entrada (composição do tier rotina). */
export function pokayokeConfigGates(e, opts) {
  return [
    ...g21ComposeHardening(e, opts), ...g22FirebaseConfig(e, opts), ...g23NginxHardening(e, opts),
    ...g24MigrationGuard(e, opts), ...g25CiInput(e, opts),
  ];
}
