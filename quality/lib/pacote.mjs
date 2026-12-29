// O que vai no pacote npm, numa fonte só: a allowlist `files` do package.json. É o escopo do CI
// (`run.mjs --pacote`: todo JS publicado passa pelos gates rápidos) e o critério de bump por caminho
// (`version/publish-level.mjs`): um chore:/docs: em arquivo entregue é mudança publicável.
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, run } from './util.mjs';
import { matchAny } from './glob.mjs';

/** O npm sempre leva estes, mesmo fora da allowlist. */
const SEMPRE_VAO = /^(package(-lock)?\.json|README(\..*)?|LICENSE(\..*)?|CHANGELOG(\..*)?)$/i;

/** Allowlist `files` do package.json da raiz; [] sem package.json. */
export function lerFiles(root = repoRoot()) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).files ?? [];
  } catch {
    return [];
  }
}

/** O arquivo vai no tarball? `dir/` é prefixo, glob casa, o resto é nome exato. */
export function vaiNoPacote(arquivo, files = lerFiles()) {
  if (SEMPRE_VAO.test(arquivo)) return true;
  return files.some((g) => {
    if (g.startsWith('!')) return false;
    if (g.endsWith('/')) return arquivo.startsWith(g);
    return /[*?{]/.test(g) ? matchAny(arquivo, [g]) : arquivo === g;
  });
}

/** Arquivos de código JS rastreados (ou novos ainda não commitados) que vão no pacote, em ordem. */
export function arquivosDeCodigoDoPacote(root = repoRoot()) {
  const files = lerFiles(root);
  const listados = run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, timeoutMs: 30_000 }).stdout
    .split('\0').filter(Boolean);
  return [...new Set(listados)]
    .filter((f) => /\.(mjs|cjs|js)$/.test(f) && !/(^|\/)node_modules(\/|$)/.test(f) && fs.existsSync(path.join(root, f)) && vaiNoPacote(f, files))
    .sort();
}
