// G9 (sintaxe): `node --check` no arquivo JS alterado. O hook pós-edição chegava a responder APROVADO
// para um .mjs com erro de sintaxe — os gates rápidos só olham texto, e a checagem de sintaxe vivia só
// na autocorreção, restrita aos arquivos de gate e de teste. Erro de sintaxe num script do pacote
// derruba todo `chiros-swe-loop-harness init` no hospedeiro.
// Sem optional chaining neste arquivo.
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, run } from '../util.mjs';
import { result } from '../report.mjs';
import { isGenerated } from '../layers.mjs';

const EH_JS = /\.(mjs|cjs|js)$/;
const TETO_S = 15;

/**
 * Resultado de UM arquivo, ou null quando está ok (ou nem é JS): reprovação com a linha do erro;
 * alerta quando o check não terminou — silêncio nunca quer dizer "não verificado".
 */
export function sintaxeDe(rel, root = repoRoot()) {
  const abs = path.join(root, rel);
  if (!EH_JS.test(rel) || isGenerated(rel) || !fs.existsSync(abs)) return null;
  const r = run(process.execPath, ['--check', abs], { timeoutMs: TETO_S * 1000 });
  if (r.code === 0) return null;
  if (r.timedOut || r.missing) return result('sintaxe', 'warn', 'sintaxe.unmeasured', { file: rel, seconds: TETO_S });
  // O Node abre o stderr com `<arquivo>:<linha>` (ou `file://<arquivo>:<linha>`); a mensagem do erro vem depois.
  const local = /^(?:file:\/\/)?\S+?:(\d+)\s*$/m.exec(r.stderr);
  const linhaDoErro = r.stderr.split('\n').find((l) => /SyntaxError|Error\[/.test(l));
  const erro = linhaDoErro ? linhaDoErro.trim() : r.stderr.trim().split('\n')[0];
  return result('sintaxe', 'fail', 'sintaxe.fail', { file: rel, ...(local ? { line: Number(local[1]) } : {}), erro: erro.slice(0, 160) });
}

/** Gate na forma das demais funções por entrada: só reprovações e alertas saem. */
export function sintaxeGate(e) {
  if (e.status === 'D') return [];
  const r = sintaxeDe(e.path);
  return r ? [r] : [];
}
