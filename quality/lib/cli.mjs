// Convenção de saída dos CLIs do harness — um só lugar para help, erro de uso e exit code.
//
//   exit 0  pedido atendido (inclui --help / -h)          → resultado e help no stdout
//   exit 1  executou e falhou, ou o veredito é negativo   → motivo no stderr
//   exit 2  pedido inválido: NÃO executou                 → motivo + linha `Uso:` no stderr
//
// Pedido inválido = argumento ausente, comando ou flag desconhecida, valor fora da lista, flags
// incompatíveis, caminho de entrada inexistente ou ilegível. Códigos próprios (3+) vêm no `--help`
// de cada CLI. Com exit diferente de 0 o stdout fica vazio: ele é da máquina (`--json`, veredito).
// A regra e a tabela por CLI estão em docs/harness/15-saidas-de-cli.md.
// Sem optional chaining neste arquivo (quality/lib é medido pelo gate optional-chaining).

export const EXIT = Object.freeze({ OK: 0, FALHA: 1, USO: 2 });

const PREFIXO_USO = 'Uso: ';

/** `--help` ou `-h` em qualquer posição da linha de comando. Chegar antes de qualquer efeito do CLI. */
export function pediuAjuda(argv) {
  return argv.includes('--help') || argv.includes('-h');
}

/** Linhas de uma tabela do help: coluna única, alinhada pelo maior termo, com teto para termo longo. */
function tabela(pares) {
  if (pares.length === 0) return [];
  const coluna = Math.min(Math.max(...pares.map(([termo]) => termo.length)) + 2, 30);
  return pares.map(([termo, texto]) => `  ${termo.padEnd(coluna)}${texto}`.trimEnd());
}

/**
 * Texto de ajuda no formato único: linha(s) `Uso:`, descrição e as seções passadas
 * (`opcoes`, `codigos`, `exemplos` — pares [termo, explicação]; seção vazia não aparece).
 * `usos` são as formas de chamar SEM o programa; a primeira abre com `Uso:`, as demais ficam alinhadas.
 */
export function textoAjuda({ programa, usos, descricao = '', opcoes = [], codigos = [], exemplos = [] }) {
  const formas = Array.isArray(usos) ? usos : [usos];
  const secao = (titulo, pares) => (pares.length ? ['', `${titulo}:`, ...tabela(pares)] : []);
  return [
    ...formas.map((forma, i) => `${i === 0 ? PREFIXO_USO : ' '.repeat(PREFIXO_USO.length)}${programa} ${forma}`),
    ...(descricao ? ['', ...descricao.split('\n')] : []),
    ...secao('Opções', opcoes),
    ...secao('Códigos de saída', codigos),
    ...secao('Exemplos', exemplos),
    '',
  ].join('\n');
}

/** Texto do erro de uso: o motivo na primeira linha, a linha `Uso:` embaixo e o atalho para o help completo. */
export function textoDeUsoInvalido(motivo, ajuda) {
  return [`✗ ${motivo}`, ajuda.split('\n')[0], 'Use --help para ver todas as opções.'].join('\n');
}

/** Escreve `textoDeUsoInvalido` no stderr e devolve EXIT.USO — para o `main` que devolve o código de saída. */
export function erroDeUso(motivo, ajuda) {
  process.stderr.write(`${textoDeUsoInvalido(motivo, ajuda)}\n`);
  return EXIT.USO;
}

/** Erro de uso com encerramento imediato: para o corpo do CLI que não devolve código. O stdout não é tocado. */
export function usoInvalido(motivo, ajuda) {
  process.exit(erroDeUso(motivo, ajuda));
}

/**
 * Os três problemas de linha de comando que todo CLI tem, como pares [condição, motivo]:
 * flag desconhecida, flag sem valor e argumento inesperado. `comValor` são as flags que exigem valor;
 * `opcional` as de valor opcional (consomem o token seguinte quando ele não é flag).
 * As flags sem valor entram por `aceitas` OU por `semValor` (o nome que as tabelas dos CLIs usam):
 * passar a tabela direto não pode transformar toda flag aceita em "desconhecida".
 */
export function problemasComuns(argv, { aceitas, semValor, comValor = [], opcional = [] } = {}) {
  const semValorConhecidas = semValor || aceitas || [];
  const consomem = [...comValor, ...opcional];
  const [desconhecida] = flagsDesconhecidas(argv, semValorConhecidas, consomem);
  const semValorFlag = flagSemValor(argv, comValor);
  const [sobrando] = posicionais(argv, consomem);
  return [
    [desconhecida, `flag desconhecida: ${desconhecida}`],
    [semValorFlag, `${semValorFlag} precisa de um valor`],
    [sobrando, `argumento inesperado: ${sobrando}`],
  ];
}

/** A mensagem do primeiro par [condição, motivo] verdadeiro, ou null — validação de uso em tabela declarativa. */
export function primeiroMotivo(pares) {
  const par = pares.find(([condicao]) => Boolean(condicao));
  return par ? par[1] : null;
}

/**
 * Para o CLI de argumentos posicionais (`<dir> <id> [flags…]`): confere a linha de comando INTEIRA e
 * devolve { motivo, dados }. `obrigatorios` e `opcionais` são os nomes dos posicionais, em ordem; os
 * flags podem vir em qualquer posição. Posicional faltando ou sobrando, flag desconhecida ou sem valor
 * viram `motivo` (null quando a linha de comando está válida).
 */
export function lerPosicionais(argv, { obrigatorios, opcionais = [], aceitas = [], comValor = [], opcional = [] }) {
  const consomem = [...comValor, ...opcional];
  const [desconhecida] = flagsDesconhecidas(argv, aceitas, consomem);
  const semValor = flagSemValor(argv, comValor);
  const dados = posicionais(argv, consomem);
  const maximo = obrigatorios.length + opcionais.length;
  const faltando = obrigatorios.slice(dados.length)[0];
  const motivo = primeiroMotivo([
    [desconhecida, `flag desconhecida: ${desconhecida}`],
    [semValor, `${semValor} precisa de um valor`],
    [faltando, `falta ${faltando}`],
    [dados.length > maximo, `argumento inesperado: ${dados[maximo]}`],
  ]);
  return { motivo, dados };
}

/** Verdade só para chave própria do objeto — `tabela['constructor']` não pode virar comando. */
export const temChave = (objeto, chave) => Object.prototype.hasOwnProperty.call(objeto, chave);

/**
 * Tokens de `argv` que não são flag nem valor de flag — o que sobra como posicional.
 * Depois de `--` tudo é posicional.
 */
export function posicionais(argv, comValor = []) {
  const fora = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') { fora.push(...argv.slice(i + 1)); break; }
    if (comValor.includes(token)) { i++; continue; }
    if (!token.startsWith('-') || token === '-') fora.push(token);
  }
  return fora;
}

/**
 * Flags de `argv` que não estão em `conhecidas`. As de `comValor` consomem o token seguinte e `--`
 * encerra a leitura; `--help`/`-h` sempre são conhecidas. Todo token começando com `-` (além de `-h`)
 * conta como flag: os CLIs do harness não têm opções curtas.
 */
export function flagsDesconhecidas(argv, conhecidas, comValor = []) {
  const aceitas = new Set(['--help', '-h', ...conhecidas]);
  const fora = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') break;
    if (comValor.includes(token)) { i++; continue; }
    if (token.startsWith('-') && token !== '-' && !aceitas.has(token)) fora.push(token);
  }
  return fora;
}

/** Primeira flag de `comValor` chamada sem valor (é a última da linha ou vem seguida de outra flag); null se nenhuma. */
export function flagSemValor(argv, comValor) {
  for (let i = 0; i < argv.length; i++) {
    if (comValor.includes(argv[i]) && (i + 1 >= argv.length || String(argv[i + 1]).startsWith('-'))) return argv[i];
  }
  return null;
}

/**
 * Roda o `main` do CLI com o tratamento padrão: o código devolvido é o exit; exceção vira motivo no
 * stderr e exit 1 (a pilha só com QUALITY_STACK=1). Exceção não é erro de uso: o pedido foi válido.
 */
export function rodarCli(main) {
  Promise.resolve().then(main).then(
    (codigo) => process.exit(codigo == null ? EXIT.OK : codigo),
    (erro) => {
      const motivo = erro && erro.message ? erro.message : String(erro);
      // A primeira linha da pilha repete a mensagem: sai dela para não dizer "boom" duas vezes.
      const bruta = process.env.QUALITY_STACK === '1' && erro && typeof erro.stack === 'string' ? erro.stack : '';
      const pilha = bruta ? `\n${bruta.split('\n').slice(1).join('\n')}` : '';
      process.stderr.write(`✗ ${motivo}${pilha}\n`);
      process.exit(EXIT.FALHA);
    },
  );
}
