// Versão do harness num hospedeiro — três números que o doctor cruza:
//   host    = o que o init gravou em quality/semeadura.json (a versão que SEMEOU o host);
//   núcleo  = a do pacote em execução (package.json do harness quando o bin roda do pacote instalado;
//             senão o manifesto da própria instalação, quando o bin é a cópia que o init fez);
//   publicada = a última no npm (rede; só com --registro — o doctor continua offline por padrão).
// "Host desatualizado" = host < núcleo: o pacote que está rodando é mais novo que o que semeou o
// host — basta re-initar. Host > núcleo = o pacote em execução é que está velho.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { versaoSemeada } from './layers.mjs';
import { versaoMenor } from './util.mjs';

export const PACOTE = 'chiros-swe-loop-harness';
export const COMANDO_INIT = `npx -y ${PACOTE}@latest init`;
/** Primeira versão cujo init grava o manifesto; host sem quality/semeadura.json foi semeado antes dela. */
export const VERSAO_COM_MANIFESTO = '1.1.2';

/** Versão do núcleo EM EXECUÇÃO (verdade do package.json do harness; 'dev' num checkout sem ele). */
export function versaoDoNucleo(pkgDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    if (pkg && pkg.name === PACOTE && typeof pkg.version === 'string') return pkg.version;
  } catch { /* o bin roda de um hospedeiro: sem package.json do harness na raiz */ }
  return versaoSemeada(pkgDir) || 'dev';
}

/** Versão que semeou o destino (quality/semeadura.json), ou null. */
export const versaoDoHost = (destino) => versaoSemeada(destino);

/** Cache da última consulta (XDG_CONFIG_HOME|~/.config /chiros-swe-loop-harness/npm-latest.json, 1 h): o
 *  doctor comum lê o cache (offline), --registro força a rede e renova. undefined = nunca consultada. */
const TTL_REGISTRO_MS = 60 * 60 * 1000;

function arquivoDeCache(env) {
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'chiros-swe-loop-harness', 'npm-latest.json');
}

const lerCache = (env) => {
  try {
    const dado = JSON.parse(fs.readFileSync(arquivoDeCache(env), 'utf8'));
    if (Date.now() - Date.parse(dado.quando) < TTL_REGISTRO_MS && /^\d+\.\d+\.\d+$/.test(dado.versao)) return dado.versao;
  } catch { /* sem cache ou vencido */ }
  return undefined;
};

const gravarCache = (env, versao) => {
  try {
    const arquivo = arquivoDeCache(env);
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, `${JSON.stringify({ versao, quando: new Date().toISOString() })}\n`);
  } catch { /* cache é melhor-esforço */ }
};

/** Versão publicada do CACHE (offline): undefined = nunca consultada. */
export function versaoPublicadaEmCache(env = process.env) {
  return lerCache(env);
}

/** Última versão publicada no npm (rede, 15 s); renova o cache. null = não auditado: sem npm/rede/saída estranha. */
export function versaoPublicada(env = process.env, { forcar = false } = {}) {
  if (!forcar) {
    const doCache = lerCache(env);
    if (doCache !== undefined) return Promise.resolve(doCache);
  }
  return new Promise((resolve) => {
    try {
      execFile('npm', ['view', `${PACOTE}@latest`, 'version', '--prefer-online', '--fetch-timeout=10000'], { timeout: 15_000, env }, (err, stdout) => {
        const linha = String(stdout || '').trim().split('\n').pop();
        const versao = err || !/^\d+\.\d+\.\d+$/.test(linha) ? null : linha;
        if (versao) gravarCache(env, versao);
        resolve(versao);
      });
    } catch {
      resolve(null);
    }
  });
}

const ehVersao = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);

/** Linha do npm no doctor: o que foi publicado contra o maior número local. */
function linhaDoRegistro(publicada, maiorLocal) {
  if (publicada === undefined) return '· npm: versão publicada não auditada (offline) — rode `doctor --registro` uma vez; o resultado fica em cache por 1 h';
  if (publicada === null) return '· npm: registro inacessível — versão publicada não auditada';
  return versaoMenor(maiorLocal, publicada)
    ? `⚠ publicado mais novo no npm: v${publicada} — para atualizar: ${COMANDO_INIT} .`
    : `✓ npm: v${publicada} é a mais nova publicada`;
}

/** Linha do HOST (manifesto × núcleo em execução): { estado, linha }. */
function linhaDoHost(host, nucleo) {
  if (host == null) {
    return { estado: 'sem-manifesto', linha: `⚠ harness semeado por versão anterior a v${VERSAO_COM_MANIFESTO} (sem quality/semeadura.json) — rode o init para atualizar: ${COMANDO_INIT} .` };
  }
  if (!ehVersao(nucleo)) return { estado: 'instalacao-dev', linha: `✓ harness v${host} semeado; núcleo em execução: ${nucleo} (checkout de desenvolvimento — sem versão para comparar)` };
  if (versaoMenor(host, nucleo)) return { estado: 'host-desatualizado', linha: `⚠ host desatualizado: semeado com v${host}, pacote em execução v${nucleo} — rode: ${COMANDO_INIT.replace('@latest', '@' + nucleo)} .` };
  if (versaoMenor(nucleo, host)) return { estado: 'pacote-mais-antigo', linha: `⚠ o pacote em execução (v${nucleo}) é mais antigo que o host (v${host}) — atualize o pacote antes de re-initar: ${COMANDO_INIT} --version` };
  return { estado: 'em-dia', linha: `✓ harness v${host} em dia com o pacote em execução` };
}

/** Diagnóstico de versão de um destino. `publicada`: undefined (não pedido), null (não auditado) ou versão.
 *  Devolve { estado, linhas }: estados 'nao-e-host' | 'fonte' | 'sem-manifesto' | 'host-desatualizado' |
 *  'pacote-mais-antigo' | 'em-dia' | 'instalacao-dev'. Puro — o bin só imprime.
 *  `ehRepoDoHarness`: o destino é a fonte do harness (repositório/pacote), não um hospedeiro — aí não há
 *  manifesto por definição e nada está "desatualizado". */
export function diagnosticoDeVersao({ ehHost, ehRepoDoHarness = false, host, nucleo, publicada }) {
  if (!ehHost) return { estado: 'nao-e-host', linhas: ['· versão: não é um hospedeiro do harness (sem quality/lib) — instale com chiros-swe-loop-harness init'] };
  const { estado, linha } = ehRepoDoHarness
    ? { estado: 'fonte', linha: `✓ fonte do harness v${nucleo} (repositório/pacote em execução — não é um hospedeiro)` }
    : linhaDoHost(host, nucleo);
  const maiorLocal = [host, nucleo].filter(ehVersao).sort((a, b) => (versaoMenor(a, b) ? 1 : -1))[0] || '0.0.0';
  return { estado, linhas: [linha, linhaDoRegistro(publicada, maiorLocal)] };
}
