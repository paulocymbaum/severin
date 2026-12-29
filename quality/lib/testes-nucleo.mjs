// Testes do núcleo (quality/test/**), agrupados por diretório. Quem executa (relatório, CI) roda TODOS
// os arquivos — o topo e cada subpasta —, um chunk por diretório: uma invocação do `node --test` por
// chunk, paralelo por dentro e em sequência entre chunks (os testes pesados de uma pasta não disputam
// CPU com os outros). Antes o relatório lia só o topo de quality/test/ e pulava delivery/.
import fs from 'node:fs';
import path from 'node:path';

/** [{ pasta, arquivos }] — `pasta` relativa a `dir` ('.' para o topo) — em ordem alfabética, topo primeiro. */
export function chunksDeTeste(dir) {
  if (!fs.existsSync(dir)) return [];
  const chunks = [];
  const visitar = (pasta) => {
    const entradas = fs.readdirSync(pasta, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const arquivos = entradas.filter((e) => e.isFile() && e.name.endsWith('.test.mjs')).map((e) => path.join(pasta, e.name));
    if (arquivos.length) chunks.push({ pasta: path.relative(dir, pasta).split(path.sep).join('/') || '.', arquivos });
    for (const e of entradas) {
      if (e.isDirectory() && e.name !== 'node_modules') visitar(path.join(pasta, e.name));
    }
  };
  visitar(dir);
  return chunks;
}
