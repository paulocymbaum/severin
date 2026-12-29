// Reconhece commit, push e deploy em comandos Bash sem falsos positivos em strings,
// mensagens de commit, heredocs ou echo. Não executa nada.

/** Remove corpos de heredoc (<<EOF … EOF), mantendo a linha que abre o heredoc. */
export function stripHeredocs(cmd) {
  const out = [];
  const pending = [];
  for (const line of cmd.split('\n')) {
    if (pending.length) {
      const [word, dash] = pending[0];
      if ((dash ? line.trim() : line) === word || line.trim() === word) pending.shift();
      continue;
    }
    out.push(line);
    for (const m of line.matchAll(/<<(-?)\s*(['"]?)([A-Za-z_][\w]*)\2/g)) pending.push([m[3], m[1] === '-']);
  }
  return out.join('\n');
}

/**
 * Dois caracteres consumidos juntos fora de aspas simples: sequência de escape e `$(`, que abre uma
 * substituição de comando. Devolve quantos caracteres o loop deve avançar (0 quando não é o caso).
 */
function parEspecial(cmd, i, st) {
  const c = cmd[i];
  if (st.quote === "'") return 0;
  if (c === '\\') { st.cur += c + (cmd[i + 1] ?? ''); return 2; }
  if (c === '$' && cmd[i + 1] === '(') { st.depth++; st.cur += '$('; return 2; }
  return 0;
}

/** Divide em comandos simples nos operadores ; & | && || e quebras de linha fora de aspas e de $( ). */
export function splitCommands(cmd) {
  const segs = [];
  const st = { cur: '', quote: null, depth: 0 };
  const flush = () => { if (st.cur.trim()) segs.push(st.cur.trim()); st.cur = ''; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (parEspecial(cmd, i, st)) { i++; continue; }
    if (st.quote) { quotedChar(st, c); continue; }
    if (c === "'" || c === '"' || c === '`') { st.quote = c; st.cur += c; continue; }
    if (c === ')' && st.depth > 0) { st.depth--; st.cur += c; continue; }
    if (st.depth === 0 && ';&|\n'.includes(c)) { flush(); continue; }
    st.cur += c;
  }
  flush();
  return segs;
}

function quotedChar(st, c) {
  if (c === st.quote) st.quote = null;
  else if (st.quote === '"' && c === ')' && st.depth > 0) st.depth--;
  st.cur += c;
}

/** Palavras de um comando simples, sem aspas. */
export function words(segment) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i];
    if (quote) {
      if (c === quote) quote = null;
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; has = true; continue; }
    if (c === '\\') { cur += segment[i + 1] ?? ''; i++; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
    has = true;
  }
  if (has || cur) out.push(cur);
  return out;
}

export const PREFIXES = new Set([
  'sudo', 'rtk', 'command', 'time', 'nohup', 'env', 'exec', 'npx', 'pnpx', 'bunx',
  'timeout', 'nice', 'xargs', 'flock', 'stdbuf',
]);

/**
 * Prefixos cujo próprio operando vem antes do comando: `timeout 60 git push`, `flock /tmp/trava git push`.
 * Nos demais (sudo, env, nice…) o comando é o primeiro token que não é flag do prefixo.
 */
const PREFIXO_COM_OPERANDO = new Set(['timeout', 'flock']);

/** Flags de cada prefixo que consomem o token seguinte (`sudo -u deploy git push`, `nice -n 5 git push`). */
const FLAG_COM_VALOR = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-T', '-U'],
  env: ['-u', '-C', '-S'],
  nice: ['-n', '--adjustment'],
  timeout: ['-k', '-s', '--signal'],
  flock: ['-w', '-E'],
  xargs: ['-I', '-L', '-n', '-P', '-s', '-d', '-a', '-E', '-e'],
};

/** Índice do primeiro token depois das flags e do operando de um prefixo, a partir de `i`. */
function depoisDasFlags(ws, i, prefixo) {
  const comValor = FLAG_COM_VALOR[prefixo] ?? [];
  let operandos = PREFIXO_COM_OPERANDO.has(prefixo) ? 1 : 0;
  while (i < ws.length) {
    if (ws[i].startsWith('-')) i += comValor.includes(ws[i]) ? 2 : 1;
    else if (operandos > 0) { operandos--; i++; }
    else break;
  }
  return i;
}

/**
 * Palavras do comando sem as atribuições `VAR=x` e sem os prefixos (sudo, env, timeout…) com suas flags.
 * Única fonte: as duas guardas de PreToolUse leem o mesmo resultado.
 */
export function program(ws) {
  let i = 0;
  while (i < ws.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i])) i++;
    else if (PREFIXES.has(ws[i])) i = depoisDasFlags(ws, i + 1, ws[i]);
    else break;
  }
  return ws.slice(i);
}

/**
 * Tira do começo e do fim de um comando simples os delimitadores de subshell e de grupo (`(`, `{`, `}`, `)`),
 * colados ou separados: `(cd /x`, `git push)`, `{ git push`, `}`. Não alcança texto entre aspas.
 */
function semDelimitadores(seg) {
  return seg.replace(/^\s*[({]+\s*/, '').replace(/[)}\s]+$/, '');
}

/** Palavras de controle de fluxo e negação que podem vir antes do programa real: `then git push`, `! git push`. */
const CONTROLE = new Set(['then', 'do', 'else', 'elif', '!', 'if', 'while', 'until']);

/**
 * Tira do começo as palavras de controle: o comando real vem depois de `then`/`do`/`else`, e a condição
 * de `until`/`while` e a forma negada (`! git push`) são executadas do mesmo jeito.
 */
function semControle(ws) {
  const i = ws.findIndex((w) => !CONTROLE.has(w));
  return i < 0 ? [] : ws.slice(i);
}

/**
 * Texto do comando escrito dentro de outro, quando é o caso: `bash -lc "git push"`, `eval "cd /x && git push"`,
 * `flock -c "git push"`. Devolve null quando o programa é comum (`echo "git push"` só cita o texto).
 */
function comandoInterno(ws) {
  const [base, flag] = ws;
  if (['bash', 'sh', 'zsh'].includes(base) && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(flag)) return ws.slice(2).join(' ');
  if (base === 'eval') return ws.slice(1).join(' ');
  if (ws.length === 1 && /\s/.test(ws[0])) return ws[0];
  return null;
}

/**
 * Programas de um comando Bash, um por comando simples, já sem o que esconde o programa real: atribuições,
 * prefixos, envoltório de subshell/grupo/controle de fluxo. Shell com `-c` e `eval` são abertos: o comando
 * de dentro vira programa próprio. Única fonte das guardas de PreToolUse: o que uma vê, a outra vê.
 */
export function programas(cmd) {
  const out = [];
  for (const seg of splitCommands(stripHeredocs(cmd ?? ''))) {
    const ws = program(semControle(words(semDelimitadores(seg))));
    if (ws.length === 0) continue;
    const interno = comandoInterno(ws);
    if (interno === null) out.push(ws);
    else out.push(...programas(interno));
  }
  return out;
}

const COST_FLAGS = ['--min-instances', '--max-instances', '--cpu', '--memory', '--concurrency', '--tier', '--schedule', '--timeout'];

function costFlags(ws) {
  return COST_FLAGS.filter((f) => ws.some((w) => w === f || w.startsWith(`${f}=`)));
}

/** Palavras que não são opções, preservando a ordem (para subcomandos do gcloud etc.). */
const positional = (ws) => ws.filter((w) => !w.startsWith('-'));

const GIT_OPTS_WITH_VALUE = ['-C', '-c', '--git-dir', '--work-tree', '--namespace'];

function classifyGit(rest, segment) {
  let i = 0;
  while (i < rest.length && rest[i].startsWith('-')) i += GIT_OPTS_WITH_VALUE.includes(rest[i]) ? 2 : 1;
  const [sub, ...args] = rest.slice(i);
  if (args.includes('--help') || args.includes('-h')) return null;
  if (sub === 'commit') return { type: 'commit', text: segment, costFlags: [] };
  const dryRun = args.includes('--dry-run') || args.includes('-n');
  return sub === 'push' && !dryRun ? { type: 'push', text: segment, costFlags: [] } : null;
}

const GCLOUD_DEPLOYS = [
  [/^run (deploy|services (update|replace|update-traffic)|jobs (deploy|update|create|execute|replace))/, []],
  [/^scheduler jobs (create|update|resume)/, ['scheduler']],
  [/^(builds submit|functions deploy|app deploy)/, []],
  [/^sql instances (patch|create)/, ['cloud-sql']],
];

function classifyGcloud(pos) {
  const p = pos[0] === 'beta' || pos[0] === 'alpha' ? pos.slice(1) : pos;
  const key = p.slice(0, 3).join(' ');
  const hit = GCLOUD_DEPLOYS.find(([re]) => re.test(key));
  return hit ? hit[1] : null;
}

const PKG_OPTS_WITH_VALUE = ['--prefix', '-C', '--dir', '--filter'];

function classifyPackageManager(rest) {
  let i = 0;
  while (i < rest.length && rest[i].startsWith('-')) i += PKG_OPTS_WITH_VALUE.includes(rest[i]) ? 2 : 1;
  const sub = rest[i] === 'run' || rest[i] === 'run-script' ? rest[i + 1] : rest[i];
  return sub && /^deploy(:|$)/.test(sub) ? [] : null;
}

function classifyScript(cmd, base, pos) {
  const script = /\.sh$/.test(base) ? cmd : pos[0];
  return script && /deploy|cutover|release/i.test(script.split('/').pop()) ? [] : null;
}

/** Devolve flags extras de custo se o programa for um deploy, ou null. */
function deployFlags(cmd, base, rest) {
  const pos = positional(rest);
  if (base === 'firebase' || base === 'firebase-tools') return pos[0] === 'deploy' ? [] : null;
  if (base === 'gcloud') return classifyGcloud(pos);
  if (base === 'terraform') return pos.includes('apply') || pos.includes('destroy') ? ['terraform'] : null;
  if (base === 'dotnet') return pos.slice(0, 3).join(' ') === 'ef database update' ? ['migration'] : null;
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(base)) return classifyPackageManager(rest);
  if (['bash', 'sh', 'zsh'].includes(base) || /\.sh$/.test(base)) return classifyScript(cmd, base, pos);
  return null;
}

/** Classifica um comando simples já reduzido a programa + argumentos (`programas`). */
function classifySegment(ws, segment) {
  if (ws.length === 0) return null;
  const [cmd, ...rest] = ws;
  const base = cmd.split('/').pop();
  if (base === 'git') return classifyGit(rest, segment);
  const extra = deployFlags(cmd, base, rest);
  return extra ? { type: 'deploy', text: segment, costFlags: [...costFlags(ws), ...extra] } : null;
}

/** Ações relevantes (commit/push/deploy) de um comando Bash completo, nas formas direta e envolvida. */
export function classifyCommand(cmd) {
  if (!cmd) return [];
  const actions = [];
  for (const ws of programas(cmd)) {
    const a = classifySegment(ws, ws.join(' '));
    if (a) actions.push(a);
  }
  return actions;
}
