// Dívida de CONFIGURAÇÃO que o doctor aponta (como já faz com o biome): (1) código com banner
// AUTO-GENERADO fora do generatedGlobs do perfil — o ratchet do dono não pode cobrar dívida que o
// build produz (src/content/*.ts a partir do portfolio.db, 42 arquivos > 400 linhas na sessão do
// dono, 2026-12-21); (2) campos poka-yoke ausentes deixando gates em "ignorado" (smoke, artefato,
// authz) — o doctor aponta o campo exato que liga cada um. Puro e injetável (fs de mentira).
import fs from 'node:fs';
import path from 'node:path';
import { matchAny } from './glob.mjs';
import { listarArquivos } from './util.mjs';

const BANNER = /(auto[_-]?generated|gerado automaticamente|do not edit (?:by hand)?|n[ãa]o edit(?:e|ar)|código gerado|gerado pelo build)/i;
const CODIGO = /\.(mjs|js|cjs|ts|tsx|dart|py|go|rs|cs|java|kt|swift|rb|php|vue|svelte)$/;

/** Arquivos de código com banner de gerado FORA do escopo declarado: [{ arquivo, glob }].
 *  O glob sugerido é o diretório do arquivo + *.<ext> — o dono refina se quiser (máx. 8). */
export function sugestoesDeEscopo(root, perfil, opts) {
  const o = opts || {};
  const fsLike = o.fs || fs;
  const globs = (perfil && perfil.generatedGlobs) || [];
  const out = [];
  const arquivos = listarArquivos(root, { fs: fsLike, pularNomes: /(node_modules|\.git$|\.state$|dist$|build$|\.cursor$)/, teto: o.teto || 3000 });
  for (const rel of arquivos) {
    if (out.length >= 8) break;
    const sugestao = sugestaoDe(path.join(root, rel), rel);
    if (sugestao && !matchAny(rel, globs)) out.push(sugestao);
  }
  return out;
}

/** O arquivo declara ser gerado? Lê o cabeçalho (caminho ABSOLUTO) e devolve { arquivo, glob } ou null. */
function sugestaoDe(cheio, rel) {
  if (!CODIGO.test(rel)) return null;
  let cabeca = '';
  try { cabeca = fs.readFileSync(cheio, 'utf8').slice(0, 500); } catch { return null; }
  if (!BANNER.test(cabeca)) return null;
  const dir = path.posix.dirname(rel);
  const ext = path.posix.extname(rel);
  return { arquivo: rel, glob: `${dir === '.' ? '' : `${dir}/`}*${ext}` };
}

/** Campos poka-yoke ausentes no perfil: [{ campo, gates, acao }] — cada um liga gates hoje ignorados. */
export function sugestoesDePokayoke(perfil) {
  const p = (perfil && perfil.pokayoke) || {};
  const out = [];
  if (!p.smoke || !p.smoke.baseUrl) out.push({ campo: 'pokayoke.smoke.baseUrl', gates: 'G26–G30 (smoke HTTP)', acao: 'aponte o ambiente (ex.: https://hml.exemplo.test)' });
  if (!p.artifact || !p.artifact.dist) out.push({ campo: 'pokayoke.artifact.dist', gates: 'G33 (artefato de build)', acao: 'caminho do build (ex.: dist) — roda no tier completo' });
  if (!p.authz || !Array.isArray(p.authz.handlerGlobs) || !p.authz.handlerGlobs.length) {
    out.push({ campo: 'pokayoke.authz.handlerGlobs', gates: 'G34 (teste negativo de autorização)', acao: 'globs dos handlers (ex.: ["src/**/routes/**"])' });
  }
  return out;
}
