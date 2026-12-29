// ADR — Architecture Decision Record: um registro numerado e PERMANENTE por decisão
// arquitetural ou técnica, em docs/decisions/ (fora da pasta da entrega: sobrevive à
// compactação e vale para o projeto inteiro). Ciclo: PROPOSTA → DECIDIDA (só o usuário
// decide) → SUPERADA (--superada-por). Spec e TRD citam os ADRs; o implementador não
// codifica uma decisão enquanto ela estiver só PROPOSTA.
//   node quality/delivery/adr.mjs novo "<título>" [--entrega <slug>]
//   node quality/delivery/adr.mjs status ADR-0001 DECIDIDA
//   node quality/delivery/adr.mjs status ADR-0002 SUPERADA --superada-por ADR-0007
//   node quality/delivery/adr.mjs listar
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../lib/is-main.mjs';
import { EXIT, pediuAjuda, textoAjuda, erroDeUso, problemasComuns, primeiroMotivo, temChave, rodarCli } from '../lib/cli.mjs';

const ROOT = process.env.QUALITY_ROOT ? path.resolve(process.env.QUALITY_ROOT) : path.resolve(import.meta.dirname, '..', '..');
const STATUSES = ['PROPOSTA', 'DECIDIDA', 'SUPERADA'];

/** Pasta dos ADRs; QUALITY_ROOT muda a raiz (testes e hospedeiros alternativos). */
export const adrDir = (root = ROOT) => path.join(root, 'docs', 'decisions');

const soAscii = (c) => c.charCodeAt(0) < 128;

/** Slug de arquivo a partir do título: ASCII, minúsculo, hifenizado, máx. 60 chars. */
export function slugify(titulo) {
  const limpo = Array.from(String(titulo).normalize('NFD')).filter(soAscii).join('')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (limpo || 'sem-titulo').slice(0, 60);
}

/** Próximo número sequencial (ADR-0001, ADR-0002…) considerando o que já existe. */
function proximoId(dir) {
  const numeros = fs.existsSync(dir)
    ? fs.readdirSync(dir).map((f) => /^ADR-(\d{4})-/.exec(f)).filter(Boolean).map((m) => Number(m[1]))
    : [];
  return String((numeros.length ? Math.max(...numeros) : 0) + 1).padStart(4, '0');
}

/** Cria ADR-NNNN-<slug>.md com Status: PROPOSTA e devolve o caminho. Nunca sobrescreve. */
export function novoAdr(dir, titulo, entrega = null) {
  const id = proximoId(dir);
  const file = path.join(dir, `ADR-${id}-${slugify(titulo)}.md`);
  fs.mkdirSync(dir, { recursive: true });
  const hoje = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(file, [
    `# ADR-${id} — ${titulo}`, '',
    'Status: PROPOSTA',
    `Data: ${hoje}`,
    `Entrega: ${entrega ?? '—'}`, '',
    '## Contexto',
    '<qual problema ou força levou a esta decisão; evidências do código>', '',
    '## Decisão',
    '<o que foi decidido, em uma frase clara>', '',
    '## Alternativas consideradas',
    '- <alternativa — por que não>', '',
    '## Consequências',
    '- Positivas:',
    '- Negativas / ônus aceitos:', '',
    '## Referências',
    '- <spec, TRD, BRD, commit ou PR>', '',
  ].join('\n'));
  return file;
}

/** Localiza o arquivo do ADR por "ADR-0001", "ADR-0001-slug" ou nome do arquivo. */
function findAdr(dir, ref) {
  if (!fs.existsSync(dir)) return null;
  const alvo = ref.replace(/\.md$/i, '');
  const hit = fs.readdirSync(dir).find((f) => f === `${alvo}.md` || f.startsWith(`${alvo}-`));
  return hit ? path.join(dir, hit) : null;
}

/** Muda o Status do ADR; SUPERADA exige --superada-por. Devolve { file, status } ou { erro }. */
export function mudarStatus(dir, ref, status, superadaPor = null) {
  if (!STATUSES.includes(status)) return { erro: `status inválido: ${status}. Use ${STATUSES.join(', ')}.` };
  if (status === 'SUPERADA' && !superadaPor) return { erro: 'SUPERADA exige --superada-por <ADR-NNNN> (qual a substitui).' };
  const file = findAdr(dir, ref);
  if (!file) return { erro: `ADR não encontrado: ${ref} (em ${dir})` };
  let text = fs.readFileSync(file, 'utf8').replace(/^Status: .*$/m, `Status: ${status}`);
  if (superadaPor && !/Superada por:/.test(text)) text = text.replace(/^(Status: SUPERADA)$/m, `$1\nSuperada por: ${superadaPor}`);
  fs.writeFileSync(file, text);
  return { file, status };
}

/** Lista { file, status, title } dos ADRs, em ordem de número. */
export function listarAdrs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^ADR-\d{4}-.*\.md$/.test(f)).sort().map((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const status = /^Status: (\S+)/m.exec(text);
    const title = (/^# (.+)$/m.exec(text) ?? [])[1];
    return { file: f, status: status ? status[1] : 'SEM STATUS', title: title || f };
  });
}

const AJUDA = textoAjuda({
  programa: 'node quality/delivery/adr.mjs',
  usos: ['novo "<título>" [--entrega <slug>]', 'status <ADR-NNNN> <status> [--superada-por ADR-NNNN]', 'listar'],
  descricao: 'ADR — Architecture Decision Record: um registro numerado e PERMANENTE por decisão arquitetural\nou técnica, em docs/decisions/. Ciclo: PROPOSTA → DECIDIDA (só o usuário decide) → SUPERADA (--superada-por).',
  opcoes: [
    ['novo', 'cria o ADR no status PROPOSTA'],
    ['status', 'muda o ciclo; <status> é PROPOSTA, DECIDIDA ou SUPERADA'],
    ['--entrega <slug>', '(em novo) liga o ADR à entrega'],
    ['--superada-por <ADR-NNNN>', '(em status, com SUPERADA) o ADR que substitui este'],
    ['listar', 'tabela id/status/título dos ADRs existentes'],
  ],
  codigos: [
    ['0', 'comando executado'],
    ['1', 'execução falhou (ex.: ADR não encontrado)'],
    ['2', 'pedido inválido: comando ou status desconhecido, argumento ausente'],
  ],
});

const uso = (motivo) => erroDeUso(motivo, AJUDA);

/** Subcomando `novo`: cria o ADR PROPOSTA e devolve o código de saída. */
function cmdNovo(args, dir) {
  const [, titulo, ...opcoes] = args;
  const motivo = primeiroMotivo([
    [!titulo, 'novo precisa do título entre aspas: novo "<título>"'],
    ...problemasComuns(opcoes, { aceitas: ['--entrega'], comValor: ['--entrega'] }),
  ]);
  if (motivo) return uso(motivo);
  const ei = opcoes.indexOf('--entrega');
  const file = novoAdr(dir, titulo, ei !== -1 ? opcoes[ei + 1] : null);
  console.log(`ADR PROPOSTA criado: ${path.relative(ROOT, file)}`);
  console.log('Preencha Contexto/Decisão/Alternativas. Status DECIDIDA só com aprovação do usuário.');
  return EXIT.OK;
}

/** Subcomando `status`: muda o ciclo do ADR e devolve o código de saída. */
function cmdStatus(args, dir) {
  const [, ref, st, ...opcoes] = args;
  const si = opcoes.indexOf('--superada-por');
  const superadaPor = si !== -1 ? opcoes[si + 1] : null;
  const motivo = primeiroMotivo([
    ...problemasComuns(opcoes, { aceitas: ['--superada-por'], comValor: ['--superada-por'] }),
    [!ref, 'status precisa do ADR: status <ADR-NNNN> <status>'],
    [st == null, `status precisa do novo status: ${STATUSES.join('|')}`],
    [!STATUSES.includes(st), `status inválido: "${st}". Valores: ${STATUSES.join(', ')}`],
    [st === 'SUPERADA' && !superadaPor, 'SUPERADA exige --superada-por <ADR-NNNN> (o ADR que substitui este)'],
  ]);
  if (motivo) return uso(motivo);
  const r = mudarStatus(dir, ref, st, superadaPor);
  if (r.erro) { console.error(`✗ ${r.erro}`); return EXIT.FALHA; }
  console.log(`${path.basename(r.file)} → ${r.status}`);
  return EXIT.OK;
}

/** Subcomando `listar`: tabela id/status/título dos ADRs existentes. */
function cmdListar(args, dir) {
  const motivo = primeiroMotivo(problemasComuns(args.slice(1)));
  if (motivo) return uso(motivo);
  const lista = listarAdrs(dir);
  if (!lista.length) { console.log('Nenhum ADR em docs/decisions/ (crie com: adr.mjs novo "<título>").'); return EXIT.OK; }
  for (const a of lista) console.log(`${a.file.replace(/^ADR-/, '')}  [${a.status}]  ${a.title}`);
  return EXIT.OK;
}

const COMANDOS = {
  novo: (args, dir) => cmdNovo(args, dir),
  status: (args, dir) => cmdStatus(args, dir),
  listar: (args, dir) => cmdListar(args, dir),
};

function main(argv) {
  if (pediuAjuda(argv)) { process.stdout.write(AJUDA); return EXIT.OK; }
  const rodar = temChave(COMANDOS, argv[0]) ? COMANDOS[argv[0]] : null;
  if (!rodar) {
    return uso(argv.length ? `comando desconhecido: ${argv[0]}. Disponíveis: ${Object.keys(COMANDOS).join(', ')}` : 'informe o comando: novo, status ou listar');
  }
  return rodar(argv, adrDir());
}

if (isMain(import.meta.url)) rodarCli(() => main(process.argv.slice(2)));
