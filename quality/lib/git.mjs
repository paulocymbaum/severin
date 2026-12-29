import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run, repoRoot, stateDir, toPosix } from './util.mjs';

const MAX_TEXT_BYTES = 2 * 1024 * 1024;

function git(args, root, opts = {}) {
  return run('git', args, { cwd: root, timeoutMs: 30_000, ...opts });
}

export function isGitRepo(root = repoRoot()) {
  return git(['rev-parse', '--is-inside-work-tree'], root).stdout.trim() === 'true';
}

export function headSha(root = repoRoot()) {
  const r = git(['rev-parse', '--verify', '-q', 'HEAD'], root);
  return r.code === 0 ? r.stdout.trim() : null;
}

export function resolveRef(ref, root = repoRoot()) {
  const r = git(['rev-parse', '--verify', '-q', `${ref}^{commit}`], root);
  return r.code === 0 ? r.stdout.trim() : null;
}

function mergeBase(ref, root = repoRoot()) {
  const r = git(['merge-base', 'HEAD', ref], root);
  return r.code === 0 ? r.stdout.trim() : null;
}

/** Base de comparação para push/deploy: upstream, senão origin/main, senão HEAD. */
export function remoteBase(root = repoRoot()) {
  for (const ref of ['@{upstream}', 'origin/main', 'main']) {
    if (!resolveRef(ref, root)) continue;
    const mb = mergeBase(ref, root);
    if (mb) return mb;
  }
  return headSha(root);
}

function untrackedFiles(root = repoRoot()) {
  const r = git(['ls-files', '--others', '--exclude-standard', '-z'], root);
  return r.stdout.split('\0').filter(Boolean);
}

/** Arquivos alterados entre `base` e a árvore de trabalho (inclui não rastreados). */
export function changedFiles(root = repoRoot(), base = 'HEAD') {
  const out = [];
  const baseSha = base === 'HEAD' ? headSha(root) : resolveRef(base, root);
  if (baseSha) {
    const r = git(['diff', '--name-status', '-M', '-z', baseSha], root);
    const parts = r.stdout.split('\0').filter((p) => p !== '');
    for (let i = 0; i < parts.length; ) {
      const status = parts[i++];
      if (status.startsWith('R') || status.startsWith('C')) {
        const oldPath = parts[i++];
        const p = parts[i++];
        out.push({ path: p, oldPath, status: 'R' });
      } else {
        out.push({ path: parts[i++], status: status[0] });
      }
    }
  } else {
    for (const p of git(['ls-files', '-z'], root).stdout.split('\0').filter(Boolean)) out.push({ path: p, status: 'A' });
  }
  const seen = new Set(out.map((e) => e.path));
  for (const p of untrackedFiles(root)) if (!seen.has(p)) out.push({ path: p, status: 'A', untracked: true });
  // Dependências nunca são código do projeto, mesmo quando o .gitignore não as cobre (ex.: node_modules como symlink).
  return out.filter((e) => !/(^|\/)node_modules(\/|$)/.test(e.path));
}

function asText(buf) {
  if (buf == null) return null;
  if (buf.length > MAX_TEXT_BYTES) return null;
  const s = typeof buf === 'string' ? buf : buf.toString('utf8');
  return s.includes('\0') ? null : s;
}

export function fileAtRev(rev, file, root = repoRoot()) {
  if (!rev) return null;
  const r = git(['show', `${rev}:${file}`], root);
  return r.code === 0 ? asText(r.stdout) : null;
}

/**
 * oldText de TODOS os `rev:path` em UM processo (EG3): `git cat-file --batch` com os pedidos
 * no stdin e resposta `<sha> <tipo> <size>\n<bytes>\n` (ou `<pedido> missing\n`). O parse é
 * por BYTES (size em bytes — UTF-8 multibyte proíbe fatiar string). `asText` aplica os mesmos
 * guards do fileAtRev (NUL e 2 MB). Qualquer anomalia no protocolo = null (nunca lança).
 */
export function fileAtRevBatch(rev, paths, root = repoRoot()) {
  const out = new Map();
  const unicos = [...new Set(paths)];
  if (!rev || !unicos.length) return out;
  const res = spawnSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: unicos.map((p) => `${rev}:${p}\n`).join(''),
    timeout: 60_000,
    maxBuffer: 256 * 1024 * 1024,
  });
  const buf = res.stdout;
  if (!buf || !buf.length) {
    for (const p of unicos) out.set(p, null);
    return out;
  }
  let off = 0;
  for (const p of unicos) {
    const nl = buf.indexOf(0x0a, off);
    if (nl === -1) { out.set(p, null); break; }
    const header = buf.slice(off, nl).toString('utf8');
    off = nl + 1;
    if (header === `${rev}:${p} missing`) { out.set(p, null); continue; }
    const m = / (\d+)$/.exec(header);
    if (!m) { out.set(p, null); continue; }
    const size = Number(m[1]);
    out.set(p, asText(buf.slice(off, off + size)));
    off += size + 1; // conteúdo + \n do fim do objeto
  }
  return out;
}

export function readWorking(file, root = repoRoot()) {
  try {
    const abs = path.join(root, file);
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return null;
    return asText(fs.readFileSync(abs));
  } catch {
    return null;
  }
}

/** Linhas adicionadas (com número na versão nova) e removidas entre dois textos, via git diff --no-index. */
export function diffTexts(oldText, newText) {
  const added = [];
  const removed = [];
  if (oldText == null) {
    (newText ?? '').split('\n').forEach((text, i) => added.push({ line: i + 1, text }));
    if (added.length && added[added.length - 1].text === '') added.pop();
    return { added, removed };
  }
  if (newText == null) {
    oldText.split('\n').forEach((text) => removed.push(text));
    return { added, removed };
  }
  if (oldText === newText) return { added, removed };
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'qdiff-'));
  try {
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    fs.writeFileSync(a, oldText);
    fs.writeFileSync(b, newText);
    const r = run('git', ['diff', '--no-index', '--no-color', '-U0', a, b], { cwd: tmp, timeoutMs: 30_000 });
    let newLine = 0;
    for (const line of r.stdout.split('\n')) {
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (h) { newLine = Number(h[1]); continue; }
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) added.push({ line: newLine++, text: line.slice(1) });
      else if (line.startsWith('-')) removed.push(line.slice(1));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { added, removed };
}

/**
 * added/removed de TODO o diff em UM spawn (`git diff -U0` global) — substitui o
 * `diffTexts` por arquivo (mkdtemp + 2 writes + spawn + rm cada) na montagem das entries.
 * Caminho novo (b/) é a chave; seção sem hunks (rename puro) não entra no Map.
 * Saída acima do teto do `run()` (truncada): devolve o Map vazio — o chamador cai no `diffTexts`
 * completo de cada arquivo, em vez de avaliar linhas que faltam.
 */
export function diffGlobal(root, baseSha) {
  const r = git(['diff', '-U0', '--no-color', '--no-ext-diff', baseSha], root);
  const mapa = new Map();
  if (r.bufferExceeded) {
    // O Node matou o git e o stdout veio pela metade: um mapa pela metade é pior que nenhum — o arquivo
    // cortado perderia linhas adicionadas sem aviso. Fica vazio: cada arquivo cai no diff completo.
    process.stderr.write('Aviso: o diff passa do teto do buffer do run() (QUALITY_MAX_BUFFER_MB); medindo arquivo a arquivo.\n');
    return mapa;
  }
  let alvoAdded = null;
  let alvoRemoved = null;
  let novaLinha = 0;
  const registrar = (p) => {
    if (!mapa.has(p)) mapa.set(p, { added: [], removed: [] });
    return mapa.get(p);
  };
  for (const line of r.stdout.split('\n')) {
    if (line.startsWith('--- a/')) { alvoRemoved = registrar(line.slice(6)); continue; }
    if (line.startsWith('+++ b/')) { alvoAdded = registrar(line.slice(6)); novaLinha = 0; continue; }
    novaLinha = linhaHunk(alvoAdded, alvoRemoved, line, novaLinha);
  }
  return mapa;
}

/** Uma linha do hunk: @@ reposiciona; +/- alimenta added/removed do alvo corrente. */
function linhaHunk(alvoAdded, alvoRemoved, line, novaLinha) {
  if (line.startsWith('---') || line.startsWith('+++')) return novaLinha; // /dev/null (criação/deleção)
  if (line.startsWith('@@')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    return h ? Number(h[1]) : novaLinha;
  }
  if (line.startsWith('+') && alvoAdded != null) alvoAdded.added.push({ line: novaLinha++, text: line.slice(1) });
  else if (line.startsWith('-') && alvoRemoved != null) alvoRemoved.removed.push(line.slice(1));
  return novaLinha;
}

/** Entradas de `files` que estão em `only`; com `listaExplicita`, os caminhos de `only` sem alteração entram como modificados. */
function selecionados(files, only, listaExplicita) {
  const set = new Set(only);
  const alvo = files.filter((f) => set.has(f.path));
  if (!listaExplicita) return alvo;
  const presentes = new Set(files.map((f) => f.path));
  return [...alvo, ...only.filter((p) => !presentes.has(p)).map((p) => ({ path: p, status: 'M' }))];
}

/**
 * Monta as entradas avaliadas: texto antigo (na base), texto novo (disco) e linhas do diff.
 * `only` restringe a um conjunto de caminhos (ex.: arquivos tocados na sessão). Com `listaExplicita`,
 * caminho de `only` sem alteração também vira entrada (ex.: --pacote no CI): velho = novo, sem linhas de diff.
 */
export function collectEntries({ root = repoRoot(), base = 'HEAD', only, listaExplicita = false } = {}) {
  const baseSha = base === 'HEAD' ? headSha(root) : resolveRef(base, root);
  const files = changedFiles(root, baseSha ?? 'HEAD');
  const alvo = only ? selecionados(files, only, listaExplicita) : files;
  // 1 diff global (EG1) + 1 cat-file batch (EG3) em vez de 2 spawns por arquivo.
  const mapaDiff = diffGlobal(root, baseSha ?? 'HEAD');
  const precisamOld = alvo.filter((f) => f.status !== 'A');
  const olds = fileAtRevBatch(baseSha ?? 'HEAD', precisamOld.map((f) => f.oldPath ?? f.path), root);
  return alvo.map((f) => {
    const oldText = f.status === 'A' ? null : (olds.get(f.oldPath ?? f.path) ?? null);
    const newText = f.status === 'D' ? null : readWorking(f.path, root);
    const { added, removed } = mapaDiff.get(f.path) ?? diffTexts(oldText, newText);
    return { ...f, oldText, newText, added, removed };
  });
}

/** Tetos do hash sobre não rastreados: artefato acumulado não transforma o Stop em O(n·bytes) sem limite. */
export const UNTRACKED_MAX_ARQUIVOS = 500;
const UNTRACKED_MAX_BYTES = 8 * 1024 * 1024;

const foraDoHash = (p, state) => p.startsWith('quality/.state/') || p.startsWith(state) || /(^|\/)node_modules(\/|$)/.test(p);

/** Conteúdo dos não rastreados elegíveis (já em ordem), até o teto de bytes; acima dele só a marca `trunc`. */
function hashUntracked(h, arquivos, root) {
  let bytes = 0;
  for (const p of arquivos) {
    if (bytes >= UNTRACKED_MAX_BYTES) {
      h.update('\0trunc\0');
      return;
    }
    h.update(`\0${p}\0`);
    try {
      const buf = fs.readFileSync(path.join(root, p));
      bytes += buf.length;
      h.update(buf);
    } catch { /* removido no meio */ }
  }
}

/** O diff inteiro num arquivo temporário (stdout direto para o descritor: sem buffer em memória). null se o git não terminou. */
function diffEmArquivo(root, timeoutMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qdiffhash-'));
  const fd = fs.openSync(path.join(dir, 'diff'), 'w');
  let r;
  try {
    r = spawnSync('git', ['diff', 'HEAD', '--binary', '--no-color', '--no-ext-diff'], { cwd: root, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: timeoutMs });
  } finally {
    fs.closeSync(fd);
  }
  if (r.status !== 0 || r.error != null) {
    fs.rmSync(dir, { recursive: true, force: true });
    return null;
  }
  return dir;
}

/** Hasheia um arquivo em blocos de 256 KB: memória constante, qualquer que seja o tamanho. */
function hashDeArquivo(h, file) {
  const fd = fs.openSync(file, 'r');
  const bloco = Buffer.alloc(256 * 1024);
  try {
    for (;;) {
      const n = fs.readSync(fd, bloco, 0, bloco.length, null);
      if (n <= 0) break;
      h.update(n === bloco.length ? bloco : bloco.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Diff da árvore no hash. Abaixo do teto do `run()`, sai da memória como sempre (mesmo hash de antes).
 * Acima, o `run()` entrega só o começo — o Node mata o git —, e hash de diff pela metade nem é
 * estável nem é único: o corte muda de lugar entre leituras e árvores diferentes colidem. Então o
 * diff vai inteiro para um arquivo e é hasheado em blocos. Se nem o arquivo dá (git não terminou),
 * entra um valor que nenhuma outra leitura repete: com ele nenhuma evidência é gravada nem casa —
 * falha fechada SEM lançar, porque hook que lança exceção falha aberto.
 */
function hasheiaDiff(h, root) {
  const r = git(['diff', 'HEAD', '--binary', '--no-color', '--no-ext-diff'], root);
  if (!r.bufferExceeded) {
    h.update(r.stdout);
    return;
  }
  process.stderr.write('Aviso: o diff passa do teto do buffer do run(); hash lido do diff inteiro, em arquivo.\n');
  const dir = diffEmArquivo(root, 30_000);
  if (dir == null) {
    h.update(`\0diff-indisponivel:${randomUUID()}\0`);
    return;
  }
  try {
    hashDeArquivo(h, path.join(dir, 'diff'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Hash determinístico do estado atual: HEAD + diff da árvore + conteúdo dos não rastreados
 * (até UNTRACKED_MAX_ARQUIVOS arquivos e UNTRACKED_MAX_BYTES; acima do teto de arquivos entra a
 * marca `muitos:<total>`, então árvore maior nunca colide com árvore menor).
 */
export function worktreeHash(root = repoRoot()) {
  const h = createHash('sha256');
  h.update(headSha(root) ?? 'no-head');
  h.update('\0');
  hasheiaDiff(h, root);
  const state = `${toPosix(path.relative(root, stateDir()))}/`;
  const naoRastreados = untrackedFiles(root).filter((p) => !foraDoHash(p, state)).sort();
  if (naoRastreados.length > UNTRACKED_MAX_ARQUIVOS) h.update(`\0muitos:${naoRastreados.length}\0`);
  hashUntracked(h, naoRastreados.slice(0, UNTRACKED_MAX_ARQUIVOS), root);
  return h.digest('hex').slice(0, 32);
}
