// Ferramentas dinâmicas: deriva do perfil + tree o CONJUNTO MÍNIMO de ferramentas que os
// gates precisam e instala só as que faltam (`chiros-swe-loop-harness tools [--install]`, chamado a
// partir do destino pelo bin que o init copia: `node bin/chiros-swe-loop-harness.mjs tools --install`).
// Fonte de verdade: quality/config/ferramentas.json (ferramenta → gates, stacks, gatilhos de
// arquivo, instaladores ordenados) — validado contra um schema antes de virar comando.
// Ferramenta ausente continua "na" nos gates (nunca silêncio); registro ausente ou inválido
// também é "não auditado" — nunca "em dia".
import fs from 'node:fs';
import path from 'node:path';
import { matchAny } from './glob.mjs';
import { PROFILE, loadProfile } from './profile.mjs';
import { QUALITY_DIR, listarArquivos, repoRoot, run, versaoMenor } from './util.mjs';
import { lizardCommand, lizardSpec, lizardVersao, which } from './tools.mjs';

const PULADOS_WALK = /(node_modules|dist|build|\.state|\.git$)/;
const REGISTRO = path.join('quality', 'config', 'ferramentas.json');

// ---------------------------------------------------------------- registro + schema

/** Registro: do destino quando existe; senão o do pacote (hospedeiro semeado antes do plano).
 *  Ausente nos dois → ferramentas null (o plano devolve "não auditado"). */
export function carregarRegistro(root) {
  const doPacote = path.join(QUALITY_DIR, 'config', 'ferramentas.json');
  const candidatos = root && root !== repoRoot() ? [path.join(root, REGISTRO), doPacote] : [doPacote];
  for (const arquivo of candidatos) {
    if (!fs.existsSync(arquivo)) continue;
    const { ferramentas, erros } = validarRegistro(JSON.parse(fs.readFileSync(arquivo, 'utf8')).ferramentas);
    return { arquivo, ferramentas: erros.length ? null : ferramentas, erros };
  }
  return { arquivo: candidatos[candidatos.length - 1], ferramentas: null, erros: [] };
}

const GERENCIADORES_VALIDOS = ['uv', 'npm', 'pip', 'cargo', 'go', 'manual'];
/** Pacote npm: nome válido + versão EXATA (instalação reprodutível — nunca @latest). */
const NOME_NPM = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const VERSAO_EXATA = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
/** Token de argv: sem espaço nem metacaractere de shell; `$NOME` é macro resolvida pelo plano. */
const TOKEN_SEGURO = /^(?:\$[A-Z_]+|[A-Za-z0-9_@./:=<>+~^-]+)$/;
const TOKEN_PERIGOSO = /(--from|--git|https?:|git\+|:\/\/)/i;
/** Verbo inicial obrigatório do argv por gerenciador (instalação, nada além). */
const VERBO_DE = { uv: 'tool install', pip: 'install', cargo: 'install', go: 'install' };

const ehListaDeStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.length > 0);

const ehObjeto = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const listaDe = (v) => Array.isArray(v) && v.length > 0;

function errosDoManual(inst) {
  return typeof inst.instrucao === 'string' && inst.instrucao.trim() ? [] : ['instalador manual precisa de instrucao'];
}

/** npm: só devDependency do projeto, pacote válido e versão EXATA — nunca global, nunca @latest. */
function errosDoNpm(inst) {
  const erros = [];
  if (typeof inst.pacote !== 'string' || !NOME_NPM.test(inst.pacote)) erros.push(`pacote npm inválido: ${inst.pacote}`);
  if (typeof inst.versao !== 'string' || !VERSAO_EXATA.test(inst.versao)) erros.push(`versão de "${inst.pacote}" precisa ser exata (x.y.z): ${inst.versao}`);
  if (inst.escopo !== 'devDep') erros.push(`instalador npm de "${inst.pacote}" precisa de escopo devDep (nunca global)`);
  return erros;
}

/** uv/pip/cargo/go: argv restrito a tokens seguros, começando pelo verbo de instalação — sem
 *  fonte remota (--from, git+, http): um PR no registro não vira comando arbitrário. */
function errosDoArgv(inst) {
  const argv = inst.comando;
  if (!ehListaDeStrings(argv)) return [`instalador ${inst.gerenciador} precisa de comando: lista de strings`];
  const frase = argv.join(' ');
  const perigosos = argv.filter((t) => !TOKEN_SEGURO.test(t) || TOKEN_PERIGOSO.test(t));
  if (perigosos.length) return [`token de comando não permitido em ${inst.gerenciador}: ${perigosos.join(' ')}`];
  return frase.startsWith(VERBO_DE[inst.gerenciador]) ? [] : [`comando ${inst.gerenciador} precisa começar por "${VERBO_DE[inst.gerenciador]}": ${frase}`];
}

const VALIDACAO_POR_GERENCIADOR = { manual: errosDoManual, npm: errosDoNpm };

/** Erros de UM instalador do registro (forma), despachando pela validação do gerenciador. */
function errosDoInstalador(inst) {
  if (!ehObjeto(inst)) return ['instalador deve ser objeto'];
  if (!GERENCIADORES_VALIDOS.includes(inst.gerenciador)) return [`gerenciador "${inst.gerenciador}" desconhecido (válidos: ${GERENCIADORES_VALIDOS.join(', ')})`];
  return (VALIDACAO_POR_GERENCIADOR[inst.gerenciador] || errosDoArgv)(inst);
}

const FORMAS = {
  id: (f) => typeof f.id === 'string' && f.id.trim() !== '',
  bin: (f) => typeof f.bin === 'string' && f.bin.trim() !== '',
  minVersion: (f) => f.minVersion == null || (typeof f.minVersion === 'string' && /^\d+(\.\d+)*$/.test(f.minVersion)),
};

/** Erros de FORMA de uma ferramenta (campos escalares e listas); instaladores vêm à parte. */
function errosDaForma(f) {
  if (!ehObjeto(f)) return ['ferramenta deve ser objeto'];
  const erros = Object.keys(FORMAS).filter((campo) => !FORMAS[campo](f)).map((campo) => `ferramenta ${f.id}: campo ${campo} inválido (${JSON.stringify(f[campo])})`);
  for (const campo of ['stacks', 'gates', 'gatilhos']) {
    if (f[campo] != null && !ehListaDeStrings(f[campo])) erros.push(`${f.id}.${campo} deve ser lista de strings`);
  }
  return erros;
}

/** Erros de UMA ferramenta do registro (forma) + de seus instaladores. */
function errosDaFerramenta(f) {
  const erros = errosDaForma(f);
  if (!listaDe(f.instaladores)) erros.push(`${f.id} precisa de ao menos um instalador`);
  for (const inst of listaDe(f.instaladores) ? f.instaladores : []) erros.push(...errosDoInstalador(inst).map((e) => `${f.id}: ${e}`));
  return erros;
}

/** Registro válido → { ferramentas, erros: [] }; inválido → { ferramentas: null, erros } — o
 *  plano NÃO executa nada vindo de um registro que fere o schema (um PR no registro não vira argv). */
export function validarRegistro(lista) {
  if (!Array.isArray(lista)) return { ferramentas: null, erros: ['registro precisa ser lista de ferramentas'] };
  const erros = lista.flatMap(errosDaFerramenta);
  const ids = lista.map((f) => f && f.id);
  const repetidos = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (repetidos.length) erros.push(`ids repetidos: ${[...new Set(repetidos)].join(', ')}`);
  return { ferramentas: erros.length ? null : lista, erros };
}

// ---------------------------------------------------------------- derivação (perfil + tree)

/** Stacks declaradas no perfil (layers[].stack) — perfil sem camadas = só gatilhos de arquivo. */
function stacksDoPerfil(perfil) {
  const saida = new Set();
  for (const l of perfil.layers || []) if (l.stack && l.stack !== '—') saida.add(l.stack);
  return saida;
}

/** Ferramenta necessária quando a stack do perfil OU um gatilho de arquivo do tree casa. */
export function derivarFerramentas(root, opts) {
  const o = opts || {};
  const stacks = stacksDoPerfil(o.perfil || PROFILE);
  const arquivos = listarArquivos(root, { fs: o.fs, pularNomes: PULADOS_WALK, teto: o.maxArquivos || 4000, maxProfundidade: 6 });
  const out = [];
  for (const f of o.ferramentas || []) {
    const porStack = (f.stacks || []).includes('*') || (f.stacks || []).some((s) => stacks.has(s));
    const porGatilho = (f.gatilhos || []).some((g) => arquivos.some((a) => matchAny(a, [g])));
    if (porStack || porGatilho) out.push(Object.assign({}, f, { motivo: porStack ? 'stack do perfil' : 'gatilho de arquivo' }));
  }
  return out;
}

// ---------------------------------------------------------------- gerenciadores e bins

const LOCKFILES = [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['package-lock.json', 'npm']];

/** Gerenciador de pacotes JS do DESTINO, pelo lockfile (npm sem lockfile). Instalar pela
 *  ferramenta errada cria um segundo lock e reescreve node_modules no layout de outro gerenciador. */
export function gerenciadorJsDe(root, fsLike) {
  if (!fsLike.existsSync(path.join(root, 'package.json'))) return null;
  const peloLock = LOCKFILES.find(([arquivo]) => fsLike.existsSync(path.join(root, arquivo)));
  return peloLock ? peloLock[1] : 'npm';
}

const COMANDO_DEVDEP = { npm: (pkg) => ['install', '--save-dev', pkg], yarn: (pkg) => ['add', '-D', pkg], pnpm: (pkg) => ['add', '-D', pkg], bun: (pkg) => ['add', '-d', pkg] };

/** Gerenciadores disponíveis nesta máquina, cada um com o NOME do executável que roda (ou null).
 *  `npm` é o gerenciador JS do destino (npm/pnpm/yarn/bun pelo lockfile) e só conta se o bin
 *  existe no PATH; `pip` resolve para o bin real (pip ou pip3). O valor é o que o instalador executa. */
export function gerenciadoresDisponiveis(root, fsLike) {
  const tem = (bin) => (which(bin) ? bin : null);
  const js = gerenciadorJsDe(root || repoRoot(), fsLike || fs);
  return { npm: js && tem(js) ? js : null, uv: tem('uv'), pip: tem('pip') || tem('pip3'), cargo: tem('cargo'), go: tem('go'), manual: 'manual' };
}

/** Bin local (node_modules/.bin) só é confiável quando é symlink cujo alvo real fica DENTRO de
 *  node_modules (npm) ou shim de texto que referencia node_modules (pnpm/yarn). Um arquivo
 *  arbitrário commitado ali não torna a ferramenta "presente" — e nunca é executado. */
function binLocalConfiavel(bin, root, fsLike) {
  const local = path.join(root, 'node_modules', '.bin', bin);
  if (!fsLike.existsSync(local)) return null;
  try {
    const stat = fsLike.lstatSync(local);
    if (stat.isSymbolicLink()) {
      const real = fsLike.realpathSync(local);
      return real.startsWith(path.join(root, 'node_modules') + path.sep) ? local : null;
    }
    if (!stat.isFile()) return null;
    return String(fsLike.readFileSync(local, 'utf8')).slice(0, 4000).includes('node_modules') ? local : null;
  } catch {
    return null;
  }
}

/** Bin resolvido: devDependency do projeto (node_modules/.bin, se confiável) primeiro, depois PATH. */
export function resolveBin(bin, root) {
  return binLocalConfiavel(bin, root || repoRoot(), fs) || which(bin);
}

// ---------------------------------------------------------------- versão

/** Versão do bin RESOLVIDO (executado pelo caminho, não pelo nome via PATH): best-effort, 5 s;
 *  a 1ª linha pode ser descritiva — varre o texto. null = não medida. */
function versaoDe(bin, root, exec) {
  const execFn = exec || ((cmd, args) => {
    const r = run(cmd, args, { cwd: root || repoRoot(), timeoutMs: 5000 });
    return r.missing || r.timedOut ? null : String(r.stdout || '').trim();
  });
  const saida = execFn(bin, ['--version']);
  if (!saida) return null;
  const porLinha = String(saida).split('\n').map((l) => /(\d+\.\d+(?:\.\d+)?)/.exec(l)).find(Boolean);
  return porLinha ? porLinha[1] : null;
}

/** Versão medida satisfaz o mínimo do registro (quando há): ausente ou ilegível nunca satisfaz. */
const versaoSatisfaz = (versao, minimo) => versao != null && (!minimo || !versaoMenor(versao, minimo));

// ---------------------------------------------------------------- plano

/** Ferramentas que o NÚCLEO resolve por conta própria (precedência PATH > uvx pinado do lizard):
 *  o comando é o argv que os gates executam de fato, null quando indisponível, undefined = bin comum. */
const RESOLVIDAS_PELO_NUCLEO = { lizard: () => (lizardCommand() ? { argv: lizardCommand(), versao: lizardVersao() || null } : null) };
const resolvedorDoNucleo = (id) => (RESOLVIDAS_PELO_NUCLEO[id] ? RESOLVIDAS_PELO_NUCLEO[id]() : undefined);

/** Bin e versão de uma ferramenta: pelo núcleo (argv que os gates executam) ou pelo bin comum. */
function resolucaoDe(f, whichFn, root, exec, peloNucleo) {
  const nucleo = peloNucleo(f.id);
  if (nucleo !== undefined) return { bin: nucleo ? nucleo.argv.join(' ') : null, versao: nucleo ? nucleo.versao : null };
  const bin = whichFn(f.bin);
  return { bin, versao: bin ? versaoDe(bin, root, exec) : null };
}

/** Presente = bin resolvido E versão MEDIDA (e ≥ mínimo, quando o registro exige). */
function itemDaFerramenta(f, whichFn, root, exec, peloNucleo) {
  const { bin, versao } = resolucaoDe(f, whichFn, root, exec, peloNucleo);
  return {
    id: f.id, bin: f.bin, gates: f.gates || [], motivo: f.motivo,
    presente: !!bin && versaoSatisfaz(versao, f.minVersion), versao, caminho: bin || null, minVersion: f.minVersion || null,
  };
}

/** Tokens do argv: `$LIZARD_SPEC` → pin exato de quality/config/tools.json (ratchet medível). */
const resolverTokens = (argv) => (argv || []).map((token) => (token === '$LIZARD_SPEC' ? lizardSpec() : token));

/** Instalador escolhido: primeiro gerenciador disponível; devDep npm exige package.json no destino
 *  e vira o gerenciador JS detectado (pnpm add -D, yarn add -D…). */
function escolherInstalador(f, gerenciadores, root, fsLike) {
  for (const fonte of f.instaladores || []) {
    const gerenciador = gerenciadores[fonte.gerenciador];
    if (!gerenciador) continue;
    const semPkg = fonte.gerenciador === 'npm' && !fsLike.existsSync(path.join(root, 'package.json'));
    if (semPkg) continue;
    if (fonte.gerenciador === 'npm') return Object.assign({}, fonte, { gerenciador, argv: COMANDO_DEVDEP[gerenciador](`${fonte.pacote}@${fonte.versao}`) });
    return Object.assign({}, fonte, { gerenciador: fonte.gerenciador === 'manual' ? 'manual' : gerenciador, argv: resolverTokens(fonte.comando) });
  }
  return null;
}

function faltanteDe(item, fonte) {
  const comando = fonte && fonte.argv ? `${fonte.gerenciador} ${fonte.argv.join(' ')}` : null;
  return Object.assign({}, item, {
    instalador: fonte, manual: !!fonte && fonte.gerenciador === 'manual',
    escopo: fonte && fonte.gerenciador === 'npm' ? 'projeto' : 'global', comando,
  });
}

/** Tudo que o plano precisa do destino: arquivo-system, registro (validado), perfil, resolvedor
 *  de bin e gerenciadores. Registro ausente ou inválido → `erro` (nunca "em dia"). */
function contextoDe(root, o) {
  const destino = root || repoRoot();
  const fsLike = o.fs || fs;
  const registro = o.registro || carregarRegistro(destino);
  if (!registro.ferramentas) return { erro: motivoDoRegistro(registro) };
  return {
    destino, fsLike, registro,
    perfil: o.perfil || perfilDe(destino),
    whichFn: o.which || ((b) => resolveBin(b, destino)),
    gerenciadores: o.gerenciadores || gerenciadoresDisponiveis(destino, fsLike),
    peloNucleo: o.resolvedorNucleo || resolvedorDoNucleo,
    maxArquivos: o.maxArquivos,
  };
}

/** Registro ausente (nada auditado) ou inválido (schema): o motivo vai ao plano e ao CLI. */
function motivoDoRegistro(registro) {
  const detalhe = listaDe(registro.erros) ? `inválido em ${registro.arquivo}: ${registro.erros.join('; ')}` : `ausente em ${registro.arquivo} — nada foi auditado`;
  return `registro de ferramentas ${detalhe}`;
}

/** Perfil do DESTINO: o da instalação quando o destino é este repo; senão o carregado de lá. */
const perfilDe = (destino) => (destino === repoRoot() ? PROFILE : loadProfile({ root: destino, env: process.env }).profile);

/** Plano: necessárias × status → instaladas / faltantes. Perfil vem do destino; gerenciadores
 *  injetáveis (testes). */
export function planoDe(root, opts) {
  const o = opts || {};
  const c = contextoDe(root, o);
  if (c.erro) return { ferramentas: [], faltantes: [], gerenciadores: {}, erro: c.erro };
  const derivadas = derivarFerramentas(c.destino, { fs: c.fsLike, ferramentas: c.registro.ferramentas, perfil: c.perfil, maxArquivos: c.maxArquivos });
  const itens = derivadas.map((f) => itemDaFerramenta(f, c.whichFn, c.destino, o.exec, c.peloNucleo));
  const derivadaDe = new Map(derivadas.map((f, i) => [itens[i], f]));
  const faltantes = itens.filter((item) => !item.presente)
    .map((item) => faltanteDe(item, escolherInstalador(derivadaDe.get(item), c.gerenciadores, c.destino, c.fsLike)));
  return { ferramentas: itens, faltantes, gerenciadores: c.gerenciadores };
}

// ---------------------------------------------------------------- instalação

/** Instala uma ferramenta por sua fonte: devDep entra no package.json do projeto pelo gerenciador
 *  dele; as demais pelo argv do registro (validado). */
function instalarUma(fonte, exec) {
  return exec(fonte.gerenciador, fonte.argv || []);
}

/** Verificação pós-instalação: bin resolvido + versão medida ≥ mínimo (quando declarado). */
function verificada(f, binResolver, root, exec) {
  const bin = binResolver(f.bin);
  const versao = bin ? versaoDe(bin, root, exec) : null;
  return { versao, ok: versaoSatisfaz(versao, f.minVersion) };
}

const executarPadrao = (destino) => (cmd, args) => {
  const r = run(cmd, args, { cwd: destino, timeoutMs: 600_000 });
  return { ok: !r.missing && !r.timedOut && r.code === 0, stdout: String(r.stdout || ''), code: r.code };
};

/** Instala as faltantes do plano. opts: { exec (comando → {ok, stdout}), binResolver, fs }. */
export function instalarFaltantes(root, plano, opts) {
  const o = opts || {};
  const destino = root || repoRoot();
  const exec = o.exec || executarPadrao(destino);
  const binResolver = o.binResolver || ((bin) => resolveBin(bin, destino));
  const versaoPorExec = (b, a) => String(exec(b, a).stdout || '');
  return (plano.faltantes || []).map((f) => {
    const fonte = f.instalador;
    const manual = !fonte || fonte.gerenciador === 'manual'; // o instalador é a fonte da verdade, não a flag derivada
    if (manual) return { id: f.id, status: 'manual', instrucao: fonte ? fonte.instrucao : 'sem instalador para este destino' };
    const feito = instalarUma(fonte, exec);
    const verificacao = verificada(f, binResolver, destino, versaoPorExec);
    return { id: f.id, status: feito.ok && verificacao.ok ? 'instalado' : 'falhou', gerenciador: fonte.gerenciador, comando: f.comando, versao: verificacao.versao };
  });
}

/** Grava o estado do último plano/instalação em quality/.state/tools.json (idempotência). */
export function registrarEstado(root, dados) {
  const dir = path.join(root || repoRoot(), 'quality', '.state');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tools.json'), `${JSON.stringify(Object.assign({ quando: new Date().toISOString() }, dados), null, 2)}\n`);
}
