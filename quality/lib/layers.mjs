import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, repoRoot } from './util.mjs';
import { PROFILE } from './profile.mjs';
import { matchAny } from './glob.mjs';

// Camadas do projeto hospedeiro vêm do perfil (R1). Fallback: config/layers.json de hosts
// ainda não migrados para o perfil (removido na R5).
function layersLegadas() {
  try { return loadConfig('layers').layers || []; } catch { return []; }
}

export const LAYERS = PROFILE.layers.length ? PROFILE.layers : layersLegadas();

export function layerOf(file) {
  return LAYERS.find((l) => matchAny(file, l.globs)) ?? { id: 'outros', nome: 'Outros', stack: '—', globs: [] };
}

const GENERATED = PROFILE.generatedGlobs;

const TESTS = PROFILE.testGlobs;

export function isGenerated(file) {
  return matchAny(file, GENERATED);
}

export function isTest(file) {
  return matchAny(file, TESTS);
}

const LANG_BY_EXT = {
  '.dart': 'dart', '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.jsx': 'javascript', '.cs': 'csharp', '.py': 'python',
  // F2–F5 (runners por stack). `.rs` de fora de propósito: lizard não parseia Rust, e isSource
  // true mentiria nas métricas — fica sem medição (honesto) até o lizard suportar.
  '.go': 'go', '.java': 'java', '.cc': 'cpp', '.cpp': 'cpp', '.cxx': 'cpp', '.c': 'c', '.h': 'cpp', '.hpp': 'cpp',
};

export function languageOf(file) {
  const m = /\.[a-z]+$/i.exec(file);
  return m ? LANG_BY_EXT[m[0].toLowerCase()] ?? null : null;
}

export function isSource(file) {
  return languageOf(file) !== null && !isGenerated(file);
}

/** Feature por matcher do perfil (ex.: flutterFeature, ocrPackage) ou null. */
function matchFeature(id, file) {
  for (const m of PROFILE.featureMatchers) {
    if (m.id !== id) continue;
    if (m.value != null) return m.value;
    const hit = new RegExp(m.re).exec(file);
    if (hit) return hit[m.group || 1] || null;
  }
  return null;
}

/** Feature Flutter (lib/features/<f>/…) ou null — matcher `flutterFeature` do perfil. */
export function flutterFeature(file) {
  return matchFeature('flutterFeature', file);
}

/** Pacote/app do workspace do projeto — matcher `ocrPackage` do perfil. */
export function ocrPackage(file) {
  return matchFeature('ocrPackage', file);
}

// ---------------------------------------------------------------- material do próprio harness
const MANIFESTOS = new Map(); // repoRoot → Set de caminhos (um por processo; QUALITY_ROOT muda a chave)

/** Caminhos que o init gravou NESTE hospedeiro (quality/semeadura.json). Ausente ou ilegível →
 *  conjunto vazio: nada é isentado e tudo é auditado (falha aberta, nunca silêncio). */
function semeadosDo(root) {
  if (!MANIFESTOS.has(root)) {
    const lista = new Set();
    try {
      const arquivo = path.join(root, 'quality', 'semeadura.json');
      if (fs.existsSync(arquivo)) {
        const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
        if (Array.isArray(dados.arquivos)) for (const rel of dados.arquivos) if (typeof rel === 'string') lista.add(rel.split(path.sep).join('/'));
      }
    } catch { /* manifesto ilegível: audita tudo */ }
    MANIFESTOS.set(root, lista);
  }
  return MANIFESTOS.get(root);
}

/** Versão do harness que semeou este hospedeiro (quality/semeadura.json) ou null. */
export function versaoSemeada(root = repoRoot()) {
  try {
    const arquivo = path.join(root, 'quality', 'semeadura.json');
    if (!fs.existsSync(arquivo)) return null;
    const versao = JSON.parse(fs.readFileSync(arquivo, 'utf8')).versao;
    return typeof versao === 'string' ? versao : null;
  } catch {
    return null;
  }
}

/** Arquivo semeado pelo próprio harness neste hospedeiro: o motor não o trata como código do dono
 *  (gates poka-yoke pulam; métricas só reprovam no teto). No repositório do harness não há
 *  manifesto → tudo é auditado (dogfooding). */
export const ehSemeadoPeloHarness = (file) => typeof file === 'string' && semeadosDo(repoRoot()).has(file.split(path.sep).join('/'));
