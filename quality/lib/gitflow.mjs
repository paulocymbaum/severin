// Política Gitflow do projeto hospedeiro na camada do agente (harness); permanentes e matriz vêm
// do perfil (R3). Funções puras: recebem nomes/flags parseadas e devolvem { decision, key, params }
// (violação) ou { ok: true }. O parser reusa os utilitários de shell.mjs (palavras, prefixos e program)
// e não executa nada — uma fonte só para as duas guardas de PreToolUse.
// Exemplo SaaS: main ← release/x.y.z (pipeline) ← develop ⇄ feat|fix|chore ; hotfix nasce de main
// e volta para main + develop (backmerge).
import { programas } from './shell.mjs';
import { PROFILE } from './profile.mjs';

/** Tipo de branch → branch pai (de onde nasce). Permanentes e matriz vêm do perfil (R3);
 *  fallback legado = gitflow com RELEASE permanente (QG-025), morto na R5. */
const GF = PROFILE.gitflow || {};
const PERMANENT_LEGACY = ['main', 'develop', 'RELEASE'];
const PARENT_OF_LEGACY = { feat: 'develop', fix: 'develop', chore: 'develop', hotfix: 'main', release: 'develop' };
const MERGE_OK_LEGACY = {
  main: ['release', 'hotfix'],
  RELEASE: ['release'],
  develop: ['feat', 'fix', 'chore', 'hotfix', 'release'],
  feat: ['develop'], fix: ['develop'], chore: ['develop'],
  hotfix: ['main'],
  release: ['fix', 'hotfix'],
};

const PARENT_OF = GF.parentOf && Object.keys(GF.parentOf).length ? GF.parentOf : PARENT_OF_LEGACY;
export const PERMANENT = GF.permanent && GF.permanent.length ? GF.permanent : PERMANENT_LEGACY;
const MERGE_OK = GF.mergeOk && Object.keys(GF.mergeOk).length ? GF.mergeOk : MERGE_OK_LEGACY;
/** Opt-in do onboarding inicial (harness-init --merge-em-main): main aceita merge direto do agente
 *  (taxonomia + família main). Default desligado: main recebe conteúdo só pela esteira/do dono. */
const MERGE_EM_MAIN = GF.mergeEmMain === true;
/** Opt-in do dono (gitflow.pushMain): o agente pode EMPURRAR main (ex.: trunk sem esteira — o
 *  workflow do npm publica do main). Force e delete de main continuam proibidos em qualquer perfil. */
const PUSH_MAIN = GF.pushMain === true;

/** Branch pai de um TIPO de trabalho, declarada no perfil (fix/ → main aqui; → develop no legado).
 *  É a base para perguntas do tipo "a branch já está toda contida no pai?". */
export function paiDe(name) {
  return PARENT_OF[classifyBranch(name).kind] ?? PERMANENT[0] ?? 'main';
}

/** release/ exige versão semântica, com sufixo opcional (release/1.4.0, release/1.4.0-beta.1). */
const VERSION_RE = /^v?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/;

/** Matriz de merge: branch atual → origens permitidas (chaves da taxonomia ou permanentes). */

/** Classificação parametrizada pela configuração efetiva (perfil do hospedeiro ou teste). */
function classificaCom(name, { permanent, parentOf }) {
  if (permanent.includes(name)) return { type: 'permanent', name };
  const kind = Object.keys(parentOf).find((k) => name === k || name.startsWith(`${k}/`));
  if (!kind) return { type: 'fora', name };
  if (kind === 'release') return { type: 'release', kind, name, versionOk: VERSION_RE.test(name.slice('release/'.length)) };
  return { type: kind, kind, name };
}

/** Classifica um nome de branch: permanente, taxonomia (com versão para release) ou fora.
 *  `cfg` (gitflow de OUTRO repo — o hook avalia `cd outro && git …`) classifica pela taxonomia
 *  daquele repo; sem cfg, vale o perfil desta instalação. */
export function classifyBranch(name, cfg) {
  return classificaCom(name, cfg ? classificacaoDe(cfg) : { permanent: PERMANENT, parentOf: PARENT_OF });
}

/** Taxonomia efetiva de um cfg (gitflow do repo alvo; chaves ausentes caem nos defaults do núcleo). */
function classificacaoDe(cfg) {
  const g = efetivoDe(Object.assign({ permanent: [], parentOf: {}, mergeOk: {}, mergeEmMain: false }, cfg || {}));
  return { permanent: g.permanent, parentOf: g.parentOf };
}

const keyOf = (name) => {
  const cls = classifyBranch(name ?? '');
  return cls.type === 'permanent' ? cls.name : cls.kind ?? 'fora';
};

const OK = { ok: true };
const deny = (key, params) => ({ decision: 'deny', key, params });

/** Dica de correção por branch atual quando um merge viola a matriz. */
const MERGE_HINT = { main: 'mainWork', release: 'releaseBase', hotfix: 'hotfixBase' };

/** Criação de branch (git switch -c / checkout -b): taxonomia, branch pai e versão. */
export function createDecision(name, current, startPoint, cfg) {
  const cls = classifyBranch(name ?? '', cfg);
  if (cls.type === 'permanent' || cls.type === 'fora') return deny('gitflow.taxonomy', { branch: name });
  if (cls.kind === 'release' && !cls.versionOk) return deny('gitflow.create.releaseVersion', { branch: name });
  const parent = cfg ? classificacaoDe(cfg).parentOf[cls.kind] : PARENT_OF[cls.kind];
  if (current === parent || String(startPoint || '').replace(/^origin\//, '') === parent) return { ...OK, parent, branch: name };
  return deny('gitflow.create.wrongParent', { kind: cls.kind, parent, current: current ?? 'HEAD', branch: name });
}

/** Configuração efetiva do merge: `cfg` (teste/reavaliação) sobrescreve; ausente herda o perfil. */
function efetivoDe(cfg) {
  const g = cfg ?? {};
  return {
    permanent: g.permanent && g.permanent.length ? g.permanent : PERMANENT,
    parentOf: g.parentOf && Object.keys(g.parentOf).length ? g.parentOf : PARENT_OF,
    mergeOk: g.mergeOk && Object.keys(g.mergeOk).length ? g.mergeOk : MERGE_OK,
    mergeEmMain: g.mergeEmMain === undefined ? MERGE_EM_MAIN : g.mergeEmMain === true,
  };
}

/** Alvo main: o opt-in cobre esta origem? (taxonomia declarada e a própria família main, com origin/ normalizado). */
function optInCobriria(fonte, efetivo) {
  const srcReal = keyDe(String(fonte ?? '').replace(/^origin\//, ''), efetivo);
  return srcReal === 'main' || efetivo.parentOf[srcReal] != null;
}

/**
 * Direção de merge entre a branch atual e a origem: { ok } ou violação com a dica correta.
 * `cfg` (opcional) sobrescreve o perfil — testes unitários e reavaliação sem reiniciar o processo.
 * O opt-in do onboarding (`mergeEmMain`) decide o alvo main: ligado, aceita trabalho da taxonomia
 * e a família main (origin/main incluso); desligado, nega com a mensagem que ensina a habilitar.
 */
export function mergeDecision(current, source, cfg = {}) {
  const efetivo = efetivoDe(cfg);
  const cur = keyDe(current, efetivo);
  const src = keyDe(source, efetivo);
  if ((efetivo.mergeOk[cur] ?? []).includes(src)) return OK;
  if (cur === 'main' && optInCobriria(source, efetivo)) {
    if (efetivo.mergeEmMain) return OK;
    return deny('gitflow.merge.mainOptIn', { source: source ?? '?', current: current ?? 'HEAD' });
  }
  const hint = cur === 'develop' ? (src === 'main' ? 'mainToDevelop' : 'developTaxonomy') : MERGE_HINT[cur] ?? 'featureCross';
  return deny(`gitflow.merge.hint.${hint}`, { source: source ?? '?', current: current ?? 'HEAD' });
}

/** keyOf parametrizado (a classificação efetiva do mergeDecision). */
const keyDe = (name, cfg) => {
  const cls = classificaCom(name ?? '', cfg);
  return cls.type === 'permanent' ? cls.name : cls.kind ?? 'fora';
};

function pushPermanent(op, cls, cfg = {}) {
  // cfg de OUTRO repo vem com pushMain explícito: o fallback da SESSÃO só vale quando o caller não declarou nada.
  const pushMain = cfg.pushMain === undefined ? PUSH_MAIN : cfg.pushMain === true;
  if (op.deleting) return deny('gitflow.delete.protected', { branch: cls.name });
  if (op.force || op.forceWithLease) return deny('gitflow.push.forceProtected', { branch: cls.name });
  if (cls.name === 'main') {
    // Opt-in do perfil: allow COM chave — o hook emite audit trail no transcript (push do agente
    // sob autorização do dono fica visível; um allow mudo seria indistinguível do push do dono).
    return pushMain ? { ok: true, key: 'gitflow.push.mainOptin' } : deny('gitflow.push.main', {});
  }
  // RELEASE (QG-025): a negação aponta o caminho certo — bump pelo gêmeo local, não commit direto.
  if (cls.name === 'RELEASE' && !op.currentIsMergeCommit) return deny('gitflow.push.releaseDirect', {});
  return op.currentIsMergeCommit ? OK : deny('gitflow.push.developDirect', {});
}

/** Push: destino protegido, força, delete de branch e origem do conteúdo em develop.
 *  `cfg` é costura de TESTE (espelha mergeDecision acima): o único caller de produção
 *  (quality/hooks/pre-bash-gitflow.mjs) nunca a passa — o opt-in vem do perfil do hospedeiro
 *  (PUSH_MAIN) e é coerido booleano; valor não-true no cfg é ignorado. */
export function pushDecision(op, cfg = {}) {
  if (op.mirror) return deny('gitflow.push.mirror', {});
  const cls = classifyBranch(op.target ?? '');
  if (cls.type === 'permanent') return pushPermanent(op, cls, cfg);
  if (cls.type === 'release' && (op.force || op.forceWithLease)) return deny('gitflow.push.forceProtected', { branch: op.target });
  if (op.force) return deny('gitflow.push.force', { branch: op.target });
  if (op.deleting && op.targetMerged !== true) return { decision: 'ask', key: 'gitflow.delete.unmerged', params: { branch: op.target } };
  return OK;
}

/** Pull: branches de trabalho exigem rebase (história linear); permanentes aceitam merge pull.
 *  `git pull <remote> <branch>` SEM rebase produz um merge daquela branch na atual — passa pela
 *  MESMA matriz de merge (antes: `git pull origin feat/x` na main entrava sem consultar o fluxo).
 *  Com `--rebase` é a forma documentada de atualizar o trabalho a partir do pai: valem as regras
 *  de rebase, não a matriz. */
export function pullDecision(current, rebase, source, cfg) {
  if (source && source !== current && !rebase) {
    const d = mergeDecision(current, source, cfg);
    if (d.decision) return d;
  }
  if (['feat', 'fix', 'chore'].includes(keyDe(current, classificacaoDe(cfg))) && !rebase) return deny('gitflow.pull.rebase', { branch: current });
  return OK;
}

/** Cherry-pick cria commit direto na branch atual: em permanente é o mesmo que commitar nela. */
export function cherryPickDecision(current, cfg) {
  return isPermanent(current, cfg) ? deny('gitflow.cherryPick.protected', { branch: current }) : OK;
}

const isPermanent = (name, cfg) => classifyBranch(name ?? '', cfg).type === 'permanent';

/** Rebase e reset --hard nunca reescrevem main/develop (história compartilhada). */
export function rebaseDecision(current, cfg) {
  return isPermanent(current, cfg) ? deny('gitflow.rebase.protected', { branch: current }) : OK;
}

export function resetDecision(current, hard, cfg) {
  return hard && isPermanent(current, cfg) ? deny('gitflow.reset.protected', { branch: current }) : OK;
}

export function branchDeleteDecision(name, cfg) {
  return isPermanent(name, cfg) ? deny('gitflow.delete.protected', { branch: name }) : OK;
}

// ------------------------------------------------------------------ parser de comandos git

/** Opções globais (antes do subcomando) que consomem o argumento seguinte. */
const GLOBAL_VAL_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--exec-path']);
/** Opções de subcomando que consomem o argumento seguinte (-c aqui é criação/cópia, não config). */
const VAL_FLAGS = new Set(['-C', '--git-dir', '--work-tree', '--namespace', '-m', '--message', '-F', '--file', '--author', '--date', '--cleanup']);
/** `-c push.force=true` força todo push e `-c remote.<nome>.mirror=true` equivale a --mirror: sem
 *  olhar o `-c` global, a linha de comando burlava a proteção de main com um push "normal". */
const CONFIG_DE_FORCA = /^(push\.force|remote\.[^=]+\.mirror)=(?:true|yes|on|1)$/i;
const CONFIG_DE_ESPELHO = /^remote\./;

function clean(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (VAL_FLAGS.has(args[i])) { i++; continue; }
    out.push(args[i]);
  }
  return out;
}

/** O token é a opção `nome`? Formas que o git aceita e a igualdade exata perdia: cluster curto
 *  (`-fv` leva `-f`; `--de` era `--delete`), `--opcao=valor` (`--force-with-lease=main:abc`) e
 *  prefixo de opção longa (`--forc`). Guard é conservador: prefixo de opção perigosa conta como
 *  ela — negar a mais nunca reescreve main; negar a menos, sim. */
function tokenEh(token, nome) {
  if (nome.startsWith('--')) return token.startsWith('--') && nome.startsWith(token.split('=')[0]);
  return token.startsWith('-') && !token.startsWith('--') && token.includes(nome.slice(1));
}

const positionals = (args) => clean(args).filter((w) => !w.startsWith('-'));
const hasFlag = (args, ...names) => clean(args).some((w) => names.some((n) => tokenEh(w, n)));

/** Divide o comando em ops git (uma por comando simples), sem executar nada e sem falsos positivos. */
export function parseGitOps(cmd) {
  const ops = [];
  for (const ws of programas(cmd ?? '')) {
    if (ws.length > 0 && ws[0].split('/').pop() === 'git') {
      const op = parseGit(ws.slice(1));
      if (op) ops.push(op);
    }
  }
  return ops;
}

const MUTATING_SIMPLE = ['stash', 'revert'];
const RESOLVER_SIMPLE = ['add', 'restore', 'rm'];

/** Handlers por subcomando; funções pequenas mantêm cc e Halstead dentro dos tetos. */
const HANDLERS = {
  switch: parseSwitch,
  checkout: parseCheckout,
  merge: parseMerge,
  push: parsePush,
  branch: parseBranch,
  pull: parsePull,
  commit: () => ({ op: 'commit', mutating: true }),
  reset: (args) => ({ op: 'reset', mutating: true, hard: hasFlag(args, '--hard') }),
  rebase: (args) => parseResolver(args, 'rebase'),
  'cherry-pick': (args) => parseResolver(args, 'cherry-pick'),
  ...Object.fromEntries(RESOLVER_SIMPLE.map((s) => [s, () => ({ op: s, mutating: true, resolver: true })])),
  ...Object.fromEntries(MUTATING_SIMPLE.map((s) => [s, () => ({ op: s, mutating: true })])),
};

/** Opções globais que mudam o significado do subcomando: `forca` (push.force=true) e `espelho`
 *  (remote.<nome>.mirror=true, que também força). */
function globalsDe(rest) {
  const g = { forca: false, espelho: false };
  let i = 0;
  while (i < rest.length && rest[i].startsWith('-')) {
    const valor = rest[i] === '-c' ? rest[i + 1] : rest[i].startsWith('--config=') ? rest[i].slice('--config='.length) : null;
    if (valor !== null && CONFIG_DE_FORCA.test(valor)) g[CONFIG_DE_ESPELHO.test(valor) ? 'espelho' : 'forca'] = true;
    i += GLOBAL_VAL_OPTS.has(rest[i]) ? 2 : 1;
  }
  return { resto: rest.slice(i), g };
}

export function parseGit(rest) {
  const { resto, g } = globalsDe(rest);
  const [sub, ...args] = resto;
  const handler = HANDLERS[sub];
  if (!handler || args.includes('--help') || args.includes('-h')) return null;
  return handler(args, g); // demais subcomandos são leitura ou fora do escopo do fluxo
}

/** `git pull <remote> <branch>` traz conteúdo daquela branch: a origem passa pela matriz de merge. */
function parsePull(args) {
  const pos = positionals(args);
  return {
    op: 'pull', mutating: true, rebase: hasFlag(args, '-r', '--rebase'), ffOnly: hasFlag(args, '--ff-only'),
    source: pos.length >= 2 ? pos[1].replace(/^origin\//, '') : null,
  };
}

function parseSwitch(args) {
  const branch = positionals(args)[0];
  if (!branch || hasFlag(args, '-t', '--track', '-d', '--detach')) return null;
  return { op: 'switch', mutating: true, create: hasFlag(args, '-c', '--create', '--orphan'), branch, startPoint: positionals(args)[1] ?? null };
}

function parseCheckout(args) {
  if (clean(args).includes('--')) return { op: 'checkout', mutating: true, resolver: true };
  const create = hasFlag(args, '-b', '-B', '--orphan');
  const branch = positionals(args)[0];
  if (!branch) return null;
  const track = hasFlag(args, '-t', '--track') || branch.startsWith('origin/');
  return { op: 'checkout', mutating: create, create, branch: track ? branch.replace(/^origin\//, '') : branch, startPoint: positionals(args)[1] ?? null };
}

function parseMerge(args) {
  if (hasFlag(args, '--abort', '--continue')) return { op: 'merge', mutating: true, resolver: true };
  const [primeiro] = positionals(args);
  const source = primeiro ? primeiro.replace(/^origin\//, '') : null;
  return source ? { op: 'merge', mutating: true, source } : null;
}

const isSpec = (w) => w === 'HEAD' || w.includes(':') || w.includes('@{') || w.startsWith('refs/') || w.startsWith('+');

function parsePush(args, global) {
  if (hasFlag(args, '--dry-run', '-n')) return null;
  const g = global || {};
  const mirror = hasFlag(args, '--mirror') || g.espelho === true;
  const force = hasFlag(args, '--force', '-f') || g.forca === true || mirror;
  const pos = positionals(args);
  let remote = 'origin';
  let specs = pos;
  if (pos.length && !isSpec(pos[0])) {
    remote = pos[0];
    specs = pos.slice(1);
  }
  const deleting = hasFlag(args, '--delete', '-d');
  const targets = specs.length ? specs.map((s) => {
    const forcadoNoSpec = s.startsWith('+');
    const spec = s.replace(/^\+/, '').replace(/^refs\/heads\//, '');
    const specDelete = spec.startsWith(':');
    const [src, dst] = spec.split(':');
    const branch = deleting || specDelete ? (dst || src) : dst || (src === 'HEAD' ? '@current' : src);
    // O '+' do refspec é força por alvo (git push origin +main): conta como force no alvo —
    // sem isso, `+main` burlaria o forceProtected mesmo com pushMain ligado (review iter-2).
    return { branch, deleting: deleting || specDelete, force: force || forcadoNoSpec };
  }) : [{ branch: '@current', deleting, force }];
  // --all/--branches empurra TODAS as branches: cada permanente é alvo (antes só a atual era avaliada
  // e main seguia junto sem passar pela política). --mirror nega à parte no hook/pushDecision.
  if (hasFlag(args, '--all', '--branches')) for (const p of PERMANENT) targets.push({ branch: p, deleting: false, force });
  return { op: 'push', mutating: true, force, forceWithLease: hasFlag(args, '--force-with-lease'), delete: deleting, mirror, remote, targets };
}

function parseResolver(args, op) {
  return hasFlag(args, '--abort', '--continue', '--skip')
    ? { op, mutating: true, resolver: true }
    : { op, mutating: true };
}

function parseBranch(args) {
  if (!hasFlag(args, '-d', '-D', '--delete')) return null;
  const branch = positionals(args)[0];
  return branch ? { op: 'branch-delete', mutating: true, branch, force: hasFlag(args, '-D') } : null;
}
