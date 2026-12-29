// Gates poka-yoke de DEPENDÊNCIA e ARTEFATO (G31–G33 — fase 4, docs/pokayoke-gates.md).
// G31: auditoria de deps de produção por stack (runner injetável — testes sem rede);
// G32: pin de versão mínima de engine; G33: artefato de build limpo (sem .map/segredo).
// Ferramenta ausente = skip "não auditado" (nunca veredito presumido).
import fs from 'node:fs';
import path from 'node:path';
import { result } from '../../report.mjs';
import { SEGREDOS, TOKEN_FALSO } from '../hygiene.mjs';
import { listarArquivos, repoRoot, run, versaoMenor } from '../../util.mjs';
import { foraDeEscopoComum, julga, pokayokeCfg } from './_engine.mjs';

const foraDeEscopo = foraDeEscopoComum;

// ---------------------------------------------------------------- G31 audit-prod
/** `pnpm audit --json` sem a chave `advisories` (ex.: offline: {"error":{…}}) devolve null = não auditado. */
function parseaPnpm(stdout) {
  const json = JSON.parse(stdout);
  if (!json || typeof json !== 'object' || !('advisories' in json)) return null;
  const advisories = Object.values(json.advisories);
  return advisories
    .filter((a) => a.severity === 'high' || a.severity === 'critical')
    .map((a) => ({ pattern: `${a.module_name || '?'} (${a.severity})` }));
}

function linhasCom(stdout, re) {
  const hits = [];
  for (const linha of String(stdout).split('\n')) {
    if (re.test(linha)) hits.push({ pattern: linha.trim().slice(0, 160) });
  }
  return hits;
}

const parseaDotnet = (stdout) => linhasCom(stdout, /^\s*>\s+\S/);
const parseaPip = (stdout) => linhasCom(stdout, /vulnerabilit/i);
const parseaGov = (stdout) => linhasCom(stdout, /^Vulnerability #\d+: GO-\d+/);
const parseaCargo = (stdout) => linhasCom(stdout, /^Crate:\s+\S/);

const STACKS = [
  { quando: (p) => p === 'package.json' || /pnpm-lock\.yaml$/.test(p), stack: 'node', tool: 'pnpm',
    cmd: 'pnpm', args: ['audit', '--prod', '--json'], alvo: 'package.json', parse: parseaPnpm },
  { quando: (p) => /\.csproj$/.test(p), stack: 'dotnet', tool: 'dotnet',
    cmd: 'dotnet', args: ['list', 'package', '--vulnerable', '--include-transitive'], alvo: null, parse: parseaDotnet },
  { quando: (p) => /requirements.*\.txt$|pyproject\.toml$/.test(p), stack: 'python', tool: 'pip-audit',
    cmd: 'pip-audit', args: [], alvo: null, parse: parseaPip },
  { quando: (p) => p === 'go.mod', stack: 'go', tool: 'govulncheck', cmd: 'govulncheck', args: ['./...'], alvo: 'go.mod', parse: parseaGov },
  { quando: (p) => p === 'Cargo.toml', stack: 'rust', tool: 'cargo', cmd: 'cargo', args: ['audit'], alvo: 'Cargo.toml', parse: parseaCargo },
];

function stackDe(entries) {
  const paths = entries.map((en) => en.path);
  for (const s of STACKS) {
    const alvo = paths.find(s.quando);
    if (alvo != null) return Object.assign({}, s, { alvo: s.alvo || alvo });
  }
  return null;
}

const escapaRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** R3 — `pokayoke.deps.ignore` [{id, motivo, ate}]: advisory isento sai dos hits (fica no
 *  relatório como pass com motivo); prazo vencido mantém o hit e vira alerta à parte.
 *  O id casa por palavra inteira no padrão do hit (`lodash` não isente `lodash-es`; id vazio
 *  ou curto demais não isenta nada) — substring solta desligaria o G31 (BLOCK) em silêncio. */
function isencaoDe(pattern, ignore) {
  const texto = String(pattern || '');
  return (ignore || []).find((ig) => {
    if (!ig || typeof ig.id !== 'string' || ig.id.trim().length < 3) return false;
    return new RegExp(`(^|[^\\w.-])${escapaRegex(ig.id.trim())}([^\\w.-]|$)`).test(texto);
  });
}

function filtraIgnore(hits, ignore, hoje) {
  const hojeS = hoje || new Date().toISOString().slice(0, 10);
  const mantidos = [];
  const isentos = [];
  const expiradas = [];
  for (const h of hits) {
    const regra = isencaoDe(h.pattern, ignore);
    if (!regra) { mantidos.push(h); continue; }
    if (!regra.ate || String(regra.ate) < hojeS) { mantidos.push(h); expiradas.push(regra); continue; }
    isentos.push(`${h.pattern} [isento: ${regra.motivo}]`);
  }
  return { mantidos, isentos, expiradas };
}

const TIMEOUT_AUDITORIA = 30_000; // rede: explícito, não o default de 60 s — G31 pode estar em BLOCK no caminho do commit

/** Roda a auditoria da stack e devolve {na} ou {hits} — parse por stack, runner injetável.
 *  Ferramenta que RODA e falha também é "não auditado" (R7): exit ≠ 0 sem nenhum hit, ou JSON
 *  sem `advisories` (offline), nunca viram "sem ocorrência" — o G31 pode estar em BLOCK. */
function rodaAuditoria(stack, runFn) {
  const r = runFn(stack.cmd, stack.args, { cwd: repoRoot(), timeoutMs: TIMEOUT_AUDITORIA });
  if (!r || r.missing || r.timedOut) {
    return { na: `ferramenta ausente: ${stack.tool} (instale para auditar a stack ${stack.stack})` };
  }
  let hits;
  try { hits = stack.parse(r.stdout || ''); } catch {
    return { na: `saída de ${stack.tool} não parseável (audit --json mudou?)` };
  }
  if (hits === null) return { na: `${stack.tool} não devolveu advisories (sem rede? audit --json mudou?)` };
  if (r.code !== 0 && !hits.length) {
    const motivo = String(r.stderr || '').trim().split('\n')[0].slice(0, 120);
    return { na: `${stack.tool} falhou (exit ${r.code})${motivo ? `: ${motivo}` : ''}` };
  }
  return { hits };
}

export function g31AuditProd(entries, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  const stack = stackDe(entries);
  if (!stack) return [];
  const resultado = rodaAuditoria(stack, o.run || run);
  if (resultado.na) return julga({ gate: 'pokayoke-g31', hits: [], cfg, na: resultado.na });
  const filtro = filtraIgnore(resultado.hits, (cfg.deps || {}).ignore, o.hoje);
  const out = julga({ gate: 'pokayoke-g31', hits: filtro.mantidos, pattern: 'vulnerabilidade high/critical em dep de produção', cfg });
  for (const isento of filtro.isentos) {
    out.push(result('pokayoke-g31', 'pass', 'pokayoke.allowOk', { gate: 'pokayoke-g31', allow: isento }));
  }
  for (const ig of filtro.expiradas) {
    out.push(result('pokayoke-g31', 'warn', 'pokayoke.allowExpired', { gate: 'pokayoke-g31', ate: ig.ate || '' }));
  }
  return out;
}

// ---------------------------------------------------------------- G32 engine-pin
const IMAGEM = /\bimage:\s*["']?((postgres|mongo(?:db)?|redis|nginx):([\w.\-]+))["']?/g;

/** Hits de imagem abaixo do mínimo numa entrada de compose (R5: tabela mínima do perfil). */
function hitsDeImagens(e, minimos) {
  const hits = [];
  for (const m of String(e.newText).matchAll(IMAGEM)) {
    const engine = m[2];
    const tag = m[3];
    const minimo = minimos[engine];
    if (!minimo) continue;
    if (tag === 'latest' || versaoMenor(tag, minimo)) {
      hits.push({ file: e.path, line: null, pattern: `${engine}:${tag} abaixo do mínimo ${minimo}` });
    }
  }
  return hits;
}

export function g32EnginePin(entries, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  const minimos = cfg.engines || {};
  const alvo = entries.filter((e) => foraDeEscopo(e) === false && /compose[^/]*\.ya?ml$|docker-compose/i.test(e.path));
  if (!alvo.length) return [];
  if (!Object.keys(minimos).length) {
    return julga({ gate: 'pokayoke-g32', hits: [], cfg, na: 'tabela de versões mínimas não configurada (pokayoke.engines)' });
  }
  const hits = [];
  for (const e of alvo) hits.push(...hitsDeImagens(e, minimos));
  return julga({ gate: 'pokayoke-g32', hits, pattern: 'engine de infra abaixo da versão mínima', cfg });
}

// ---------------------------------------------------------------- G33 artifact-clean
/** Segredos que não podem ir num artefato: a lista ÚNICA do G1 (hygiene.mjs), só os de provedor
 *  de token — padrões de contexto (JWT, chave privada) geram falso positivo em bundle minificado. */
const SEGREDOS_ART = SEGREDOS.filter(([nome]) => ['AWS', 'GitHub', 'GitLab', 'OpenAI/Anthropic', 'Stripe', 'Slack', 'npm'].includes(nome)).map(([, re]) => re);

/** Hits do artefato: cada arquivo do dist (caminhada única do núcleo) vira .map publicado ou segredo. */
function hitsDeArtigo(rel, conteudo) {
  if (/\.map$/.test(rel)) return { file: rel, line: null, pattern: 'source map publicado no artefato' };
  if (TOKEN_FALSO.test(conteudo)) return null;
  return SEGREDOS_ART.some((re) => re.test(conteudo)) ? { file: rel, line: null, pattern: 'segredo embutido no artefato' } : null;
}

function varreDist(raiz, dist, fsLike) {
  const hits = [];
  for (const rel of listarArquivos(raiz, { fs: fsLike })) {
    let conteudo = '';
    try { conteudo = fsLike.readFileSync(path.join(raiz, rel), 'utf8'); } catch { continue; }
    const hit = hitsDeArtigo(`${dist}/${rel}`, conteudo);
    if (hit) hits.push(hit);
  }
  return hits;
}

export function g33ArtifactClean(entries, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  const fsLike = o.fs || fs;
  const dist = (cfg.artifact || {}).dist;
  // Host sem recorte de artefato declarado = não auditado (linha explícita — nunca silêncio).
  if (!dist) return julga({ gate: 'pokayoke-g33', hits: [], cfg, na: 'recorte de artefato não declarado no perfil (pokayoke.artifact.dist)' });
  const raiz = path.join(repoRoot(), dist);
  if (!fsLike.existsSync(raiz)) {
    return julga({ gate: 'pokayoke-g33', hits: [], cfg, na: `sem artefato de build em ${dist} (rode o build antes do tier completo)` });
  }
  return julga({ gate: 'pokayoke-g33', hits: varreDist(raiz, dist, fsLike), pattern: 'artefato com source map/segredo', cfg });
}
