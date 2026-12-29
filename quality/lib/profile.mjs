// Perfil do projeto hospedeiro (R1 do harness agnóstico — docs/parking-lot/harness-agnostico.md).
// O núcleo é agnóstico: o que varia por projeto (locale, packs de política, camadas, globs, enums,
// matchers de domínio) vem do perfil em <repo>/quality/profile/<nome>.json; packs de política ficam
// no core (quality/packs/<nome>.json) e são ativados pelo perfil. Modelo de acoplamento decidido em
// R0: híbrido — núcleo vendored sincronizado, perfil vive no projeto (schema v1 validado aqui).
// Descoberta: env HARNESS_PROFILE → único *.json em quality/profile/ →
// defaults genéricos. Erro de schema NUNCA derruba o consumidor: loadProfile devolve defaults +
// erros; quem reprova é o gate (quality/test/profile.test.mjs). Sem dependências; Node 22.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QUALITY_DIR, readJson } from './util.mjs';

export const SCHEMA_VERSION = 1;

const GENERATED_DEFAULTS = [
  '**/*.g.dart', '**/*.freezed.dart', '**/*.mocks.dart', '**/*.gr.dart', '**/Migrations/**',
  '**/node_modules/**', '**/dist/**', '**/build/**', '**/*.lock', '**/package-lock.json',
  '**/pnpm-lock.yaml', '**/pubspec.lock', '**/*.min.js', 'quality/.state/**', 'quality/reports/**',
  // Skills vendidas de terceiros (ex.: emilkowalski/skills, MIT) e scripts delas: código NÃO é do
  // projeto nem do harness — dívida de terceiros não conta no ratchet do dono.
  '**/.cursor/skills/**', '**/.claude/skills/**',
];
const TESTS_DEFAULTS = [
  '**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.{ts,tsx,js,mjs,cjs}', '**/*.spec.{ts,tsx,js}',
  '**/*Tests.cs', '**/test_*.py', '**/*_test.py',
];

export const DEFAULTS = {
  schemaVersion: SCHEMA_VERSION,
  name: 'default',
  locale: 'en',
  packs: [],
  layers: [],
  riskMatrix: null,
  generatedGlobs: GENERATED_DEFAULTS,
  testGlobs: TESTS_DEFAULTS,
  grafia: [], // termos protegidos (≥ 5 letras): typo por distância de edição reprova em linha adicionada; vazio = gate desligado
  featureMatchers: [],
  docsMatchers: [],
  docsGenerated: '',
  l10nPatterns: [],
  testHygiene: {},
  graphify: {},
  homologacao: {},
  autofix: { include: [] },
  enums: {},
  // R1.5 — motor sem path de produto: métricas do ratchet, runner flutter/TS e fronteiras.
  metrics: {},
  flutter: {},
  runnerTs: { workspaces: [] },
  dartPackage: '',
  boundaries: [],
  tracker: { provider: 'none' },
  runnerDotnet: {},
  runnerGo: {},
  runnerRust: {},
  runnerCpp: {},
  runnerJava: {},
  gitflow: null,
  prompt: { overlay: '', domainSkills: [], domainRules: [] },
  pii: { literalPatterns: [], publicLayers: [], rawDocFields: [], blockchainDeps: [] },
  // Poka-yoke (G10–G35 — docs/pokayoke-gates.md): allow/safe/block, smoke, deps, engines.
  pokayoke: {},
};

/** Descobre o arquivo do perfil. Puro; não lê conteúdo. */
function discoverProfile(dir, env) {
  if (!fs.existsSync(dir)) return { file: null, files: [], erro: null };
  const files = fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('schema'))
    .sort();
  const wanted = env.HARNESS_PROFILE || '';
  if (wanted) {
    const arquivo = files.find((f) => f === `${wanted}.json`);
    if (!arquivo) return { file: null, files, erro: `perfil "${wanted}" não existe em ${dir}` };
    return { file: path.join(dir, arquivo), files, erro: null };
  }
  if (files.length > 1) {
    return { file: null, files, erro: `vários perfis em ${dir} (${files.join(', ')}); defina HARNESS_PROFILE` };
  }
  if (files.length === 1) return { file: path.join(dir, files[0]), files, erro: null };
  return { file: null, files, erro: null };
}

/** Campos objeto opcionais do schema v1 — o perfil do hospedeiro pode omitir ou trazer {}. */
const CAMPOS_OBJETO = ['metrics', 'flutter', 'runnerTs', 'tracker', 'gitflow', 'runnerDotnet', 'runnerGo', 'runnerRust', 'runnerCpp', 'runnerJava', 'pokayoke'];

/** Erros base: objeto JSON e schemaVersion — sem eles, nada mais a validar. */
function errosDeBase(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return ['perfil deve ser um objeto JSON'];
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    return [`schemaVersion deve ser ${SCHEMA_VERSION}; recebi ${JSON.stringify(raw.schemaVersion)}`];
  }
  return [];
}

/** Identidade do perfil: name, locale e packs. */
function errosDeIdentidade(raw) {
  const erros = [];
  if (typeof raw.name !== 'string' || !raw.name) erros.push('name deve ser string não vazia');
  if (typeof raw.locale !== 'string' || !raw.locale) erros.push('locale deve ser string não vazia');
  else if (!normalizaLocale(raw.locale)) erros.push(`locale deve ser um dos idiomas do harness (en, pt-BR, es); recebi ${raw.locale}`);
  if (!Array.isArray(raw.packs) || raw.packs.some((p) => typeof p !== 'string')) {
    erros.push('packs deve ser lista de strings');
  }
  return erros;
}

/** layers precisa de { id, globs[] } — ausente é válido (defaults genéricos do perfil). */
function errosDeLayers(raw) {
  if (raw.layers == null) return [];
  const erros = [];
  if (!Array.isArray(raw.layers)) { erros.push('layers deve ser lista'); return erros; }
  for (const l of raw.layers) {
    const ok = l != null && typeof l === 'object' && typeof l.id === 'string' && Array.isArray(l.globs);
    if (!ok) { erros.push('cada layer precisa de { id, globs[] }'); break; }
  }
  return erros;
}

/** riskMatrix e enums são objetos opcionais. */
function errosDeRiskEEnums(raw) {
  const erros = [];
  if (raw.riskMatrix != null && (typeof raw.riskMatrix !== 'object' || Array.isArray(raw.riskMatrix))) {
    erros.push('riskMatrix deve ser objeto');
  }
  if (raw.enums != null && (typeof raw.enums !== 'object' || Array.isArray(raw.enums))) {
    erros.push('enums deve ser objeto { nome: [arquivos] }');
  }
  return erros;
}

/** Campos lista opcionais do schema v1 — o perfil do hospedeiro pode omitir ou trazer []. */
function errosDeListas(raw) {
  const erros = [];
  const listas = [
    ['autofix.include', raw.autofix && raw.autofix.include], ['featureMatchers', raw.featureMatchers],
    ['docsMatchers', raw.docsMatchers], ['l10nPatterns', raw.l10nPatterns],
    ['generatedGlobs', raw.generatedGlobs], ['testGlobs', raw.testGlobs], ['boundaries', raw.boundaries],
    ['grafia', raw.grafia],
  ];
  for (const [nome, v] of listas) {
    if (v != null && !Array.isArray(v)) erros.push(`${nome} deve ser lista`);
  }
  return erros;
}

/** grafia: termos protegidos são palavras de ≥ 5 letras — abaixo disso a vizinhança de edição
 *  (distância ≤ 2) pegaria palavras comuns e o gate viraria falso positivo bloqueante. */
function errosDeGrafia(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista)) return []; // a forma de lista já foi reportada em errosDeListas
  const ruins = lista.filter((t) => typeof t !== 'string' || !/^[A-Za-z]{5,}$/.test(t));
  return ruins.map((t) => `grafia: termo protegido ${JSON.stringify(t)} deve ser palavra de ao menos 5 letras`);
}

/** Cada boundary precisa de { rule, applies, bad[], internalBad[] }. */
function errosDeBoundaries(raw) {
  const erros = [];
  if (raw.boundaries != null) {
    for (const b of raw.boundaries) {
      const ok = b != null && typeof b === 'object' && typeof b.rule === 'string' && typeof b.applies === 'string';
      if (!ok) { erros.push('cada boundary precisa de { rule, applies, bad[], internalBad[] }'); break; }
    }
  }
  return erros;
}

/** Campos objeto opcionais do schema v1. */
function errosDeObjetos(raw) {
  const erros = [];
  for (const nome of CAMPOS_OBJETO) {
    const v = raw[nome];
    if (v != null && (typeof v !== 'object' || Array.isArray(v))) erros.push(`${nome} deve ser objeto`);
  }
  return erros;
}

/** dartPackage é string opcional. */
function errosDeDartPackage(raw) {
  if (raw.dartPackage != null && typeof raw.dartPackage !== 'string') return ['dartPackage deve ser string'];
  return [];
}

/** tracker.provider é string opcional (ex.: jira, none). */
function errosDeTracker(raw) {
  if (raw.tracker != null && typeof raw.tracker === 'object' && raw.tracker.provider != null && typeof raw.tracker.provider !== 'string') {
    return ['tracker.provider deve ser string (ex.: jira, none)'];
  }
  return [];
}

/** gitflow.permanent é lista opcional; gitflow.mergeEmMain e gitflow.pushMain são booleanos opcionais (opt-ins do dono). */
function errosDeGitflow(raw) {
  const g = raw.gitflow;
  if (g != null && typeof g === 'object') {
    if (g.permanent != null && !Array.isArray(g.permanent)) return ['gitflow.permanent deve ser lista de strings'];
    if (g.mergeEmMain != null && typeof g.mergeEmMain !== 'boolean') return ['gitflow.mergeEmMain deve ser booleano (opt-in: main aceita merge do agente)'];
    if (g.pushMain != null && typeof g.pushMain !== 'boolean') return ['gitflow.pushMain deve ser booleano (opt-in: agente pode empurrar main)'];
  }
  return [];
}

/** Idiomas do harness (en default; pt-BR e es) e a normalização de variantes (en-US → en, pt → pt-BR). */
const IDIOMAS = ['en', 'pt-br', 'es'];
function normalizaLocale(locale) {
  const s = String(locale ?? '').trim().toLowerCase();
  if (IDIOMAS.includes(s)) return s === 'pt-br' ? 'pt-BR' : s;
  if (s.startsWith('en')) return 'en';
  if (s.startsWith('pt')) return 'pt-BR';
  if (s.startsWith('es')) return 'es';
  return null;
}

/** prompt é objeto com overlay string e listas de skills/rules. */
function errosDePrompt(raw) {
  if (raw.prompt == null) return [];
  const p = raw.prompt;
  if (typeof p !== 'object' || Array.isArray(p)) return ['prompt deve ser objeto'];
  const erros = [];
  if (p.overlay != null && typeof p.overlay !== 'string') erros.push('prompt.overlay deve ser string (caminho relativo)');
  if (p.domainSkills != null && !Array.isArray(p.domainSkills)) erros.push('prompt.domainSkills deve ser lista');
  if (p.domainRules != null && !Array.isArray(p.domainRules)) erros.push('prompt.domainRules deve ser lista');
  return erros;
}

/** Valida o JSON bruto contra o schema v1. Devolve erros em pt-BR (lista vazia = válido). */
export function validateProfile(raw) {
  const erros = errosDeBase(raw);
  if (erros.length) return erros;
  erros.push(...errosDeIdentidade(raw));
  erros.push(...errosDeLayers(raw));
  erros.push(...errosDeRiskEEnums(raw));
  erros.push(...errosDeListas(raw));
  erros.push(...errosDeGrafia(raw.grafia));
  erros.push(...errosDeBoundaries(raw));
  erros.push(...errosDeObjetos(raw));
  erros.push(...errosDeTracker(raw));
  erros.push(...errosDeGitflow(raw));
  erros.push(...errosDeDartPackage(raw));
  erros.push(...errosDePrompt(raw));
  erros.push(...errosDePokayoke(raw));
  return erros;
}

// Validação do bloco `pokayoke` (block/allow/safe/smoke/deps/engines/artifact/authz/rulesTest)
// vive em ./profile-pokayoke.mjs.
import { errosDePokayoke } from './profile-pokayoke.mjs';

function lerPack(nome, erros) {
  const file = path.join(QUALITY_DIR, 'packs', `${nome}.json`);
  const pack = readJson(file, null);
  if (pack == null) erros.push(`pack "${nome}" não encontrado em ${file}`);
  return pack;
}

/** Funde os packs ativados no perfil (política PII, hoje). */
function aplicarPacks(base, erros) {
  base.pii = { literalPatterns: [], publicLayers: [], rawDocFields: [], blockchainDeps: [], ...base.pii };
  for (const nome of base.packs) {
    const pack = lerPack(nome, erros);
    if (pack == null) continue;
    base.pii.literalPatterns = base.pii.literalPatterns.concat(pack.piiPatterns || []);
    base.pii.publicLayers = base.pii.publicLayers.concat(pack.publicLayers || []);
    base.pii.rawDocFields = base.pii.rawDocFields.concat(pack.rawDocFields || []);
    base.pii.blockchainDeps = base.pii.blockchainDeps.concat(pack.blockchainDeps || []);
  }
  return base;
}

/** Carrega e valida o perfil. Nunca lança: devolve { profile, errors, file }.
 *  dir ausente → perfil da INSTALAÇÃO do harness (QUALITY_DIR/profile): QUALITY_ROOT muda o repo
 *  avaliado, não o perfil — fixtures de teste continuam com o perfil do projeto real. */
/** Diretório do perfil: explícito > root informado > HARNESS_PROFILE_DIR (ex.: quality/examples/exemplo-saas) > instalação. */
function dirDoPerfil(o, env) {
  if (o.dir) return o.dir;
  if (o.root) return path.join(o.root, 'quality', 'profile');
  return env.HARNESS_PROFILE_DIR || path.join(QUALITY_DIR, 'profile');
}

/** Sobrepondo ao perfil-base os campos que o arquivo declara: o schema é do MOTOR, não do arquivo. */
function aplicarArquivo(raw, base) {
  for (const chave of Object.keys(DEFAULTS)) {
    if (chave === 'schemaVersion') continue;
    if (raw[chave] !== undefined) base[chave] = raw[chave];
  }
  base.name = raw.name || base.name;
  base.locale = raw.locale || base.locale;
}

export function loadProfile(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const base = JSON.parse(JSON.stringify(DEFAULTS));
  const errors = [];
  const achado = discoverProfile(dirDoPerfil(o, env), env);
  if (achado.erro) errors.push(achado.erro);
  if (!achado.file) return { profile: aplicarPacks(base, errors), errors, file: achado.file };
  const raw = readJson(achado.file, null);
  if (raw == null) errors.push(`perfil ilegível (JSON inválido): ${achado.file}`);
  else {
    for (const m of validateProfile(raw)) errors.push(`${achado.file}: ${m}`);
    aplicarArquivo(raw, base);
  }
  return { profile: aplicarPacks(base, errors), errors, file: achado.file };
}

/** Expande "~" (dirs de cache de homologação no perfil). */
export function expandHome(p) {
  if (typeof p !== 'string' || !p.startsWith('~')) return p;
  return path.join(os.homedir(), p.slice(1));
}

const carregado = loadProfile({ env: process.env });

/** Perfil ativo do processo (singleton; hooks e gates leem daqui). */
export const PROFILE = carregado.profile;
export const PROFILE_ERRORS = carregado.errors;
export const PROFILE_FILE = carregado.file;
