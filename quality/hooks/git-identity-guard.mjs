#!/usr/bin/env node
// Guarda de identidade da branch main (hook core de git, não de agente):
// commit e push tocando main só passam com identidade na allowlist deste clone.
//
// Allowlist: git config --get-all chirossweloopharness.allowed-emails
// (semeada pelo install.mjs com o user.email do dono; multi-valor). Lista vazia nega: sem ela qualquer
// conta passaria e a guarda não guardaria nada.
// Modos: pre-commit (branch atual) e pre-push (refs do stdin: local_ref local_sha remote_ref remote_sha).
// No push, além da identidade corrente, cada commit novo levado a main precisa ter autor E committer na
// allowlist: é o que alcança o commit feito com --no-verify ou noutro clone.
// Verificação honesta: hook local se contorna com --no-verify; a barreira definitiva
// é o branch protection do GitHub ("restrict who can push" → só a conta do dono).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isMain } from '../lib/is-main.mjs';

const CONFIG_KEY = 'chirossweloopharness.allowed-emails';
const REF_MAIN = 'refs/heads/main';
const SHA_ZERADO = /^0+$/;

const gitOut = (root, args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};

/** Email que o git usará para author/committer (env > EMAIL > user.email), como o git resolve. */
function identityEmail(kind, root) {
  const fromEnv = process.env[`GIT_${kind}_EMAIL`] || process.env.EMAIL || '';
  return fromEnv.trim() || gitOut(root, ['config', '--get', 'user.email']);
}

/** Allowlist do clone (multi-valor). Vazia, a guarda nega: não há com quem comparar a identidade. */
function allowedEmails(root) {
  return gitOut(root, ['config', '--get-all', CONFIG_KEY]).split('\n').map((s) => s.trim()).filter(Boolean);
}

/** Identidade (autor OU committer) corrente fora da allowlist, ou allowlist vazia. Null quando ok. */
function identityViolation(root, allowed) {
  const author = identityEmail('AUTHOR', root);
  const committer = identityEmail('COMMITTER', root);
  const foreign = [author, committer].filter((email) => !allowed.includes(email));
  if (foreign.length === 0) return null;
  return { author, committer, foreign, allowed, semAllowlist: allowed.length === 0 };
}

/** Shas locais que o push leva para main (criação ou atualização; exclusão vem com sha zerado). */
function mainPushes(stdinText) {
  return stdinText.split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((p) => p.length >= 4 && p[2] === REF_MAIN && !SHA_ZERADO.test(p[1]))
    .map((p) => p[1]);
}

/**
 * Commits novos que o push leva para main (que ainda não estão em ref algum de um remoto) com autor ou
 * committer fora da allowlist. Null quando o push não toca main, nada é estranho ou o histórico não foi lido.
 */
function pushedCommitsViolation(root, stdinText, remote, allowed) {
  const shas = mainPushes(stdinText);
  if (shas.length === 0) return null;
  const alcance = remote ? `--remotes=${remote}` : '--remotes';
  const linhas = gitOut(root, ['log', '--format=%h%x09%ae%x09%ce', ...shas, '--not', alcance]).split('\n');
  const commits = [];
  for (const linha of linhas) {
    const [sha, autor, committer] = linha.split('\t');
    if (sha && (!allowed.includes(autor) || !allowed.includes(committer))) commits.push({ sha, autor, committer });
  }
  return commits.length ? { allowed, commits } : null;
}

/** Decisão do pre-commit: null libera; objeto detalha a negação (branch main, identidade estranha). */
function preCommitDecision(root) {
  const branch = gitOut(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  if (branch !== 'main') return null;
  return identityViolation(root, allowedEmails(root));
}

/** Decisão do pre-push: a identidade corrente e a dos commits novos que vão para main. */
function prePushDecision(root, stdinText, remote) {
  if (mainPushes(stdinText).length === 0) return null;
  const allowed = allowedEmails(root);
  return identityViolation(root, allowed) || pushedCommitsViolation(root, stdinText, remote, allowed);
}

function motivoDaNegacao(v) {
  if (v.commits) return 'commits com identidade fora da allowlist deste clone.';
  if (v.semAllowlist) return 'a allowlist de identidade deste clone está vazia (sem lista, qualquer conta passaria).';
  return 'identidade fora da allowlist deste clone.';
}

/** Linhas de detalhe da negação: os commits estranhos, ou a identidade corrente quando ela é o problema. */
function linhasDeDetalhe(v) {
  if (v.commits) return v.commits.map((c) => `  commit ${c.sha} — autor: ${c.autor} | committer: ${c.committer}`);
  const vazia = '(vazia — configure user.name/user.email)';
  return [`  autor:     ${v.author || vazia}`, `  committer: ${v.committer || vazia}`];
}

function printDeny(action, v) {
  console.error(`✗ ${action} para main bloqueado: ${motivoDaNegacao(v)}`);
  for (const linha of linhasDeDetalhe(v)) console.error(linha);
  console.error(`  permitido(s): ${v.allowed.join(', ') || '(ninguém)'}`);
  console.error('  main recebe apenas merges do fluxo (release/hotfix); trabalhe em feat/, fix/ ou chore/.');
  console.error(`  Ajuste a allowlist: git config --add ${CONFIG_KEY} <email>  — o instalador semeia com o user.email atual.`);
  console.error('  Hook local se contorna com --no-verify; a barreira definitiva é o branch protection no GitHub.');
}

/** Chamado pelo git-pre-commit.mjs antes dos gates: sai 1 na negação, 0 na liberação. */
export function enforcePreCommit(root) {
  const violation = preCommitDecision(root);
  if (violation) {
    printDeny('Commit', violation);
    process.exit(1);
  }
}

function readStdinRaw() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

if (isMain(import.meta.url)) {
  const mode = process.argv[2];
  const root = process.env.QUALITY_ROOT || process.cwd();
  if (mode === 'pre-commit') {
    enforcePreCommit(root);
  } else if (mode === 'pre-push') {
    const violation = prePushDecision(root, readStdinRaw(), process.argv[3]);
    if (violation) {
      printDeny('Push', violation);
      process.exit(1);
    }
  } else {
    console.error('uso: node quality/hooks/git-identity-guard.mjs pre-commit|pre-push');
    process.exit(2);
  }
  process.exit(0);
}
