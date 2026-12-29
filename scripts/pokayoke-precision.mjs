#!/usr/bin/env node
// Medição de precisão dos gates poka-yoke (R6/R7 — docs/pokayoke-gates.md §2) sobre o
// corpus em quality/examples/pokayoke/<gate>/{positivo,negativo}.
// FN = positivo sem hit · FP = negativo com hit. Critério de promoção a BLOCK (R7): FP = 0 no
// corpus E hits reais do baseline revisados (--status).
// Uso: node scripts/pokayoke-precision.mjs <gate> · sem argumento: roda todos.
import fs from 'node:fs';
import path from 'node:path';
import {
  g10SqlConcat, g11CommandExec, g12UnsafeDeserialization, g13DebugSurface, g14TlsBypass,
  g15LogRaw, g16StoragePlain, g17UnsafeRender, g18Antiforgery, g19ManifestMobile, g20WebviewBridge,
} from '../quality/lib/gates/pokayoke/codigo.mjs';
import { repoRoot } from '../quality/lib/util.mjs';
import { PROFILE } from '../quality/lib/profile.mjs';
import {
  g21ComposeHardening, g22FirebaseConfig, g23NginxHardening, g24MigrationGuard, g25CiInput,
} from '../quality/lib/gates/pokayoke/config.mjs';
import { g31AuditProd, g32EnginePin, g33ArtifactClean } from '../quality/lib/gates/pokayoke/deps.mjs';
import { g34AuthzNegative, g35RulesNegative } from '../quality/lib/gates/pokayoke/negativo.mjs';

/** Caminho virtual plausível por gate (o corpus vive fora do código do hospedeiro). */
const CAMINHO_VIRTUAL = {
  'pokayoke-g10': 'lib/db.dart', 'pokayoke-g11': 'src/job.js', 'pokayoke-g12': 'src/x.py',
  'pokayoke-g13': 'docker-compose.yml', 'pokayoke-g14': 'src/agent.js', 'pokayoke-g15': 'src/x.js',
  'pokayoke-g16': 'lib/prefs.dart', 'pokayoke-g17': 'src/view.jsx', 'pokayoke-g18': 'Controllers/Vendas.cs',
  'pokayoke-g19': 'AndroidManifest.xml', 'pokayoke-g20': 'src/w.js', 'pokayoke-g21': 'docker-compose.yml',
  'pokayoke-g22': 'firestore.rules', 'pokayoke-g23': 'nginx/app.conf', 'pokayoke-g24': 'migrations/001.sql',
  'pokayoke-g25': '.github/workflows/ci.yml', 'pokayoke-g32': 'docker-compose.yml',
  'pokayoke-g34': 'routes/orders.ts', 'pokayoke-g35': 'firestore.rules',
};

const CFG_ENGINES = { engines: { postgres: '17.6', mongo: '7.0', redis: '7.0', nginx: '1.25' } };

function entradaVirtual(arquivo, caminhoVirtual) {
  const texto = fs.readFileSync(arquivo, 'utf8');
  const linhas = texto.split('\n');
  return {
    path: caminhoVirtual, status: 'A', oldText: '', newText: texto,
    added: linhas.map((t, i) => ({ line: i + 1, text: t })),
  };
}

function arquivoUnico(gate, pasta, nome) {
  return path.join(process.cwd(), 'quality', 'examples', 'pokayoke', gate.replace('pokayoke-', ''), pasta, nome);
}

/** Pasta do corpus de um gate (quality/examples/pokayoke/<n>/{positivo,negativo}) e seus itens. */
const pastaDe = (gate, pasta) => path.join(process.cwd(), 'quality', 'examples', 'pokayoke', gate.replace('pokayoke-', ''), pasta);
const itensDe = (gate, pasta) => (fs.existsSync(pastaDe(gate, pasta)) ? fs.readdirSync(pastaDe(gate, pasta)).sort() : []);

/** Executa o gate sobre UM item do corpus (`arquivo`); gates com injetáveis (fs/run/exists) têm
 *  ramo próprio com fixture fixa e rodam uma vez por pasta. */
function roda(gate, pasta, arquivo) {
  const entrada = (arq) => entradaVirtual(arq, CAMINHO_VIRTUAL[gate] || path.basename(arq));
  switch (gate) {
    case 'pokayoke-g31': {
      const fixture = arquivoUnico(gate, pasta, 'audit.json');
      const run = () => ({ code: 0, stdout: fs.readFileSync(fixture, 'utf8'), stderr: '', missing: false, timedOut: false });
      return g31AuditProd([entrada('package.json')], { run });
    }
    case 'pokayoke-g32': {
      const arquivo = arquivoUnico(gate, pasta, 'docker-compose.yml');
      return g32EnginePin([entrada(arquivo)], { cfg: CFG_ENGINES });
    }
    case 'pokayoke-g33': {
      const distCorpus = path.join(process.cwd(), 'quality', 'examples', 'pokayoke', 'g33', pasta, 'dist');
      const raizDist = path.join(repoRoot(), 'dist');
      const shim = (p) => (String(p).startsWith(raizDist) ? p.replace(raizDist, distCorpus) : p);
      const fsLike = {
        existsSync: (p) => fs.existsSync(shim(p)),
        readdirSync: (p) => fs.readdirSync(shim(p)),
        statSync: (p) => fs.statSync(shim(p)),
        readFileSync: (p) => fs.readFileSync(shim(p), 'utf8'),
      };
      return g33ArtifactClean([], { cfg: { artifact: { dist: 'dist' } }, fs: fsLike });
    }
    case 'pokayoke-g34': {
      const eVirtual = entradaVirtual(arquivoUnico(gate, pasta, 'orders.ts'), CAMINHO_VIRTUAL[gate]);
      return g34AuthzNegative([eVirtual], {
        cfg: { authz: { handlerGlobs: ['routes/**'] } },
        exists: (p) => pasta === 'negativo' && p.endsWith('orders.negative.test.ts'),
      });
    }
    case 'pokayoke-g35': {
      const eVirtual = entradaVirtual(arquivoUnico(gate, pasta, 'firestore.rules'), CAMINHO_VIRTUAL[gate]);
      return g35RulesNegative([eVirtual], {
        cfg: { rulesTest: 'test/rules.test.js' },
        exists: (p) => pasta === 'negativo' && p.endsWith('rules.test.js'),
      });
    }
    default:
      return funcaoDe(gate)(entrada(arquivo), { skipEscopo: true });
  }
}

const FUNCOES = {
  'pokayoke-g10': g10SqlConcat, 'pokayoke-g11': g11CommandExec, 'pokayoke-g12': g12UnsafeDeserialization,
  'pokayoke-g13': g13DebugSurface, 'pokayoke-g14': g14TlsBypass, 'pokayoke-g15': g15LogRaw,
  'pokayoke-g16': g16StoragePlain, 'pokayoke-g17': g17UnsafeRender, 'pokayoke-g18': g18Antiforgery,
  'pokayoke-g19': g19ManifestMobile, 'pokayoke-g20': g20WebviewBridge, 'pokayoke-g21': g21ComposeHardening,
  'pokayoke-g22': g22FirebaseConfig, 'pokayoke-g23': g23NginxHardening, 'pokayoke-g24': g24MigrationGuard,
  'pokayoke-g25': g25CiInput,
};

function funcaoDe(gate) {
  return FUNCOES[gate] || (() => []);
}

const temHit = (saida) => saida.some((r) => r.status === 'warn' || r.status === 'fail');
const caminhoDo = (gate, pasta, item) => path.relative(process.cwd(), path.join(pastaDe(gate, pasta), item));

/** Cada item do corpus passa pelo gate: FN = positivo sem hit · FP = negativo com hit. Gates com
 *  fixture fixa (g31–g35) rodam 1x por pasta e o resultado vale para todos os itens dela. */
function rodaGate(gate) {
  const positivo = itensDe(gate, 'positivo');
  const negativo = itensDe(gate, 'negativo');
  const fixtureFixa = FUNCOES[gate] === undefined;
  const medir = (pasta, itens) => {
    if (fixtureFixa) return itens.length && temHit(roda(gate, pasta)) ? new Set(itens) : new Set();
    return new Set(itens.filter((item) => temHit(roda(gate, pasta, path.join(pastaDe(gate, pasta), item)))));
  };
  const comHitPositivo = medir('positivo', positivo);
  const comHitNegativo = medir('negativo', negativo);
  const fns = positivo.filter((item) => !comHitPositivo.has(item)).map((item) => caminhoDo(gate, 'positivo', item));
  const fps = negativo.filter((item) => comHitNegativo.has(item)).map((item) => caminhoDo(gate, 'negativo', item));
  return { fns, fps, total: positivo.length + negativo.length, qtdPositivo: positivo.length };
}

const TODOS = Object.keys(FUNCOES).concat(['pokayoke-g31', 'pokayoke-g32', 'pokayoke-g33', 'pokayoke-g34', 'pokayoke-g35']).sort();

/** Baseline gravado de um gate (arquivo ausente = nenhum hit real). */
function baselineDe(arquivo) {
  if (!fs.existsSync(arquivo)) return { total: 0, arquivos: 0, ultimo: '-' };
  const dado = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const ocorrencias = dado.ocorrencias || [];
  const ultima = ocorrencias.length ? ocorrencias[ocorrencias.length - 1].quando.slice(0, 10) : '-';
  return { total: dado.total || 0, arquivos: new Set(ocorrencias.map((o) => o.file)).size, ultimo: ultima };
}

/** Baseline MEDIDA (R9): hits de runs reais em quality/.state/pokayoke/<gate>.json x BLOCK do perfil. */
function statusDoHost() {
  const dir = path.join(repoRoot(), 'quality', '.state', 'pokayoke');
  const block = (PROFILE.pokayoke && PROFILE.pokayoke.block) || [];
  let limpos = 0;
  console.log('gate                 modo    hits(reais)  arquivos  ultimo hit');
  for (const gate of TODOS) {
    const b = baselineDe(path.join(dir, `${gate}.json`));
    const modo = block.includes(gate) ? 'BLOCK' : 'MEDIDA';
    if (modo === 'MEDIDA' && b.total === 0) limpos += 1;
    console.log(`${gate.padEnd(20)} ${modo.padEnd(7)} ${String(b.total).padStart(11)}  ${String(b.arquivos).padStart(8)}  ${b.ultimo}`);
    if (modo === 'BLOCK' && b.total > 0) {
      console.log(`  ⚠️ em BLOCK com baseline de MEDIDA: se o último hit (${b.ultima}) for posterior à promoção, o gate NÃO está lendo o perfil — gate só grava baseline quando não está em block.`);
    }
  }
  console.log(`\nBLOCK no perfil: ${block.length ? block.join(', ') : 'nenhum'}`);
  console.log(`MEDIDA sem hit em run real: ${limpos} gate(s) - elegiveis a BLOCK apos revisar o padrao (R7: FP = 0 no corpus + 0 hits reais).`);
  console.log('MEDIDA com hits: cada ocorrencia e defeito real (corrija o codigo) ou FP (refine o padrao e o corpus) - nada fica invisivel.');
  console.log('\nPara promover, acrescente ao perfil (quality/profile/<nome>.json):');
  console.log('  "pokayoke": { "block": ["pokayoke-g11", "..."] }');
}

const args = process.argv.slice(2);
if (args.includes('--status')) {
  statusDoHost();
  process.exit(0);
}

// Hospedeiro semeado pelo init: o script e a regra vão, o CORPUS (quality/examples/pokayoke) não —
// lá só o `--status` faz sentido; sem corpus o script explica em vez de reprovar 21 gates.
const corpusExiste = fs.existsSync(pastaDe('pokayoke-g10', 'positivo')) || fs.existsSync(pastaDe('pokayoke-g11', 'positivo'));
if (!args.includes('--status') && !corpusExiste) {
  console.error('corpus de precisão ausente neste hospedeiro (quality/examples/pokayoke — só no repositório do harness): use --status para ver baseline × BLOCK do perfil.');
  process.exit(2);
}
const alvo = args[0] && !args[0].startsWith('--') ? args[0] : null;
if (alvo && !TODOS.includes(alvo)) {
  console.error(`uso: node scripts/pokayoke-precision.mjs [${TODOS[0]} … ${TODOS[TODOS.length - 1]}] | --status — "${alvo}" não é um gate com corpus`);
  process.exit(2);
}
const gates = alvo ? [alvo] : TODOS;
let reprovados = 0;
for (const gate of gates) {
  const { fns, fps, total, qtdPositivo } = rodaGate(gate);
  if (!total) { console.log(`gate ${gate}: corpus vazio — REPROVADO (R6: gate sem self-test não sobe de tier)`); reprovados++; continue; }
  const ok = !fns.length && !fps.length;
  if (!ok) reprovados++;
  console.log(`gate ${gate}: corpus ${total} (positivo ${qtdPositivo}, negativo ${total - qtdPositivo})`);
  console.log(`  FN: ${fns.length ? fns.join(', ') : 'nenhuma'} · FP: ${fps.length ? fps.join(', ') : 'nenhum'} · critério BLOCK: FP = 0 (R7)`);
  console.log(`  ${ok ? '✅ APROVADO' : '❌ REPROVADO'}`);
}
process.exit(reprovados ? 1 : 0);
