#!/usr/bin/env node
// Captura o payload que um host entrega a um hook de comando (stdin) — é o DADO que falta para escrever um
// adapter (Kiro, VS Code, Cursor): a regra do harness é "payload validado no host instalado, nunca
// especulado". O dono do hospedeiro aponta um hook do host para este comando, roda UMA sessão e entrega o
// arquivo; o payload vira fixture do teste do adapter.
//   node quality/hooks/capturar-payload.mjs <host> [evento]
// Grava uma linha JSON por chamada em quality/.state/hooks-captura/<host>.jsonl (fora do git): o payload
// inteiro quando é JSON (cortado acima do teto), as variáveis de ambiente que o host expõe ao hook (só as
// que o harness usa) e o cwd. Nunca falha (exit 0) e nunca bloqueia o host: é leitura e append.
// Apague o arquivo depois de enviar — ele carrega trechos de código e comandos da sessão.
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../lib/util.mjs';
import { EXIT, pediuAjuda, textoAjuda, usoInvalido, lerPosicionais } from '../lib/cli.mjs';

const TETO = 64 * 1024;
const TETO_LINHA = 512 * 1024;
// Prefixos das variáveis que dizem como o host chama o hook (raiz do projeto, sessão, nome do evento).
const PREFIXOS = ['CLAUDE_', 'KIRO_', 'CURSOR_', 'VSCODE_', 'HARNESS_', 'CHIROS_'];

const AJUDA = textoAjuda({
  programa: 'node quality/hooks/capturar-payload.mjs',
  usos: '<host> [evento]',
  descricao: 'Grava o payload que um host entrega a um hook de comando (stdin) em\nquality/.state/hooks-captura/<host>.jsonl — o dado com que um adapter novo nasce validado. Nunca falha.',
  opcoes: [
    ['<host>', 'nome do host (kiro, vscode, cursor…) — vira o nome do arquivo'],
    ['[evento]', 'nome do evento do hook (PreToolUse, Stop…); sem ele, usa o hook_event_name do payload'],
  ],
  codigos: [
    ['0', 'payload gravado (ou vazio: nada a gravar)'],
    ['2', 'pedido inválido: falta o host ou flag desconhecida'],
  ],
});

const argv = process.argv.slice(2);
if (pediuAjuda(argv)) { process.stdout.write(AJUDA); process.exit(EXIT.OK); }
const { motivo, dados: [host, evento] } = lerPosicionais(argv, { obrigatorios: ['<host>'], opcionais: ['[evento]'] });
if (motivo) usoInvalido(motivo, AJUDA);

/** Variáveis que o host expõe ao hook, só as dos prefixos conhecidos (valor cortado: pode haver caminho longo). */
function ambienteDoHook(env) {
  const saida = {};
  for (const [chave, valor] of Object.entries(env)) {
    if (PREFIXOS.some((prefixo) => chave.startsWith(prefixo))) saida[chave] = String(valor).slice(0, 300);
  }
  return saida;
}

try {
  const bruto = fs.readFileSync(0, 'utf8');
  if (!bruto.trim()) process.exit(EXIT.OK);
  let payload;
  let eventoDoPayload;
  try {
    payload = JSON.parse(bruto);
    eventoDoPayload = payload && typeof payload === 'object' ? payload.hook_event_name ?? payload.event ?? payload.type : undefined;
  } catch {
    payload = { bruto: bruto.slice(0, TETO), cortado: bruto.length > TETO };
  }
  const registro = { quando: new Date().toISOString(), evento: evento ?? eventoDoPayload, cwd: process.cwd(), env: ambienteDoHook(process.env), payload };
  const linha = JSON.stringify(registro);
  // Linha acima do teto entra só o começo, cru — a captura nunca pode ser o motivo de o hook falhar.
  const gravada = linha.length > TETO_LINHA ? JSON.stringify({ quando: registro.quando, evento: registro.evento, aviso: 'payload acima do teto', bruto: bruto.slice(0, TETO) }) : linha;
  const dir = path.join(stateDir(), 'hooks-captura');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${host}.jsonl`), `${gravada}\n`);
} catch { /* o host nunca pode falhar por causa da captura */ }
process.exit(EXIT.OK);
