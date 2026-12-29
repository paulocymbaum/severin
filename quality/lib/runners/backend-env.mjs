import path from 'node:path';
import { readJson, repoRoot, run } from '../util.mjs';

function loopback(host = '127.0.0.1') {
  return ['localhost', '127.0.0.1', '0.0.0.0'].includes(host) ? '127.0.0.1' : null;
}

function validPort(port) {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

/** O runner é síncrono; a consulta limitada ao hub roda em um subprocesso Node. */
function emulatorFromHub(url) {
  const script = `
    try {
      const response = await fetch(process.argv[1], { signal: AbortSignal.timeout(1000) });
      if (!response.ok) process.exit(1);
      const services = await response.json();
      process.stdout.write(JSON.stringify(services.firestore ?? null));
    } catch { process.exit(1); }
  `;
  const response = run(process.execPath, ['--input-type=module', '-e', script, url], { timeoutMs: 2_000 });
  if (response.code !== 0) return null;
  try { return JSON.parse(response.stdout); } catch { return null; }
}

/**
 * Emuladores declarados no firebase.json do root, só em endereço de loopback: Firestore e o hub que diz o
 * que está no ar. Null quando falta declaração ou há endereço/porta que não dá para usar.
 */
function emuladoresLocais(root) {
  const config = (readJson(path.join(root, 'firebase.json'), {}) || {}).emulators;
  const firestore = config && config.firestore;
  const hub = config && config.hub;
  const alvo = {
    host: loopback(firestore && firestore.host),
    port: firestore && firestore.port,
    hubHost: loopback(hub && hub.host),
    hubPort: hub && hub.port != null ? hub.port : 4400,
  };
  return alvoValido(alvo) ? alvo : null;
}

/** Firestore e hub declarados, em loopback, com portas válidas. */
const alvoValido = (alvo) => Boolean(alvo.host) && Boolean(alvo.hubHost) && validPort(alvo.port) && validPort(alvo.hubPort);

/** O hub responde com o Firestore no endereço e na porta declarados? */
function firestoreNoHubDeclarado(probe, alvo) {
  const running = probe(`http://${alvo.hubHost}:${alvo.hubPort}/emulators`);
  if (!running || typeof running.host !== 'string') return false;
  return loopback(running.host) === alvo.host && running.port === alvo.port;
}

/** Nunca inicia emuladores nem substitui uma variável de ambiente explícita. */
export function backendTestEnvironment(opts = {}) {
  const root = opts.root ?? repoRoot();
  const env = opts.env ?? process.env;
  const explicito = env.FIRESTORE_EMULATOR_HOST;
  if (explicito && explicito.trim()) return { FIRESTORE_EMULATOR_HOST: explicito };
  const alvo = emuladoresLocais(root);
  if (alvo && firestoreNoHubDeclarado(opts.probe ?? emulatorFromHub, alvo)) {
    return { FIRESTORE_EMULATOR_HOST: `${alvo.host}:${alvo.port}` };
  }
  return undefined;
}
