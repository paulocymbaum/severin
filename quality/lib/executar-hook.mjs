// Executa um hook do núcleo com o payload do protocolo do Claude Code — o ÚNICO caminho de spawn das
// pontes (Cline e OpenCode). Duas formas: rodarHookSync (os caminhos de tool, rápidos: bloqueiam a
// chamada) e rodarHookAsync (os eventos de sessão do OpenCode: o Stop pode levar minutos e o plugin
// vive DENTRO do processo do host — síncrono congelaria a interface). Mesma forma de resultado:
// { code, stdout, stderr, json, failed, timedOut }.
// O executável do Node é parâmetro: fora do Bun é o próprio processo; dentro (Bun), cada ponte resolve
// o Node >= 22 à sua maneira (a ponte do OpenCode resolve por HARNESS_NODE/PATH/caminhos fixos/nvm).
// Sem optional chaining (gate G5 do quality/lib).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';

const jsonSeguro = (t) => { try { return t && t.trim() ? JSON.parse(t) : null; } catch { return null; } };
const ambiente = (raiz, extraEnv) => ({ ...process.env, CLAUDE_PROJECT_DIR: raiz, QUALITY_ROOT: process.env.QUALITY_ROOT ?? raiz, ...extraEnv });
const entrada = (raiz, payload) => JSON.stringify({ cwd: raiz, hook_event_name: payload.event ?? 'PreToolUse', ...payload });
const SEM_SAIDA = { code: 0, stdout: '', stderr: '', json: null, failed: false, timedOut: false };

/** O spawn estourou o prazo: ETIMEDOUT no erro, ou SIGTERM sem status (o killer do timeout). */
const estourouPrazo = (r) => (r.error != null && r.error.code === 'ETIMEDOUT') || (r.signal === 'SIGTERM' && r.status === null);

/**
 * Síncrono: os caminhos de tool das pontes (rápidos — bloqueiam a chamada). `pularAusente` falha aberta
 * quando o hook não existe no hospedeiro (instalação anterior) sem gastar processo. O timedOut reflete o
 * estouro do prazo (ETIMEDOUT ou SIGTERM sem status).
 */
export function rodarHookSync({ caminhoDoScript, cwd, payload, node = process.execPath, timeoutMs = 60_000, extraEnv = {}, pularAusente = false }) {
  if (pularAusente && !fs.existsSync(caminhoDoScript)) return { ...SEM_SAIDA };
  const r = spawnSync(node, [caminhoDoScript], {
    cwd,
    input: entrada(cwd, payload),
    encoding: 'utf8',
    timeout: timeoutMs,
    env: ambiente(cwd, extraEnv),
  });
  return {
    code: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    json: jsonSeguro(r.stdout),
    failed: r.error != null,
    timedOut: estourouPrazo(r),
  };
}

/**
 * Assíncrono: para os eventos de sessão do OpenCode (o Stop pode levar minutos e o plugin vive dentro do
 * processo do host). Resolve quando o filho fecha; o prazo mata com SIGKILL.
 */
export function rodarHookAsync({ caminhoDoScript, cwd, payload, node = process.execPath, timeoutMs = 60_000, extraEnv = {}, pularAusente = false }) {
  return new Promise((resolver) => {
    if (pularAusente && !fs.existsSync(caminhoDoScript)) return resolver({ ...SEM_SAIDA });
    const filho = spawn(node, [caminhoDoScript], { cwd, env: ambiente(cwd, extraEnv) });
    const saida = { stdout: '', stderr: '' };
    const prazo = setTimeout(() => filho.kill('SIGKILL'), timeoutMs);
    filho.stdout.on('data', (trecho) => { saida.stdout += trecho; });
    filho.stderr.on('data', (trecho) => { saida.stderr += trecho; });
    filho.on('error', () => { clearTimeout(prazo); resolver({ code: 0, stdout: saida.stdout, stderr: saida.stderr, json: null, failed: true, timedOut: false }); });
    filho.on('close', (code) => { clearTimeout(prazo); resolver({ code, stdout: saida.stdout, stderr: saida.stderr, json: jsonSeguro(saida.stdout), timedOut: false }); });
    filho.stdin.end(entrada(cwd, payload));
  });
}
