// CLI do test-hygiene: help, erro de uso e relatório. A varredura (falsos positivos e dependências) fica em
// test-hygiene.mjs, que está no teto de tamanho do gate; este arquivo só apresenta — recebe as funções de
// varredura por parâmetro, sem import circular. Convenção de saída: docs/harness/15-saidas-de-cli.md.
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, flagsDesconhecidas, primeiroMotivo } from '../lib/cli.mjs';

const AJUDA = textoAjuda({
  programa: 'node quality/delivery/test-hygiene.mjs',
  usos: '[<alvo>...] [--tests-only | --deps-only]',
  descricao: 'Dois diagnósticos complementares ao validate-testes.mjs:\nA) falsos positivos em arquivos de teste (mock sem verificação, catch silenciado, expect(anything, anything), stub não conferido);\nB) erros de dependência por stack (import relativo inexistente, pacote não declarado no manifesto).\nSem alvos, usa os defaultTargets do perfil (ou quality).',
  opcoes: [
    ['--tests-only', 'só o diagnóstico A (falsos positivos de teste)'],
    ['--deps-only', 'só o diagnóstico B (dependências)'],
  ],
  codigos: [
    ['0', 'nenhum problema nos alvos'],
    ['1', 'problema(s) encontrado(s) — listados no stderr'],
    ['2', 'pedido inválido: flag desconhecida, ou --tests-only junto de --deps-only'],
  ],
});

/** Motivo do pedido inválido (flag desconhecida, ou os dois diagnósticos juntos), ou null. */
function motivoDeUso(argv) {
  const [desconhecida] = flagsDesconhecidas(argv, ['--tests-only', '--deps-only']);
  // Juntas, as duas flags não varrem nada e responderiam "nenhum problema": aprovação vazia.
  const ambos = argv.includes('--tests-only') && argv.includes('--deps-only');
  return primeiroMotivo([
    [desconhecida, `flag desconhecida: ${desconhecida}`],
    [ambos, '--tests-only e --deps-only são exclusivos: escolha um dos diagnósticos'],
  ]);
}

/** Imprime o resultado (problemas no stderr) e devolve o código de saída. */
function relatorio(findings, { arquivos, testsOnly, depsOnly }) {
  if (!findings.length) {
    const modo = testsOnly ? 'falsos positivos' : depsOnly ? 'dependências' : 'falsos positivos + dependências';
    console.log(`✓ ${arquivos} arquivo(s) — nenhum problema encontrado (${modo}).`);
    return EXIT.OK;
  }
  console.error(`test-hygiene: ${findings.length} problema(s) em ${arquivos} arquivo(s):\n`);
  for (const f of findings) {
    console.error(`  ${f.file}${f.line ? `:${f.line}` : ''} [${f.id}]`);
    console.error(`    → ${f.msg}`);
  }
  return EXIT.FALHA;
}

/**
 * `main` do CLI; devolve o código de saída.
 * `varredura` = { coletar(alvos), falsosPositivos(arquivo), dependencias(arquivo), alvosPadraes }.
 */
export function mainCli(argv, varredura) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const motivo = motivoDeUso(argv);
  if (motivo) return erroDeUso(motivo, AJUDA);
  const testsOnly = argv.includes('--tests-only');
  const depsOnly = argv.includes('--deps-only');

  const targets = argv.filter((a) => !a.startsWith('--'));
  const files = varredura.coletar(targets.length ? targets : varredura.alvosPadraes());
  if (!files.length) {
    console.log('Nenhum arquivo encontrado.');
    return EXIT.OK;
  }

  const findings = [];
  for (const f of files) {
    if (!depsOnly) findings.push(...varredura.falsosPositivos(f));
    if (!testsOnly) findings.push(...varredura.dependencias(f));
  }

  return relatorio(findings, { arquivos: files.length, testsOnly, depsOnly });
}
