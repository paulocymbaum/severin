#!/usr/bin/env node
// Material do repo que o pacote npm NEGA em `files` — os BASE_EXCLUDES do harness-init: self-tests
// e assets que instalações LEGADAS (seed ≤ v1.1.1) carregam e o núcleo novo não semeia mais. A
// lista publicada em quality/config/material-legado.json é a FONTE da limpeza quando o init roda
// do PACOTE (npx/install.sh): o repo-fonte não está lá e statSync nesses caminhos é ENOENT — crash
// real do init em hosts pré-v1.1.2 (JARBAS, 2026-12-21), com o semeadura.json nunca gravado.
// Rodando do repo, o init compara com a árvore VIVA e nem lê este arquivo; o manifesto só precisa
// estar EM DIA no pacote. Sem flags regenera; `--check` apenas compara (CI/desenvolvedor).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listarDaFonte } from '../../quality/lib/material-legado.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALVO = path.join(ROOT, 'quality', 'config', 'material-legado.json');

/** BASE_EXCLUDES lido como TEXTO do harness-init (o script roda ao ser importado): a mesma leitura
 *  do gate do pacote (quality/test/package.test.mjs). Formato da casa: const X = [ 'a', 'b' ]; */
function baseExcludes() {
  const fonte = fs.readFileSync(path.join(ROOT, 'scripts', 'harness-init.mjs'), 'utf8');
  const m = /const BASE_EXCLUDES = \[([\s\S]*?)\];/.exec(fonte);
  if (!m) throw new Error('BASE_EXCLUDES não encontrado em scripts/harness-init.mjs — o formato da lista mudou?');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

/** Arquivos de `rel` na árvore do repo (caminhos relativos à raiz): arquivo vira [ele mesmo];
 *  diretório vira a lista recursiva (mesma caminhada do init, quality/lib/material-legado.mjs);
 *  caminho ausente vira [] (não há material conhecido). */
function arquivosDe(rel) {
  const cheio = path.join(ROOT, rel);
  if (!fs.existsSync(cheio)) return [];
  if (fs.statSync(cheio).isFile()) return [rel];
  return listarDaFonte(cheio).map((r) => `${rel}/${r}`).sort();
}

const caminhos = {};
for (const ex of baseExcludes().sort()) caminhos[ex] = arquivosDe(ex);
const total = Object.values(caminhos).flat().length;
const conteudo = `${JSON.stringify({ geradoPor: 'node scripts/dev/material-legado.mjs', caminhos }, null, 2)}\n`;

if (process.argv.includes('--check')) {
  const atual = fs.existsSync(ALVO) ? fs.readFileSync(ALVO, 'utf8') : null;
  if (atual !== conteudo) {
    console.error('✗ quality/config/material-legado.json fora de sincronia com o repo (BASE_EXCLUDES × árvore) — a limpeza do seed legado via PACOTE ficaria velha; rode: node scripts/dev/material-legado.mjs');
    process.exit(1);
  }
  console.log(`✓ material-legado.json em dia: ${Object.keys(caminhos).length} caminho(s), ${total} arquivo(s)`);
} else {
  fs.writeFileSync(ALVO, conteudo);
  console.log(`✓ quality/config/material-legado.json gerado: ${Object.keys(caminhos).length} caminho(s), ${total} arquivo(s)`);
}
