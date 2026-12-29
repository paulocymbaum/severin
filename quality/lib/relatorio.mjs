import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, repoRoot } from './util.mjs';
import { matchAny } from './glob.mjs';
import { LAYERS } from './layers.mjs';
import { PROFILE } from './profile.mjs';
import { which } from './tools.mjs';
import { staticMetrics } from './metricas-estaticas.mjs';
import { headSha, isGitRepo } from './git.mjs';
import { result, counts, renderResults } from './report.mjs';
import { t, fmtPercent, fmtNumber } from './messages.mjs';
import { ocrRouterScan } from './tiers.mjs';
import { workerFlags } from './limits.mjs';
import { saude } from './saude.mjs';
import { flutterFronteiras, flutterFeaturesSemTestes } from './runners/flutter.mjs';

function tail(text, n = 15) {
  return text.split('\n').filter((l) => l.trim()).slice(-n).map((l) => `    ${l}`).join('\n');
}

/** Arquivos do projeto: rastreados + novos ainda não commitados (respeitando o .gitignore). */
function projectFiles(root) {
  return run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, timeoutMs: 30_000 }).stdout
    .split('\0').filter((f) => f && !/(^|\/)node_modules(\/|$)/.test(f) && fs.existsSync(path.join(root, f)));
}

/** Nomes dos testes que falharam num TAP (até max) — o tail sozinho pode esconder o "not ok" no meio da saída longa (custou um diagnóstico errado na revisão do repo). */
export function resumirFalhasTAP(text, max = 5) {
  return text.split('\n')
    .filter((l) => l.startsWith('not ok'))
    .slice(0, max)
    .map((l) => l.replace(/^not ok \d+ - /, '').trim())
    .join(' · ');
}

/** Primeira camada que reclama o arquivo (mesma regra de layerOf) — ou null. Sem optional chaining (funde funções no lizard). */
function donaDoArquivo(f, layers) {
  return layers.find((x) => matchAny(f, x.globs)) || null;
}

function exec(out, name, cmd, args, { cwd, timeoutMs = 900_000 } = {}) {
  const r = run(cmd, args, { cwd, timeoutMs });
  if (r.missing) { out.push(result('ferramentas', 'warn', 'tool.missing', { tool: cmd, impact: `${name} não medido.` })); return null; }
  if (r.timedOut) { out.push(result('ferramentas', 'warn', 'tool.timeout', { step: name, seconds: Math.round(timeoutMs / 1000) })); return null; }
  return r;
}

// ------------------------------------------------------------------ execução por camada
function lcovTotal(file) {
  let found = 0;
  let hit = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('LF:')) found += Number(line.slice(3));
    else if (line.startsWith('LH:')) hit += Number(line.slice(3));
  }
  return found ? hit / found : null;
}

function runFlutter(root, out, m) {
  if (!which('flutter')) { out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'flutter', impact: 'Análise e testes do Flutter não executados.' })); return; }
  const a = exec(out, 'flutter analyze', 'flutter', ['analyze', '--no-pub', '--no-fatal-infos', '--no-fatal-warnings'], { cwd: root, timeoutMs: 600_000 });
  if (a) {
    const text = a.stdout + a.stderr;
    const errors = (text.match(/^\s*error •/gm) || []).length;
    const warnings = (text.match(/^\s*warning •/gm) || []).length;
    const infos = (text.match(/^\s*info •/gm) || []).length;
    m.lintIssues = errors + warnings;
    out.push(result('lint', errors ? 'fail' : warnings ? 'warn' : 'pass', 'report.lint', { tool: 'flutter analyze', errors, warnings, infos, scope: 'Flutter (lib/ e test/)' }));
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qrep-'));
  try {
    const lcov = path.join(tmp, 'lcov.info');
    const r = exec(out, 'flutter test --coverage', 'flutter', ['test', '--no-pub', '--coverage', `--coverage-path=${lcov}`], { cwd: root, timeoutMs: 1_800_000 });
    if (!r) return;
    const casou = /([+]\d+(?: ~\d+)?(?: -\d+)?): (All tests passed!|Some tests failed\.)/.exec(r.stdout);
    const summary = casou ? casou[0] : 'flutter test';
    m.testsPass = r.code === 0;
    out.push(r.code === 0
      ? result('testes', 'pass', 'tests.pass', { scope: 'Flutter (suíte completa)', detail: summary })
      : result('testes', 'fail', 'tests.fail', { scope: 'Flutter (suíte completa)', detail: summary, tail: tail(r.stdout + r.stderr) }));
    if (fs.existsSync(lcov)) coverageResult(out, m, 'Flutter', lcovTotal(lcov), 60);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function coverageResult(out, m, scope, ratio, target) {
  if (ratio == null) return;
  m.coverage = ratio;
  m.coverageTarget = target / 100;
  out.push(result('cobertura', ratio * 100 >= target ? 'pass' : 'fail', 'report.coverage', { scope, value: fmtPercent(ratio), limit: `${target} %` }));
}

/** 1º grupo de captura da regex no texto, ou undefined — forma explícita do encadeamento opcional. */
const grupoDe = (re, texto) => {
  const m = re.exec(texto);
  return m ? m[1] : undefined;
};

/** tsc da camada functions (tipos): resultado no relatório; null quando não compilou. */
function tiposDeFunctions(fnDir, tmp, out, m) {
  const b = exec(out, 'tsc (functions)', path.join(fnDir, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json', '--outDir', path.join(tmp, 'lib'), '--pretty', 'false'], { cwd: fnDir, timeoutMs: 300_000 });
  if (!b) return null;
  const errs = ((b.stdout + b.stderr).match(/error TS\d+/g) || []).length;
  m.lintIssues = errs;
  out.push(errs
    ? result('tipos', 'fail', 'types.legacy', { tool: 'tsc', value: errs, scope: 'functions' })
    : result('tipos', 'pass', 'types.pass', { tool: 'tsc', scope: 'functions' }));
  return b.code === 0 ? b : null;
}

/** Sandbox dos testes: cópia de test/ + package.json, node_modules por symlink; lista dos *.test.js (regra emulada fica fora). */
function montarSandbox(fnDir, tmp) {
  fs.cpSync(path.join(fnDir, 'test'), path.join(tmp, 'test'), { recursive: true });
  fs.copyFileSync(path.join(fnDir, 'package.json'), path.join(tmp, 'package.json'));
  fs.symlinkSync(path.join(fnDir, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  return fs.readdirSync(path.join(tmp, 'test'), { recursive: true }).map(String)
    .filter((f) => f.endsWith('.test.js') && !f.endsWith('.rules.test.js')).map((f) => path.join(tmp, 'test', f));
}

/** Suíte unitária compilada + cobertura do relatório do node:test. */
function testesDeFunctions(tmp, files, out, m) {
  const r = exec(out, 'node --test (functions)', process.execPath, ['--test', '--experimental-test-coverage', '--test-reporter=spec', ...files], { cwd: tmp, timeoutMs: 900_000 });
  if (!r) return;
  const text = r.stdout.replace(/\x1b\[[0-9;]*m/g, '');
  const pass = grupoDe(/ℹ pass (\d+)/, text);
  const fail = grupoDe(/ℹ fail (\d+)/, text);
  m.testsPass = r.code === 0;
  const detail = `${pass ?? '?'} aprovado(s), ${fail ?? '?'} reprovado(s)`;
  out.push(r.code === 0
    ? result('testes', 'pass', 'tests.pass', { scope: 'functions (suíte unitária)', detail })
    : result('testes', 'fail', 'tests.fail', { scope: 'functions (suíte unitária)', detail, tail: tail(text) }));
  const cov = grupoDe(/all files\s*\|\s*([\d.]+)/i, text);
  if (cov) coverageResult(out, m, 'functions (JS compilado)', Number(cov) / 100, 70);
}

/** Camada functions: tsc → sandbox → node --test com cobertura. Testes de regras ficam para o CI do host (emulador). */
function runFunctions(root, out, m) {
  const fnDir = path.join(root, 'functions');
  if (!fs.existsSync(path.join(fnDir, 'node_modules/.bin/tsc'))) {
    out.push(result('ferramentas', 'warn', 'tool.depsMissing', { scope: 'functions', hint: 'npm --prefix functions install', what: 'tipos e testes' }));
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qrepfn-'));
  try {
    if (!tiposDeFunctions(fnDir, tmp, out, m)) return;
    testesDeFunctions(tmp, montarSandbox(fnDir, tmp), out, m);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  out.push(result('ferramentas', 'warn', 'tool.delegated', { what: 'Testes de regras no emulador', reason: which('firebase') ? 'exigem JDK e emulador' : 'firebase CLI ausente', workflow: 'presence-integrity.yml' }));
}

function runOcr(root, out, m) {
  const dir = path.join(root, 'OCR_webscraper_crawler');
  if (!which('pnpm')) { out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'pnpm', impact: 'Build e testes do OCR não executados.' })); return; }
  if (!fs.existsSync(path.join(dir, 'packages/shared/node_modules'))) { out.push(result('ferramentas', 'warn', 'tool.depsMissing', { scope: 'OCR', hint: 'pnpm ocr:install', what: 'build e testes' })); return; }
  const b = exec(out, 'pnpm build (OCR)', 'pnpm', ['-r', '--filter', './packages/*', 'build'], { cwd: dir, timeoutMs: 600_000 });
  const tc = b && exec(out, 'pnpm typecheck (OCR)', 'pnpm', ['-r', 'typecheck'], { cwd: dir, timeoutMs: 600_000 });
  if (tc) {
    const errs = ((tc.stdout + tc.stderr).match(/error TS\d+/g) || []).length;
    m.lintIssues = errs;
    out.push(tc.code === 0 ? result('tipos', 'pass', 'types.pass', { tool: 'tsc', scope: 'OCR (todos os pacotes)' })
      : result('tipos', 'fail', 'build.fail', { tool: 'pnpm typecheck', scope: 'OCR', tail: tail(tc.stdout + tc.stderr) }));
  }
  const r = exec(out, 'pnpm test (OCR)', 'pnpm', ['-r', 'test'], { cwd: dir, timeoutMs: 900_000 });
  if (r) {
    const clean = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
    const passed = [...clean.matchAll(/Tests\s+(\d+) passed/g)].reduce((a, x) => a + Number(x[1]), 0);
    m.testsPass = r.code === 0;
    out.push(r.code === 0
      ? result('testes', 'pass', 'tests.pass', { scope: 'OCR (Vitest, todos os pacotes)', detail: `${fmtNumber(passed)} teste(s)` })
      : result('testes', 'fail', 'tests.fail', { scope: 'OCR (Vitest)', detail: 'pnpm -r test', tail: tail(clean) }));
  }
  out.push(result('ferramentas', 'warn', 'tool.missing', { tool: '@vitest/coverage-v8 (OCR)', impact: 'Cobertura do OCR não medida (QUALITY.md §5.4).' }));
  if (which('uv')) {
    const p = exec(out, 'pytest (menu-schema)', 'uv', ['run', '--directory', 'OCR_webscraper_crawler/python', 'pytest', '-q'], { cwd: root, timeoutMs: 300_000 });
    if (p) out.push(p.code === 0
      ? result('testes', 'pass', 'tests.pass', { scope: 'OCR python (menu-schema)', detail: tail(p.stdout, 1).trim() })
      : result('testes', 'fail', 'tests.fail', { scope: 'OCR python', detail: 'pytest', tail: tail(p.stdout + p.stderr) }));
  }
  const before = out.length;
  ocrRouterScan(out);
  m.boundaries = out.slice(before).filter((x) => x.status === 'fail').length;
}

function runWeb(app, root, out, m) {
  const bin = path.join(root, app, 'node_modules/.bin');
  if (!fs.existsSync(bin)) { out.push(result('ferramentas', 'warn', 'tool.depsMissing', { scope: app, hint: `npm --prefix ${app} install`, what: 'lint, tipos e testes' })); return; }
  const l = exec(out, `eslint ${app}`, path.join(bin, 'eslint'), ['.'], { cwd: path.join(root, app), timeoutMs: 300_000 });
  if (l) out.push(l.code === 0 ? result('lint', 'pass', 'lint.pass', { tool: 'eslint', scope: app }) : result('lint', 'fail', 'build.fail', { tool: 'eslint', scope: app, tail: tail(l.stdout + l.stderr) }));
  const v = exec(out, `vitest ${app}`, path.join(bin, 'vitest'), ['run', '--passWithNoTests'], { cwd: path.join(root, app), timeoutMs: 600_000 });
  if (v) { m.testsPass = v.code === 0; out.push(v.code === 0 ? result('testes', 'pass', 'tests.pass', { scope: app, detail: 'vitest run' }) : result('testes', 'fail', 'tests.fail', { scope: app, detail: 'vitest run', tail: tail(v.stdout + v.stderr) })); }
}

function runBackend(root, out, m) {
  const DN = PROFILE.runnerDotnet || {};
  if (!DN.solution) return; // projeto sem solution .NET no perfil: nada a rodar
  if (!which('dotnet')) { out.push(result('ferramentas', 'warn', 'tool.delegated', { what: 'Build, testes e cobertura do backend .NET', reason: 'dotnet SDK ausente', workflow: DN.workflow || 'CI do projeto' })); return; }
  const b = exec(out, 'dotnet build', 'dotnet', ['build', DN.solution, '-c', 'Release', '-warnaserror', '-nologo'], { cwd: root, timeoutMs: 600_000 });
  if (!b) return;
  if (b.code !== 0) { out.push(result('tipos', 'fail', 'build.fail', { tool: 'dotnet build', scope: 'backend', tail: tail(b.stdout + b.stderr) })); return; }
  out.push(result('tipos', 'pass', 'build.pass', { tool: 'dotnet build -warnaserror', scope: 'backend' }));
  const r = exec(out, 'dotnet test', 'dotnet', ['test', DN.solution, '-c', 'Release', '--no-build', ...(DN.testFilter ? ['--filter', DN.testFilter] : []), '-nologo'], { cwd: root, timeoutMs: 900_000 });
  if (r) { m.testsPass = r.code === 0; out.push(r.code === 0 ? result('testes', 'pass', 'tests.pass', { scope: 'backend', detail: 'dotnet test' }) : result('testes', 'fail', 'tests.fail', { scope: 'backend', detail: 'dotnet test', tail: tail(r.stdout + r.stderr) })); }
}

function runRules(files, root, out, m) {
  const rulesTests = files.filter((f) => /\.rules\.test\.js$/.test(f)).map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  for (const rulesFile of ['firestore.rules', 'storage.rules']) {
    if (!fs.existsSync(path.join(root, rulesFile))) continue;
    const text = fs.readFileSync(path.join(root, rulesFile), 'utf8');
    const collections = [...new Set([...text.matchAll(/match\s+\/([A-Za-z_][\w-]*)\//g)].map((x) => x[1]))].filter((c) => c !== 'databases' && c !== 'b');
    const untested = collections.filter((c) => !new RegExp(`['"\`/]${c}['"\`/]`).test(rulesTests));
    m.rulesTotal = (m.rulesTotal ?? 0) + collections.length;
    m.rulesUntested = (m.rulesUntested ?? 0) + untested.length;
    m.coverage = 1 - m.rulesUntested / m.rulesTotal;
    m.coverageTarget = 1;
    out.push(untested.length
      ? result('regras', 'fail', 'report.rulesUntested', { file: rulesFile, value: untested.length, total: collections.length, list: untested.slice(0, 12).join(', ') + (untested.length > 12 ? ` +${untested.length - 12}` : '') })
      : result('regras', 'pass', 'report.rulesTested', { file: rulesFile, total: collections.length }));
  }
  out.push(result('ferramentas', 'warn', 'tool.delegated', { what: 'Execução dos testes de regras no emulador', reason: which('firebase') ? 'exigem JDK e emulador' : 'firebase CLI ausente', workflow: 'presence-integrity.yml' }));
}

function pinnedCount(files, root) {
  let n = 0;
  for (const f of files.filter((x) => /^\.github\/workflows\/.*\.ya?ml$/.test(x))) {
    n += [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/uses:\s*([^\s#]+)/g)].filter((mm) => /@[0-9a-f]{40}$/.test(mm[1])).length;
  }
  return n;
}

function runInfra(files, root, out, m) {
  let unpinned = 0;
  const offenders = [];
  for (const f of files.filter((x) => /^\.github\/workflows\/.*\.ya?ml$/.test(x))) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    for (const mm of text.matchAll(/uses:\s*([^\s#]+)/g)) {
      const ref = mm[1];
      if (ref.startsWith('./') || ref.startsWith('docker://')) continue;
      if (!/@[0-9a-f]{40}$/.test(ref)) { unpinned++; if (!offenders.includes(f)) offenders.push(f); }
    }
  }
  const total = unpinned + pinnedCount(files, root);
  if (total) { m.coverage = 1 - unpinned / total; m.coverageTarget = 1; }
  out.push(unpinned
    ? result('cadeia-suprimentos', 'fail', 'report.unpinned', { value: unpinned, list: offenders.join(', ') })
    : result('cadeia-suprimentos', 'pass', 'report.pinned', {}));
  if (!which('terraform')) out.push(result('ferramentas', 'warn', 'tool.missing', { tool: 'terraform', impact: 'terraform fmt/validate não executados.' }));
  else {
    const r = exec(out, 'terraform fmt', 'terraform', ['-chdir=infra/gcp/terraform', 'fmt', '-check', '-recursive'], { cwd: root, timeoutMs: 120_000 });
    if (r) out.push(r.code === 0
      ? result('formato', 'pass', 'formato.toolPass', { tool: 'terraform fmt', scope: 'infra/gcp/terraform' })
      : result('formato', 'fail', 'formato.toolFail', { tool: 'terraform fmt', scope: 'infra/gcp/terraform', tail: tail(r.stdout) }));
  }
}

/** O arquivo de teste relativo a quality/test/ (as pontas de suíte chegam com caminho absoluto). */
const relativoDe = (arquivo) => arquivo.replace(/^.*quality[\\/]test[\\/]/, 'quality/test/');

/**
 * Testes do núcleo pela SAÚDE (saude.mjs): chunks por diretório em sequência; o que reprova re-roda
 * em isolamento para separar falha real (reprova sozinho — gate reprova) de instabilidade de carga
 * (passa sozinho — ALERTA; a suíte paralela disputa CPU/lock e perde, comLock é fail-open por desenho).
 * `rodar` injetado é o exec com orçamento; o re-run de isolamento roda fora do orçamento (só em falha).
 */
function runQuality(root, out, m) {
  const s = saude({
    dir: path.join(root, 'quality', 'test'),
    cwd: root,
    rodar: (arquivos) => exec(out, 'node --test (gates de qualidade)', process.execPath, ['--test', ...workerFlags().nodeTest, ...arquivos], { cwd: root, timeoutMs: 600_000 }),
  });
  if (!s) return;
  m.testsPass = s.saude !== 'doente';
  const base = `${s.pass} aprovado(s), ${s.fail} reprovado(s), ${s.skipped} ignorado(s) em ${s.total} arquivo(s)`;
  const nomes = resumirFalhasTAP(s.saida);
  const falhas = nomes ? ` — falhas: ${nomes}` : '';
  const instaveis = s.instaveis.length ? ` — instável(is) sob carga (passa(m) em isolamento): ${s.instaveis.map(relativoDe).join(', ')}` : '';
  out.push(
    s.saude === 'ok'
      ? result('testes', 'pass', 'tests.pass', { scope: 'gates de qualidade', detail: base })
      : s.saude === 'degradado'
        ? result('testes', 'warn', 'tests.warn', { scope: 'gates de qualidade', detail: `${base}${instaveis}`, tail: tail(s.saida) })
        : result('testes', 'fail', 'tests.fail', { scope: 'gates de qualidade', detail: `${base}${instaveis}${falhas}`, tail: tail(s.saida) }),
  );
}

// ------------------------------------------------------------------ score (QUALITY.md §6.1, só componentes medidos)
function layerScore(m) {
  const parts = [];
  if (m.coverage != null) parts.push([25, Math.min(1, m.coverage / m.coverageTarget)]);
  if (m.ccMeasured && m.fns) parts.push([20, 1 - m.ccTarget / m.fns]);
  if (m.nloc) parts.push([15, 1 - m.bigNloc / m.nloc]);
  if (m.lintIssues != null) parts.push([10, 1 - Math.min(1, m.lintIssues / Math.max(1, (m.nloc / 1000) * 5))]);
  if (m.boundaries != null) parts.push([10, 1 - Math.min(1, m.boundaries / 10)]);
  if (m.testsPass != null) parts.push([20, m.testsPass ? 1 : 0]);
  const w = parts.reduce((a, [wt]) => a + wt, 0);
  if (!w) return null;
  return Math.round((parts.reduce((a, [wt, v]) => a + wt * Math.max(0, v), 0) / w) * 100);
}

// ------------------------------------------------------------------ orquestração
// Fallback de camada única: perfil sem camadas (ou nenhuma que case na árvore) produzia relatório
// VAZIO (0 seções, score —). A árvore inteira vira UMA camada e o relatório segue útil em qualquer
// hospedeiro. --camadas explícito nunca cai no fallback: o operador pediu exatamente aquilo, então
// seções vazias honestas.
const CAMADA_UNICA = { id: 'repo', nome: 'Repositório (camada única)', stack: 'árvore inteira (nenhuma camada do perfil aplicada)', globs: ['**'] };

/** Camadas avaliadas pelo relatório: docs fora; sem nenhuma com arquivo na árvore → camada única. */
export function selecionarCamadas(all, layers, camadasPedidas) {
  const selected = layers.filter((l) => l.id !== 'docs' && (!camadasPedidas || camadasPedidas.includes(l.id)));
  if (camadasPedidas && camadasPedidas.length) return selected;
  const casa = (l) => all.some((f) => matchAny(f, l.globs) && donaDoArquivo(f, layers) === l);
  return selected.some(casa) ? selected : [CAMADA_UNICA];
}

// Runner por camada; 'repo' (fallback de camada única) roda a suíte do harness quando existir.
const RUNNERS_CAMADA = {
  flutter: (ctx) => { flutterFronteiras(ctx.files, ctx.root, ctx.out, ctx.m); flutterFeaturesSemTestes(ctx.files, ctx.root, ctx.out, ctx.m); runFlutter(ctx.root, ctx.out, ctx.m); },
  functions: (ctx) => runFunctions(ctx.root, ctx.out, ctx.m),
  ocr: (ctx) => runOcr(ctx.root, ctx.out, ctx.m),
  'admin-web': (ctx) => runWeb('admin-web', ctx.root, ctx.out, ctx.m),
  site: (ctx) => runWeb('site-do-projeto', ctx.root, ctx.out, ctx.m),
  backend: (ctx) => runBackend(ctx.root, ctx.out, ctx.m),
  rules: (ctx) => runRules(ctx.all, ctx.root, ctx.out, ctx.m),
  infra: (ctx) => runInfra(ctx.files, ctx.root, ctx.out, ctx.m),
  quality: (ctx) => runQuality(ctx.root, ctx.out, ctx.m),
  repo: (ctx) => runQuality(ctx.root, ctx.out, ctx.m),
};

/** Runner da camada; camada sem runner (ex.: docs) leva só as métricas estáticas. */
function rodarCamada(ctx) {
  const runner = RUNNERS_CAMADA[ctx.layer.id];
  if (runner) runner(ctx);
}

export function runRelatorio({ camadas } = {}) {
  const root = repoRoot();
  if (!isGitRepo(root)) throw new Error(t('error.notGit'));
  const all = projectFiles(root);
  const selected = selecionarCamadas(all, LAYERS, camadas);
  const sections = [];
  for (const layer of selected) {
    // Primeira camada que casa vence (mesma regra de layerOf); sem dona, o arquivo é da própria camada (fallback 'repo').
    const files = all.filter((f) => matchAny(f, layer.globs) && (donaDoArquivo(f, LAYERS) || layer).id === layer.id);
    const out = [];
    const m = staticMetrics(layer, files, root, out);
    rodarCamada({ layer, files, all, root, out, m });
    sections.push({ layer, m, results: out, score: layerScore(m) });
  }
  return { root, sha: headSha(root), dirty: run('git', ['status', '--porcelain'], { cwd: root }).stdout.trim() !== '', sections };
}

export function renderRelatorio(rep) {
  const lines = [`# ${t('report.title')}`, '', t('report.generated', { date: new Date().toISOString().slice(0, 10), sha: (rep.sha ?? '—').slice(0, 8), dirty: rep.dirty ? t('report.dirty') : '' }), ''];
  const all = [];
  const scores = [];
  lines.push('| Camada | Stack | Score | Reprovados | Alertas | Aprovados |', '|---|---|---|---|---|---|');
  for (const s of rep.sections) {
    const c = counts(s.results);
    lines.push(`| ${s.layer.nome} | ${s.layer.stack} | ${s.score ?? '—'} | ${c.fail} | ${c.warn} | ${c.pass} |`);
  }
  lines.push('');
  for (const s of rep.sections) {
    all.push(...s.results);
    if (s.score != null) scores.push(s.score);
    lines.push(`## ${t('report.layer', { nome: s.layer.nome })}`, '');
    lines.push(`- ${t('report.stack', { stack: s.layer.stack })}`);
    if (s.layer.doc) lines.push(`- Documentação: \`${s.layer.doc}\``);
    lines.push(`- ${t('report.files', { files: s.m.src, nloc: s.m.nloc, tests: s.m.tests })}`);
    lines.push(`- ${s.score == null ? 'Score da camada: não calculado (nada medido).' : t('report.score', { score: s.score })}`, '');
    lines.push('```text', ...renderResults(s.results, { aggregateAbove: 1000 }), '```', '');
  }
  const c = counts(all);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : '—';
  lines.push('## Resultado geral', '', t('report.overall', { failed: c.fail, warned: c.warn, passed: c.pass, layers: rep.sections.length, score: avg }), '');
  lines.push('> Score (0–100) por camada, QUALITY.md §6.1, ponderado só pelos componentes medidos: cobertura 25, testes aprovados 20, complexidade (funções ≤ 10) 20, tamanho (linhas fora de arquivos > 400) 15, lint/tipos 10, fronteiras 10.');
  return lines.join('\n');
}
