// Material do seed ANTIGO (instalações ≤ v1.1.1) que o núcleo não semeia mais: self-tests e assets
// sob os BASE_EXCLUDES do instalador. A limpeza do re-init compara o destino com a FONTE (a árvore
// do repo, quando o caminho existe no runtime) ou com o MANIFESTO publicado
// (quality/config/material-legado.json, regenerado por scripts/dev/material-legado.mjs) quando o
// init roda do pacote npm — que nega esses caminhos em `files`. Sem fonte confiável o caminho é
// pulado com aviso, NUNCA crasha: statSync sem guarda derrubava o init inteiro em hosts pré-v1.1.2
// (ENOENT) e o quality/semeadura.json não era gravado (JARBAS, 2026-12-21).
import fs from 'node:fs';
import path from 'node:path';

/** Lista recursiva de arquivos sob `raiz`, relativos a ela (ordem alfabética por diretório). */
export function listarDaFonte(raiz) {
  const out = [];
  const andar = (dir, rel) => {
    for (const nome of fs.readdirSync(dir)) {
      const cheio = path.join(dir, nome);
      const relCheio = rel ? `${rel}/${nome}` : nome;
      if (fs.statSync(cheio).isDirectory()) andar(cheio, relCheio);
      else out.push(relCheio);
    }
  };
  andar(raiz, '');
  return out;
}

/** Remove diretórios vazios de baixo para cima, sem nunca tocar `teto`. */
function limparVazias(raiz, teto) {
  if (!fs.existsSync(raiz) || !fs.statSync(raiz).isDirectory()) return;
  for (const nome of fs.readdirSync(raiz)) limparVazias(path.join(raiz, nome), teto);
  if (fs.readdirSync(raiz).length === 0 && path.resolve(raiz) !== path.resolve(teto)) fs.rmdirSync(raiz);
}

/** Manifesto publicado (caminho excluído → lista de arquivos); null quando ausente ou ilegível. */
function lerMaterialLegadoPublicado(src) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(src, 'quality', 'config', 'material-legado.json'), 'utf8'));
    return raw && typeof raw === 'object' && typeof raw.caminhos === 'object' && raw.caminhos ? raw.caminhos : null;
  } catch { return null; }
}

/** Arquivos do material legado de `ex` (relativos à raiz do destino): da FONTE quando o caminho
 *  existe no runtime (repo), senão do manifesto publicado (pacote). null = sem fonte confiável —
 *  quem chama avisa e pula, não remove às cegas (arquivo do dono no mesmo diretário fica). */
function materialLegadoDe(src, ex, publicado) {
  const fonte = path.join(src, ex);
  if (fs.existsSync(fonte)) {
    if (fs.statSync(fonte).isFile()) return [ex];
    return listarDaFonte(fonte).map((rel) => `${ex}/${rel}`);
  }
  const lista = publicado ? publicado[ex] : undefined;
  return Array.isArray(lista) ? lista : null;
}

/** Remove do destino o material legado dos `baseExcludes` (re-init): { removidos, semFonte }.
 *  Arquivo do dono sob os mesmos caminhos fica — só sai o que a fonte/manifesto conhece. */
export function removerMaterialLegado(dst, baseExcludes, src) {
  const publicado = lerMaterialLegadoPublicado(src);
  let removidos = 0;
  const semFonte = [];
  const pastas = [];
  for (const ex of baseExcludes) {
    const destino = path.join(dst, ex);
    if (!fs.existsSync(destino)) continue;
    const relativos = materialLegadoDe(src, ex, publicado);
    if (relativos === null) { semFonte.push(ex); continue; }
    for (const rel of relativos) {
      const alvo = path.join(dst, rel);
      if (fs.existsSync(alvo)) { fs.rmSync(alvo, { recursive: true, force: true }); removidos++; }
    }
    if (fs.existsSync(destino) && fs.statSync(destino).isDirectory()) pastas.push(destino);
  }
  for (const pasta of pastas) limparVazias(pasta, dst);
  return { removidos, semFonte };
}
