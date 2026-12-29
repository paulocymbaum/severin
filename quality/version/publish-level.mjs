#!/usr/bin/env node
// Nível de bump do pacote npm: os Conventional Commits da leva e os arquivos que ela tocou.
//   node quality/version/publish-level.mjs [--arquivos <lista>] < commits
// Lê no stdin os commits inteiros (`git log --format=%B%x1e`, separados por 0x1E) e, com --arquivos, o
// arquivo com os caminhos alterados (um por linha). Imprime major | minor | patch | nenhuma.
// A esteira de publish usa o resultado no lugar do grep por tipo de commit: só o tipo deixava passar,
// sem bump, todo chore:/docs: que mexesse em arquivo do pacote.
import fs from 'node:fs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, rodarCli } from '../lib/cli.mjs';
import { vaiNoPacote, lerFiles } from '../lib/pacote.mjs';
import { isMain } from '../lib/is-main.mjs';

const QUEBRA = /^[a-z]+(\([^)]*\))?!: |^BREAKING CHANGE:/i;
const MINOR = /^(feat|feature)(\(|: )/i;
const PATCH = /^(fix|perf)(\(|: )/i;

/**
 * Nível de bump de uma leva: quebra → major; feat → minor; fix/perf → patch; sem tipo de commit, patch se
 * a leva toca algum arquivo do pacote (chore:/docs: em arquivo entregue é mudança publicável) e nenhum fora.
 */
export function nivelDePublish({ mensagens, arquivos = [], files = [] }) {
  if (mensagens.some((m) => m.split('\n').some((l) => QUEBRA.test(l)))) return 'major';
  const assuntos = mensagens.map((m) => m.split('\n')[0]);
  if (assuntos.some((l) => MINOR.test(l))) return 'minor';
  if (assuntos.some((l) => PATCH.test(l))) return 'patch';
  return arquivos.some((f) => vaiNoPacote(f, files)) ? 'patch' : 'nenhuma';
}

const AJUDA = textoAjuda({
  programa: 'node quality/version/publish-level.mjs',
  usos: '[--arquivos <lista>] < commits',
  descricao: 'Nível de bump do pacote npm: os Conventional Commits da leva (stdin) e os arquivos que ela tocou (--arquivos).\nQuebra → major; feat → minor; fix/perf → patch; sem tipo de commit, patch quando a leva toca arquivo do pacote.',
  opcoes: [['--arquivos <lista>', 'arquivo com os caminhos alterados, um por linha (ex.: git diff --name-only <última-tag>..HEAD)']],
  codigos: [
    ['0', 'imprime major, minor, patch ou nenhuma'],
    ['1', 'a lista de --arquivos não pôde ser lida'],
    ['2', 'pedido inválido: flag desconhecida ou --arquivos sem valor'],
  ],
});

const COM_VALOR = ['--arquivos'];

const FILES = lerFiles();

function lerLista(caminho) {
  try {
    return fs.readFileSync(caminho, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  } catch (erro) {
    throw new Error(`lista de arquivos ilegível: ${caminho} (${erro.message})`);
  }
}

function main(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const motivo = primeiroMotivo(problemasComuns(argv, { aceitas: [], comValor: COM_VALOR }));
  if (motivo) return erroDeUso(motivo, AJUDA);
  const arquivos = argv.includes('--arquivos') ? lerLista(argv[argv.indexOf('--arquivos') + 1]) : [];
  const mensagens = fs.readFileSync(0, 'utf8').split('\x1e').map((s) => s.trim()).filter(Boolean);
  process.stdout.write(`${nivelDePublish({ mensagens, arquivos, files: FILES })}\n`);
  return EXIT.OK;
}

// Só roda como programa: importado (teste, esteira que prefira chamar a função), só expõe a política.
if (isMain(import.meta.url)) rodarCli(() => main(process.argv.slice(2)));
