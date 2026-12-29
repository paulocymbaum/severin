// Validação do bloco `pokayoke` do perfil (gates G10–G35 — docs/pokayoke-gates.md): cada campo
// tem forma fixa e config errada reprova AQUI, nunca silenciosamente dentro do gate (uma regex
// que não compila, uma lista onde se esperava string, uma versão mínima ilegível). Separado de
// profile.mjs para o schema do perfil não crescer com o dos gates.
/** Bloco `pokayoke` (gates G10–G35 — docs/pokayoke-gates.md): block/allow/safe/smoke/deps/engines/
 *  artifact/authz/rulesTest. Ausente ou {} é válido; presente, cada campo tem forma fixa — config
 *  errada reprova aqui, nunca silenciosamente no gate. */
const GATE_POKAYOKE = /^pokayoke-g(1[0-9]|2[0-9]|3[0-5])$/;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const formaDe = {
  block: 'lista de ids pokayoke-gNN',
  allow: 'lista de { gate, motivo, ate?: AAAA-MM-DD, globs?: [] }',
  safe: 'objeto { pokayoke-gNN: [regex] }',
  smoke: 'objeto { baseUrl, rotas?, erro?, redirect?: { rota, param, allowlist? }, fetchEndpoints?, authExplicita? }',
  deps: 'objeto { ignore?: [{ id, motivo, ate: AAAA-MM-DD }] }',
  engines: 'objeto { engine: versão mínima }',
  artifact: 'objeto { dist }',
  authz: 'objeto { handlerGlobs: [], scanRepo? }',
  rulesTest: 'string (caminho do arquivo de testes de rules)',
};

/** Campos do bloco `pokayoke` (chaves de `formaDe`): o auxiliar de teste cobre todos para isolá-los do perfil. */
export const CAMPOS_POKAYOKE = Object.keys(formaDe);

export function errosDePokayoke(raw) {
  const p = raw.pokayoke;
  if (p == null) return [];
  const erros = errosDeChaves(p);
  erros.push(...errosDeBlock(p.block));
  if (p.allow != null) erros.push(...errosDeAllow(p.allow));
  erros.push(...errosDeSafe(p.safe));
  if (p.rulesTest != null && typeof p.rulesTest !== 'string') erros.push(`pokayoke.rulesTest deve ser ${formaDe.rulesTest}`);
  erros.push(...errosDeSubobjetos(p));
  return erros;
}

/** Campos desconhecidos do bloco: cada um vira erro com a lista dos válidos. */
function errosDeChaves(p) {
  return Object.keys(p).filter((chave) => !(chave in formaDe))
    .map((chave) => `pokayoke.${chave} desconhecido — campos: ${Object.keys(formaDe).join(', ')}`);
}

/** block: lista de ids pokayoke-gNN. */
function errosDeBlock(block) {
  const invalido = block != null && (!Array.isArray(block) || block.some((g) => !GATE_POKAYOKE.test(String(g))));
  return invalido ? [`pokayoke.block deve ser ${formaDe.block}`] : [];
}

function regexValida(re) {
  if (typeof re !== 'string') return false;
  try { new RegExp(re); return true; } catch { return false; }
}

/** safe: objeto { pokayoke-gNN: [regex] } — chave é id de gate e cada regex compila: uma regex
 *  inválida só explodiria dentro do gate (R5), e chave sem o prefixo (`g22`) nunca casaria. */
function errosDeSafe(safe) {
  if (safe == null) return [];
  const naoObjeto = typeof safe !== 'object' || Array.isArray(safe);
  if (naoObjeto) return [`pokayoke.safe deve ser ${formaDe.safe}`];
  const erros = [];
  for (const [gate, lista] of Object.entries(safe)) {
    if (!GATE_POKAYOKE.test(gate)) erros.push(`pokayoke.safe: chave "${gate}" deve ser um id de gate (pokayoke-gNN)`);
    if (!Array.isArray(lista)) { erros.push(`pokayoke.safe deve ser ${formaDe.safe}`); continue; }
    for (const re of lista) {
      if (!regexValida(re)) erros.push(`pokayoke.safe.${gate}: regex inválida ${JSON.stringify(re)}`);
    }
  }
  return erros;
}

/** deps.ignore: cada isenção de advisory precisa de id (≥ 3 caracteres), motivo e prazo — é a R3
 *  aplicada a vulnerabilidade: isentar sem motivo/prazo (ou com id vazio, que casaria tudo)
 *  desligaria o G31 — que pode estar em BLOCK — em silêncio. */
function errosDeDepsIgnore(deps) {
  if (deps == null || deps.ignore == null) return [];
  if (!Array.isArray(deps.ignore)) return ['pokayoke.deps.ignore deve ser lista de { id, motivo, ate }'];
  const invalida = deps.ignore.find((ig) => ig == null || typeof ig !== 'object'
    || typeof ig.id !== 'string' || ig.id.trim().length < 3
    || typeof ig.motivo !== 'string' || !ig.motivo.trim()
    || !DATA_ISO.test(String(ig.ate)));
  return invalida ? ['pokayoke.deps.ignore: cada isenção precisa de { id (≥ 3 caracteres), motivo, ate: AAAA-MM-DD }'] : [];
}

const listaDeStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0);

/** engines: cada mínimo em x.y.z — "v17.6" ou número nunca compararia e o G32 (BLOCK) ficava mudo. */
function errosDeEngines(engines) {
  if (engines == null) return [];
  return Object.entries(engines).filter(([, min]) => !/^\d+(\.\d+)*$/.test(String(min)))
    .map(([engine, min]) => `pokayoke.engines.${engine}: versão mínima fora de x.y.z (${JSON.stringify(min)})`);
}

/** smoke: baseUrl é URL http(s); listas são listas de strings; redirect tem rota e param. */
function errosDeSmoke(smoke) {
  if (smoke == null) return [];
  const erros = [];
  if (!ehUrlHttp(smoke.baseUrl)) erros.push(`pokayoke.smoke.baseUrl deve ser URL http(s): ${JSON.stringify(smoke.baseUrl)}`);
  for (const campo of ['rotas', 'fetchEndpoints']) {
    if (smoke[campo] != null && !listaDeStrings(smoke[campo])) erros.push(`pokayoke.smoke.${campo} deve ser lista de strings`);
  }
  erros.push(...errosDeEscalares(smoke));
  erros.push(...errosDeRedirect(smoke.redirect));
  return erros;
}

const ehUrlHttp = (v) => typeof v === 'string' && /^https?:\/\//.test(v);

const ESCALARES_DE_SMOKE = { erro: ['string', 'string'], authExplicita: ['boolean', 'booleano'] };

function errosDeEscalares(smoke) {
  return Object.entries(ESCALARES_DE_SMOKE).filter(([c, [tipo]]) => smoke[c] != null && typeof smoke[c] !== tipo)
    .map(([c, [, nome]]) => `pokayoke.smoke.${c} deve ser ${nome}`);
}

function errosDeRedirect(r) {
  if (r == null) return [];
  if (typeof r !== 'object' || typeof r.rota !== 'string' || typeof r.param !== 'string') return ['pokayoke.smoke.redirect deve ser { rota, param, allowlist? }'];
  return r.allowlist != null && !listaDeStrings(r.allowlist) ? ['pokayoke.smoke.redirect.allowlist deve ser lista de hosts'] : [];
}

/** authz: handlerGlobs é lista de globs (string solta fazia o G34 lançar dentro do runTier). */
function errosDeAuthz(authz) {
  if (authz == null) return [];
  const erros = [];
  if (authz.handlerGlobs != null && !listaDeStrings(authz.handlerGlobs)) erros.push('pokayoke.authz.handlerGlobs deve ser lista de globs (ex.: ["routes/**"])');
  if (authz.scanRepo != null && typeof authz.scanRepo !== 'boolean') erros.push('pokayoke.authz.scanRepo deve ser booleano');
  return erros;
}

const errosDeArtifact = (artifact) => (artifact == null ? [] : typeof artifact.dist === 'string' && artifact.dist.trim() ? [] : ['pokayoke.artifact.dist deve ser o caminho do artefato (ex.: "dist")']);

/** engines/smoke/deps/artifact/authz: objeto (não lista, não escalar) e com a forma de cada campo. */
function errosDeSubobjetos(p) {
  const erros = [];
  for (const nome of ['engines', 'smoke', 'deps', 'artifact', 'authz']) {
    const v = p[nome];
    if (v == null) continue;
    if (typeof v !== 'object' || Array.isArray(v)) { erros.push(`pokayoke.${nome} deve ser ${formaDe[nome]}`); continue; }
    erros.push(...ERROS_POR_SUBOBJETO[nome](v));
  }
  return erros;
}

const ERROS_POR_SUBOBJETO = { engines: errosDeEngines, smoke: errosDeSmoke, deps: errosDeDepsIgnore, artifact: errosDeArtifact, authz: errosDeAuthz };

function excecaoValida(a) {
  if (a == null || typeof a !== 'object') return false;
  if (!GATE_POKAYOKE.test(String(a.gate)) || typeof a.motivo !== 'string' || !a.motivo) return false;
  if (a.ate != null && !DATA_ISO.test(String(a.ate))) return false;
  return a.globs == null || Array.isArray(a.globs);
}

function errosDeAllow(lista) {
  if (!Array.isArray(lista)) return [`pokayoke.allow deve ser ${formaDe.allow}`];
  return lista.every(excecaoValida) ? [] : [`pokayoke.allow: cada exceção precisa de { gate, motivo, ate?: AAAA-MM-DD, globs?: [] }`];
}
