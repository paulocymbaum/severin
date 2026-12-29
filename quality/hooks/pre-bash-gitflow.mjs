#!/usr/bin/env node
// PreToolUse (Bash): Gitflow determinístico do projeto hospedeiro para repositório compartilhado.
// Criação de branch (taxonomia + branch pai correta), matriz de merge, push/pull com
// sincronização obrigatória com origin e bloqueio de operações mutantes durante conflito.
// Decisões: deny (motivo acionável em pt-BR) ou ask (quando o remote não pôde ser verificado).
// Política pura em quality/lib/gitflow.mjs; consultas de estado em quality/lib/gitstate.mjs.
// Sem comando git relevante ou fora de repositório → sai em milissegundos.
import fs from 'node:fs';
import path from 'node:path';
import { readStdinJson, repoRoot } from '../lib/util.mjs';
import { loadProfile } from '../lib/profile.mjs';
import { programas } from '../lib/shell.mjs';
import { isMain } from '../lib/is-main.mjs';
import { t } from '../lib/messages.mjs';
import {
  parseGit, classifyBranch, createDecision, mergeDecision, pushDecision,
  pullDecision, rebaseDecision, resetDecision, branchDeleteDecision, cherryPickDecision,
} from '../lib/gitflow.mjs';
import {
  isGitRepo, repoTop, currentBranch, conflictState, fetchOrigin, behindCount, behindCommits,
  remoteStatus, isMergeCommit, estaMergedNoPai, RUNBOOK, fileList,
} from '../lib/gitstate.mjs';

const deny = (key, params) => ({ decision: 'deny', key, params });

/** Sufixo de auditoria para mensagens de bloqueio por sincronização: " — abc1234, def5678 (+3)"
 *  (máx. 5 hashes do repo que decidiu). Vazio quando não há o que listar (H-2). */
function auditoriaDeCommits(root, branch, count) {
  if (!count) return '';
  const hashes = behindCommits(root, branch);
  if (!hashes.length) return '';
  return ` — ${hashes.join(', ')}${count > hashes.length ? ` (+${count - hashes.length})` : ''}`;
}

/** Contexto compartilhado: branch atual, conflito e sincronização com origin sob demanda. */
function newCtx(root, cmd, cfg) {
  const branch = currentBranch(root);
  const conflict = conflictState(root);
  let fetched = null;
  const ctx = {
    root, cmd, cfg, branch, conflict,
    runbook: RUNBOOK[conflict.kind] ?? RUNBOOK.merge,
    cls: branch && branch !== 'HEAD' ? classifyBranch(branch, cfg) : null,
    decide(d) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d.decision, permissionDecisionReason: t(d.key, { cmd, branch: branch ?? 'HEAD', ...d.params }) } };
    },
    fetchError: () => fetched?.error ?? '',
    syncCmd: (name) => (classifyBranch(name, ctx.cfg).type === 'permanent' ? 'git pull --ff-only' : `git pull --rebase origin ${name}`),
  };
  ctx.ensureFetch = () => { fetched ??= fetchOrigin(root); return fetched.ok; };
  return ctx;
}

/** Conflito ativo: só passam operações de resolução (add/restore/rm/--continue/--abort). */
function conflictGate(op, ctx) {
  if (ctx.conflict.files.length === 0) return null;
  const run = ctx.runbook;
  if (op.op === 'commit') return ctx.decide(deny('gitflow.commit.conflict', { kind: run.label, files: fileList(ctx.conflict.files), finish: run.finish }));
  if (!op.resolver) return ctx.decide(deny('gitflow.conflict.pending', { kind: run.label, files: fileList(ctx.conflict.files), abort: run.abort }));
  return null;
}

/** Confirma a política pura; devolve a decisão formatada ou null quando aprovada. */
const check = (d, ctx) => (d.decision ? ctx.decide(d) : null);

function handleCreate(op, ctx) {
  if (!op.create || !ctx.cls) return null;
  const d = createDecision(op.branch, ctx.cls.name, op.startPoint, ctx.cfg);
  if (d.decision) return ctx.decide(d);
  if (!ctx.ensureFetch()) return ctx.decide({ decision: 'ask', key: 'gitflow.fetch.failed', params: { error: ctx.fetchError() } });
  const behind = behindCount(ctx.root, d.parent);
  if (behind === 0) return null;
  return ctx.decide(deny('gitflow.create.parentBehind', { parent: d.parent, count: behind, commits: auditoriaDeCommits(ctx.root, d.parent, behind), branch: op.branch, cmd: `git switch ${d.parent} && git pull --ff-only && git switch -c ${op.branch}` }));
}

function handleMerge(op, ctx) {
  if (op.resolver || !ctx.cls) return null;
  return check(mergeDecision(ctx.cls.name, op.source, ctx.cfg), ctx);
}

function handleCommit(op, ctx) {
  if (ctx.cls?.name === 'main') return ctx.decide(deny('gitflow.commit.main', {}));
  if (ctx.cls?.name === 'develop') return ctx.decide(deny('gitflow.commit.develop', {}));
  return null;
}

/** Política de cada alvo do push (destino protegido, força, delete, develop só via merge).
 *  Allow do opt-in volta com chave (audit trail) e SEM curto-circuitar sync/ask — handlePush acumula. */
function pushTargetDecision(tg, op, ctx) {
  const name = tg.branch === '@current' ? ctx.branch : tg.branch;
  if (!name) return null;
  const d = pushDecision({
    target: name, deleting: tg.deleting, force: op.force || tg.force === true, forceWithLease: op.forceWithLease,
    currentIsMergeCommit: isMergeCommit(ctx.root), targetMerged: estaMergedNoPai(ctx.root, name),
  }, ctx.cfg);
  if (d.decision) return ctx.decide(d);
  if (d.key) return { audit: d.key, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: t(d.key, { branch: name }) } };
  return null;
}

/** Sincronização obrigatória com origin para cada alvo do push (atrás ou divergido bloqueia). */
function pushSyncDecision(tg, ctx) {
  const name = tg.branch === '@current' ? ctx.branch : tg.branch;
  if (!name || tg.deleting || classifyBranch(name, ctx.cfg).type === 'fora') return null;
  const rs = remoteStatus(ctx.root, name);
  if (!rs.exists || rs.behind === 0) return null;
  const key = rs.ahead > 0 ? 'gitflow.push.diverged' : 'gitflow.push.behind';
  // auditoria: o número vem DESTE repo (raiz impressa) e os commits que o compõem vêm junto —
  // cross-repo na sessão já não contamina e o dono confere o bloqueio na hora (H-2)
  return ctx.decide(deny(key, { repo: path.basename(ctx.root), branch: name, count: rs.behind, ahead: rs.ahead, behind: rs.behind, commits: auditoriaDeCommits(ctx.root, name, rs.behind), cmd: ctx.syncCmd(name) }));
}

function handlePush(op, ctx) {
  // Deny/ask (permissionDecision) vence na hora; allow do opt-in (audit) é ACUMULADO — nunca
  // curto-circuits o gate de sincronização, o ask de remote inacessível nem os demais alvos.
  let allowOptin = null;
  for (const tg of op.targets) {
    const d = pushTargetDecision(tg, op, ctx);
    if (!d) continue;
    if (d.audit) { allowOptin ??= d; continue; }
    return d;
  }
  if (op.delete) return allowOptin;
  if (!ctx.ensureFetch()) return ctx.decide({ decision: 'ask', key: 'gitflow.fetch.failed', params: { error: ctx.fetchError() } });
  for (const tg of op.targets) {
    const d = pushSyncDecision(tg, ctx);
    if (d) return d;
  }
  return allowOptin;
}

const HANDLERS = {
  switch: handleCreate,
  checkout: handleCreate,
  merge: handleMerge,
  commit: handleCommit,
  push: handlePush,
  pull: (op, ctx) => check(pullDecision(ctx.cls ? ctx.cls.name : null, op.rebase, op.source, ctx.cfg), ctx),
  'cherry-pick': (op, ctx) => (op.resolver || !ctx.cls ? null : check(cherryPickDecision(ctx.cls.name, ctx.cfg), ctx)),
  rebase: (op, ctx) => (op.resolver || !ctx.cls ? null : check(rebaseDecision(ctx.cls.name, ctx.cfg), ctx)),
  reset: (op, ctx) => (ctx.cls ? check(resetDecision(ctx.cls.name, op.hard, ctx.cfg), ctx) : null),
  'branch-delete': (op, ctx) => check(branchDeleteDecision(op.branch, ctx.cfg), ctx),
};

/** Opções globais do git que consomem o argumento seguinte (para achar o `-C <dir>`). */
const OPCOES_GLOBAIS_COM_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--exec-path']);

/** Alvo de um programa: segue `cd` (cwd da sessão muda) e honra `git -C <dir>`; `--git-dir`/`~`/`cd -`
 *  deixam o repo INDETERMINADO. Devolve { cd } | { raiz } (raiz null = indeterminada) | null (não muda). */
function alvoDoPrograma(ws, cwd) {
  const head = String(ws[0] ?? '').split('/').pop();
  if (head === 'cd') {
    const destino = String(ws[1] ?? '');
    if (cwd === null || !destino || destino === '-' || destino.startsWith('~')) return { cd: null };
    return { cd: path.resolve(cwd, destino) };
  }
  if (head !== 'git') return null;
  let base = cwd;
  for (let i = 1; i < ws.length; i++) {
    const flag = String(ws[i]);
    if (flag === '--' || !flag.startsWith('-')) break;
    if (flag.startsWith('--git-dir') || flag.startsWith('--work-tree') || flag.startsWith('--namespace')) return { raiz: null };
    if (flag.startsWith('--config=')) continue;
    if (flag === '-C') {
      const dir = String(ws[i + 1] ?? '');
      if (!dir) return { raiz: null };
      base = path.resolve(base, dir);
      i += 1;
      continue;
    }
    if (OPCOES_GLOBAIS_COM_VALOR.has(flag)) i += 1;
  }
  return { raiz: base };
}

/** Nota de auditoria (additionalContext — não bloqueia): repo alvo fora do fluxo da sessão. */
const nota = (key, params) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: t(key, params) } });

/** Gitflow COMPLETO de outro repo (perfil dele; defaults do NÚCLEO para o que faltar — nunca os da
 *  sessão: o perfil daqui não pode decidir o fluxo de um repo que tem o próprio). */
function cfgDeRepo(root) {
  const gf = loadProfile({ root, env: process.env }).profile.gitflow || {};
  return {
    permanent: gf.permanent && gf.permanent.length ? gf.permanent : ['main', 'develop'],
    parentOf: gf.parentOf && Object.keys(gf.parentOf).length ? gf.parentOf : { feat: 'develop', fix: 'develop', chore: 'develop', hotfix: 'main', release: 'develop' },
    mergeOk: gf.mergeOk && Object.keys(gf.mergeOk).length ? gf.mergeOk : { main: ['release', 'hotfix'], develop: ['feat', 'fix', 'chore', 'hotfix', 'release'] },
    mergeEmMain: gf.mergeEmMain === true,
    pushMain: gf.pushMain === true,
  };
}

/** Decisão (ou null) para o payload do PreToolUse; exportada para o despachante pre-bash-dispatch.mjs.
 *
 *  REPO ALVO: cada comando git é avaliado contra o repo onde ELE roda — o cwd acompanha os `cd` da
 *  linha e o `git -C`, e subdiretório resolve para o repo real (rev-parse --show-toplevel). O fluxo da
 *  sessão NUNCA decide por outro repo: repo alvo com harness próprio é avaliado pelo perfil DELE; sem
 *  harness, nota de auditoria (não bloqueia). Foi assim que um `cd job-scout && git push` foi bloqueado
 *  com o estado do portfolio-cv (regressão real de sessão do dono, 2026-12-21). */
/** Avalia uma op git contra um contexto (sessão ou repo alvo): decisão ou null. */
const avaliar = (op, ctx) => conflictGate(op, ctx) ?? HANDLERS[op.op]?.(op, ctx) ?? null;

/** Decide sobre UM programa git. Repo da sessão → contexto da sessão; outro repo COM harness →
 *  contexto do perfil DELE; sem harness → nota (nunca bloqueia com dados da sessão). */
function decidirComandoGit(raizCrua, ws, sessao, ctxDaSessao, cacheDeRaiz, cmd) {
  const op = parseGit(ws.slice(1));
  if (!op) return {};
  if (raizCrua === null) return { nota: nota('gitflow.raizDesconhecida', { cmd }) };
  if (!cacheDeRaiz.has(raizCrua)) cacheDeRaiz.set(raizCrua, repoTop(raizCrua));
  const raiz = cacheDeRaiz.get(raizCrua);
  if (!raiz) return {}; // não é repo: o próprio git falha — nada a avaliar
  if (raiz === path.resolve(sessao)) return { decisao: avaliar(op, ctxDaSessao) };
  if (!fs.existsSync(path.join(raiz, 'quality', 'profile'))) return { nota: nota('gitflow.repoSemHarness', { repo: path.basename(raiz) }) };
  return { decisao: avaliar(op, newCtx(raiz, cmd, cfgDeRepo(raiz))) };
}

export function evaluate(input) {
  const cmd = input.tool_input?.command ?? '';
  if (!/\bgit\b/.test(cmd)) return null;
  const sessao = repoRoot();
  if (!isGitRepo(sessao)) return null;
  const lista = programas(cmd);
  if (!lista.some((ws) => String(ws[0] ?? '').split('/').pop() === 'git')) return null;
  // cwd inicial: o do shell que vai rodar o comando (payload do Bash), senão a raiz da sessão
  const cwdInicial = typeof input.tool_input?.cwd === 'string' && path.isAbsolute(input.tool_input.cwd) ? input.tool_input.cwd : sessao;
  let cwd = cwdInicial;
  let notaDeFora = null;
  const ctxDaSessao = newCtx(sessao, cmd, undefined);
  const cacheDeRaiz = new Map();
  for (const ws of lista) {
    const alvo = alvoDoPrograma(ws, cwd);
    if (!alvo) continue;
    if (alvo.cd !== undefined) { cwd = alvo.cd; continue; }
    const r = decidirComandoGit(alvo.raiz, ws, sessao, ctxDaSessao, cacheDeRaiz, cmd);
    if (r.nota) notaDeFora ??= r.nota;
    if (r.decisao) return r.decisao;
  }
  return notaDeFora;
}

if (isMain(import.meta.url)) {
  const out = evaluate(readStdinJson());
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
