#!/usr/bin/env node
// Motor único dos gates de qualidade (hooks do Claude Code, skill avaliar-qualidade e CI).
// Uso: node quality/run.mjs --help
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, TIERS, LEVELS } from './lib/util.mjs';
import { isGitRepo, worktreeHash } from './lib/git.mjs';
import { resolveScope } from './lib/scope.mjs';
import { classifyRisk, renderRisk } from './lib/risk.mjs';
import { runTier } from './lib/tiers.mjs';
import { recordEvidence } from './lib/state.mjs';
import { renderReport, counts, result, resultadoRecursosCompartilhados } from './lib/report.mjs';
import { runRelatorio, renderRelatorio } from './lib/relatorio.mjs';
import { applyMigrationOverride, MIGRATION_DEFAULT_REASON } from './lib/migration.mjs';
import { t, levelLabel, tierLabel } from './lib/messages.mjs';
import { enforceLimits } from './lib/limits.mjs';
import { autofixApplies, autofixFile } from './lib/autofix.mjs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, temChave, rodarCli } from './lib/cli.mjs';

const COM_VALOR = ['--tier', '--camadas', '--base', '--files', '--session'];
const SEM_VALOR = ['--risk', '--relatorio', '--fix', '--json', '--pacote'];
const lista = (v) => (v == null ? undefined : v.split(',').map((s) => s.trim()).filter(Boolean));

/** Flags sem valor (→ campo) e com valor (→ campo e conversor). `--migration-override`, de valor opcional, fica à parte. */
const FLAG_BOOL = { '--risk': 'risk', '--relatorio': 'relatorio', '--fix': 'fix', '--pacote': 'pacote', '--json': 'json' };
const FLAG_VALOR = { '--tier': ['tier', String], '--camadas': ['camadas', lista], '--base': ['base', String], '--files': ['files', lista], '--session': ['session', String] };

function parseArgs(argv) {
  const a = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--migration-override') {
      a.migration = true;
      const motivo = argv[i + 1];
      if (motivo && !motivo.startsWith('--')) { a.migrationReason = motivo; i++; }
    } else if (temChave(FLAG_BOOL, k)) a[FLAG_BOOL[k]] = true;
    else if (temChave(FLAG_VALOR, k)) {
      const [campo, converter] = FLAG_VALOR[k];
      a[campo] = converter(argv[++i]);
    }
  }
  return a;
}

/** Motivo do pedido inválido, ou null quando a linha de comando está válida. Primeiro a linha de comando, depois o estado. */
function motivoDeUsoInvalido(argv, args) {
  const semModo = !args.risk && !args.tier && !args.relatorio && !args.fix;
  return primeiroMotivo([
    // `--migration-override [motivo]` tem valor opcional: consome o token seguinte quando ele não é flag.
    ...problemasComuns(argv, { aceitas: [...SEM_VALOR, ...COM_VALOR, '--migration-override'], comValor: COM_VALOR, opcional: ['--migration-override'] }),
    [semModo, 'escolha o que rodar: --risk, --tier <nível>, --relatorio ou --fix'],
    [args.tier && !TIERS.includes(args.tier), `nível inválido: "${args.tier}". Valores: ${TIERS.join(', ')}`],
    [args.migration && !args.tier, '--migration-override só vale junto de --tier <nível>'],
    [args.migration && args.relatorio, '--migration-override não vale para --relatorio (só para --tier)'],
  ]);
}

const AJUDA = textoAjuda({
  programa: 'node quality/run.mjs',
  usos: '[--risk] [--tier rapido|rotina|completo] [--relatorio] [--files a,b] [--base <ref>] [--session <id>] [--pacote] [--fix] [--json]',
  descricao: 'Motor único dos gates de qualidade (hooks do Claude Code, skill avaliar-qualidade e CI): roda o nível pedido\nnos arquivos alterados — ou nos passados em --files/--session — e registra a evidência.',
  opcoes: [
    ['--risk', 'classifica o risco (quebra do backend × escala de custo) e indica o nível exigido'],
    ['--tier <nível>', 'rapido | rotina | completo — roda os gates do nível e registra evidência'],
    ['--relatorio', 'avaliação COMPLETA de todas as camadas (demorada; só quando pedida explicitamente)'],
    ['--camadas a,b', '(com --relatorio) restringe às camadas: flutter,backend,functions,ocr,admin-web,site,rules,infra,quality'],
    ['--base <ref|remote>', 'compara com uma base (ex.: origin/main; "remote" = upstream/origin/main) em vez do HEAD'],
    ['--files a,b', 'restringe a arquivos'],
    ['--session <id>', 'restringe aos arquivos tocados na sessão'],
    ['--pacote', 'restringe a todo arquivo JS que vai no pacote npm (CI: sintaxe e gates rápidos de tudo que é publicado)'],
    ['--fix', 'autocorrige (EOL, newline, dart format, lint seguro) e valida sintaxe/lint dos arquivos de gate e teste alterados'],
    ['--json', 'saída em JSON'],
    ['--migration-override [motivo]', '(só com --tier) modo migração: ignora os gates que dão falso positivo em merge/migração —'],
    ['', 'completos (tamanho/complexidade de "novo", formato, supressões, fronteiras, fallback-api, lint, cobertura do diff).'],
    ['', 'Tipos, testes, exports e ferramentas permanecem ativos. O ratchet global também aceita a flag:'],
    ['', 'node quality/baseline.mjs --check --migration-override'],
  ],
  codigos: [
    ['0', 'gates aprovados (ou --risk / --help)'],
    ['1', 'algum gate reprovou, ou a execução falhou'],
    ['2', 'pedido inválido: flag ou nível desconhecido, flag sem valor, --migration-override fora do --tier, diretório sem git'],
  ],
  exemplos: [
    ['node quality/run.mjs --tier rapido', ''],
    ['node quality/run.mjs --tier rotina --files quality/lib/run.mjs,quality/lib/cli.mjs', ''],
  ],
});

function relatorioCmd(args) {
  const rep = runRelatorio({ camadas: args.camadas });
  const md = renderRelatorio(rep);
  const dir = path.join(repoRoot(), 'quality', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `relatorio-${new Date().toISOString().slice(0, 10)}.md`);
  fs.writeFileSync(file, `${md}\n`);
  if (args.json) console.log(JSON.stringify(rep, null, 2));
  else console.log(`${md}\n\n${t('report.saved', { path: path.relative(repoRoot(), file) })}`);
  return rep.sections.some((s) => s.results.some((r) => r.status === 'fail')) ? 1 : 0;
}

function riskCmd(args, { entries, scope }, risk) {
  if (args.json) console.log(JSON.stringify({ scope, files: entries.map((e) => e.path), risk }, null, 2));
  else console.log(`${renderRisk(risk)}\n  • Arquivos avaliados: ${entries.length} (${risk.layers.join(', ') || '—'})`);
  return 0;
}

async function tierCmd(args, { entries, scope }, risk) {
  const migration = args.migration
    ? { active: true, reason: args.migrationReason || MIGRATION_DEFAULT_REASON }
    : { active: false };
  const hashBefore = worktreeHash();
  const { results, ignoredGates } = applyMigrationOverride(await runTier(args.tier, entries), migration);
  const avisoRecursos = resultadoRecursosCompartilhados();
  if (avisoRecursos) results.push(avisoRecursos);
  // Árvore limpa no rotina/completo: sem arquivos não há medição — ALERTA explícito em vez de aprovação vazia.
  if (!entries.length && args.tier !== 'rapido') results.push(result('escopo', 'warn', 'scope.empty', { scope }));
  const c = counts(results);
  const status = c.fail > 0 ? 'fail' : 'pass';
  const header = headerDoTier(args.tier, risk, migration, ignoredGates);
  const evidenciaLinha = linhaDeEvidencia(args, scope, hashBefore, results, entries);
  if (args.json) {
    console.log(JSON.stringify({ tier: args.tier, scope, risk, status, counts: c, results, migration: migration.active ? { reason: migration.reason, ignoredGates } : undefined }, null, 2));
  } else {
    console.log(renderReport(args.tier, results, header) + (evidenciaLinha ? `\n${evidenciaLinha}` : ''));
  }
  return status === 'fail' ? 1 : 0;
}

function headerDoTier(tier, risk, migration, ignoredGates) {
  const header = [renderRisk(risk), ''];
  if (tier === 'completo' && LEVELS.indexOf(risk.level) < LEVELS.indexOf('alto')) {
    header.push(t('summary.overkill', { level: levelLabel(risk.level), tier: tierLabel(risk.requiredTier) }), '');
  }
  if (migration.active) header.push(t('migration.banner', { reason: migration.reason, gates: ignoredGates.join(', ') }), '');
  return header;
}

/** Evidência por hash quando o worktree não mudou durante a rodada; sujo = tool.dirtied (WARN). */
function linhaDeEvidencia(args, scope, hashBefore, results, entries) {
  const tier = args.tier;
  if (hashBefore !== worktreeHash()) {
    results.push(result('ferramentas', 'warn', 'tool.dirtied', { files: 'git status' }));
    return '';
  }
  if (!entries.length) return '';
  const c = counts(results);
  recordEvidence(hashBefore, { tier, scope, status: c.fail > 0 ? 'fail' : 'pass', counts: c, migration: args.migration ? (args.migrationReason || MIGRATION_DEFAULT_REASON) : undefined });
  return t('evidence.recorded', { tier: tierLabel(tier), scope, hash: hashBefore.slice(0, 12) });
}

function fixCmd(scope) {
  let bad = 0;
  for (const e of scope.entries.filter((x) => x.status !== 'D' && autofixApplies(x.path))) {
    const r = autofixFile(e.path);
    for (const f of r.fixed) console.log(`✔ ${e.path}: ${f}`);
    for (const err of r.errors) { bad++; console.log(`✗ ${e.path}: ${err}`); }
  }
  console.log(bad ? `${bad} arquivo(s) com erro de sintaxe/lint.` : 'Autocorreção: sem pendências.');
  return bad ? 1 : 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const args = parseArgs(argv);
  const motivo = motivoDeUsoInvalido(argv, args);
  if (motivo) return erroDeUso(motivo, AJUDA);
  if (!isGitRepo()) return erroDeUso(t('error.notGit'), AJUDA);
  // Níveis pesados (rotina, completo, relatório) rodam sob teto de memória e CPU: mais lento, mesmos gates.
  const pesado = args.relatorio ? 'relatorio' : args.tier && args.tier !== 'rapido' ? args.tier : null;
  if (pesado) enforceLimits({ vigiar: true, repo: repoRoot(), tier: pesado });
  if (args.relatorio) return relatorioCmd(args);
  const scope = resolveScope(args);
  if (args.fix) return fixCmd(scope);
  const risk = classifyRisk(scope.entries);
  return args.tier ? await tierCmd(args, scope, risk) : riskCmd(args, scope, risk);
}

rodarCli(main);
