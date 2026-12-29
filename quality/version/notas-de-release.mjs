#!/usr/bin/env node
// Notas de release no GitHub: os commits da leva, agrupados por tipo, com o link do npm e o diff completo.
//   node quality/version/notas-de-release.mjs --versao <0.13.0> [--anterior <v0.12.0>] [--repo <slug>] < commits
// Lê no stdin os commits como `git log --format="%h%x01%B%x1e"` (hash 0x01 assunto 0x1E por registro) e
// imprime o markdown do release. A esteira de publish grava o arquivo e cria o release DEPOIS do pacote
// estar no registry e da tag/commit irem para o main (mesma condição do "Selo do release").
// Agrupamento pelo Conventional Commits (mesma família do publish-level): quebra → "Mudanças que quebram";
// feat → "Novidades"; fix/perf → "Correções"; todo o resto → "Manutenção".
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, problemasComuns, primeiroMotivo } from '../lib/cli.mjs';
import { isMain } from '../lib/is-main.mjs';
import fs from 'node:fs';

const QUEBRA = /^[a-z]+(\([^)]*\))?!: |^BREAKING CHANGE:/i;
const NOVIDADE = /^feat(\(|: )/i;
const CORRECAO = /^(fix|perf)(\(|: )/i;
const BUCKETS = [
  { titulo: 'Mudanças que quebram', casa: (assunto, corpo) => QUEBRA.test(assunto) || /BREAKING CHANGE:/m.test(corpo) },
  { titulo: 'Novidades', casa: (assunto) => NOVIDADE.test(assunto) },
  { titulo: 'Correções', casa: (assunto) => CORRECAO.test(assunto) },
  { titulo: 'Manutenção', casa: () => true },
];

/** Registros do stdin (`git log --format="%h%x01%B%x1e"`): hash 0x01 corpo; assunto = a 1ª linha do corpo. */
function lerRegistros(stdin) {
  return String(stdin ?? '')
    .split('\x1e')
    .map((registro) => registro.replace(/^\n+/, '').trim())
    .filter(Boolean)
    .map((registro) => {
      const [hash, ...resto] = registro.split('\x01');
      const linhas = (resto.join('\x01') || '').split('\n');
      return { hash: (hash || '').trim(), assunto: (linhas[0] || '').trim(), corpo: linhas.slice(1).join('\n') };
    })
    .filter((r) => r.hash && r.assunto);
}

/** Uma linha por commit: assunto inteiro + hash curto (o GitHub liga o SHA curto ao commit na página do release). */
const linhaDeCommit = (repo, { hash, assunto }) => `- ${assunto} (\`${hash}\`${repo ? ` — [commit](https://github.com/${repo}/commit/${hash})` : ''})`;

/**
 * Markdown do release: o pacote no npm, o diff da tag anterior e as alterações agrupadas — só os buckets
 * que têm conteúdo, sempre com a "Manutenção" por último. `anterior` ausente (primeira tag) omite o diff.
 */
export function notasDeRelease({ registros, versao, anterior, repo = '' }) {
  const pacote = `\`chiros-swe-loop-harness@${versao}\` no npm: https://www.npmjs.com/package/chiros-swe-loop-harness/v/${versao}`;
  const secoes = BUCKETS.map((b) => ({ titulo: b.titulo, linhas: [] }));
  // Partição: cada commit vai para o PRIMEIRO bucket que casa (Manutenção é o último e pega o resto).
  for (const registro of registros) {
    const indice = BUCKETS.findIndex((b) => b.casa(registro.assunto, registro.corpo));
    if (indice !== -1) secoes[indice].linhas.push(linhaDeCommit(repo, registro));
  }
  const corpo = secoes.filter((s) => s.linhas.length).map((s) => `### ${s.titulo}\n${s.linhas.join('\n')}`).join('\n\n');
  const alteracoes = registros.length === 0 ? 'Sem commits listados neste intervalo.' : `## Alterações\n\n${corpo}`;
  const diff = anterior ? `\n**Diff completo:** https://github.com/${repo}/compare/${anterior}...v${versao}` : '';
  return `${pacote}${diff}\n\n${alteracoes}\n`;
}

const AJUDA = textoAjuda({
  programa: 'node quality/version/notas-de-release.mjs',
  usos: '--versao <0.13.0> [--anterior <v0.12.0>] [--repo <slug>] < commits',
  descricao: 'Markdown do release no GitHub: os commits da leva (stdin, formato "%h%x01%B%x1e") agrupados por tipo,\no link do npm e o diff da tag anterior. A esteira de publish grava o arquivo e cria o release.',
  opcoes: [
    ['--versao <0.13.0>', 'versão publicada (sem o v) — entra no link do npm'],
    ['--anterior <v0.12.0>', 'tag anterior — entra no link do diff; ausente omite o diff (primeira tag)'],
    ['--repo <slug>', 'dono/repo (ex.: paulocymbaum/chiros-swe-loop-harness) — liga os commits e o diff ao GitHub'],
  ],
  codigos: [
    ['0', 'imprime o markdown do release'],
    ['2', 'pedido inválido: falta --versao, valor ausente ou flag desconhecida'],
  ],
});

const COM_VALOR = ['--versao', '--anterior', '--repo'];

function main(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const motivo = primeiroMotivo(problemasComuns(argv, { aceitas: [], comValor: COM_VALOR }));
  if (motivo) return usoInvalido(motivo, AJUDA);
  const pega = (flag) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined;
  const versao = pega('--versao');
  if (!versao || versao.startsWith('-')) return usoInvalido('falta <versão> em --versao', AJUDA);
  const registros = lerRegistros(fs.readFileSync(0, 'utf8'));
  process.stdout.write(`${notasDeRelease({ registros, versao, anterior: pega('--anterior'), repo: pega('--repo') })}\n`);
  return EXIT.OK;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  try { process.exit(main(argv)); } catch (erro) { process.stderr.write(`notas-de-release: ${erro.stack ?? erro}\n`); process.exit(EXIT.FALHA); }
} else if (pediuAjuda(process.argv.slice(2))) {
  process.stdout.write(AJUDA);
  process.exit(EXIT.OK);
}
