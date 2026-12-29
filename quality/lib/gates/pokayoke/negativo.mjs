// Gates poka-yoke de TESTE NEGATIVO ESTRITO (G34–G35 — fase 5, tier rotina).
// G34: handler de mutação novo sem teste negativo associado (convenção de nome do perfil);
// G35: regra nova de Firestore sem arquivo de testes de rules. Config ausente = skip "na".
import fs from 'node:fs';
import path from 'node:path';
import { matchAny } from '../../glob.mjs';
import { listarArquivos, repoRoot } from '../../util.mjs';
import { foraDeEscopoComum, julga, pokayokeCfg } from './_engine.mjs';

const foraDeEscopo = foraDeEscopoComum;

const MUTACAO = /\b(?:post|put|patch|delete)\b|\.(?:post|put|patch|delete)\s*\(|@(?:Post|Put|Delete|Patch)Mapping|MapPost\s*\(|@app\.(?:post|put|delete)/i;

/** Convenção de nome (candidatos de teste negativo para o handler `p`): extensão preservada. */
function candidatosNegativos(p) {
  const m = /\.([a-z]+)$/i.exec(p);
  const ext = m ? `.${m[1]}` : '';
  const base = m ? p.slice(0, p.length - ext.length) : p;
  return [`${base}.negative.test${ext}`, `${base}.negative.spec${ext}`, `${base}.negative${ext}`];
}

/** Teste negativo do handler em qualquer pasta de testes (caminhada única do núcleo; pastas pesadas
 *  e material do harness — quality/examples, quality/reports — fora). */
const PULADOS_SCAN = /(node_modules|\.git|dist|build)/;
const PASTAS_DE_TESTE = ['test', 'tests'];

function temTesteNegativoNoRepo(alvoNegativo, fsLike) {
  const nomeAlvo = `${alvoNegativo}.negative`;
  return PASTAS_DE_TESTE.some((pasta) => {
    const raiz = path.join(repoRoot(), pasta);
    if (!fsLike.existsSync(raiz)) return false;
    return listarArquivos(raiz, { fs: fsLike, pularNomes: PULADOS_SCAN, pularCaminhos: ['quality/examples', 'quality/reports'] })
      .some((rel) => path.basename(rel).includes(nomeAlvo));
  });
}

/** Hit de handler de mutação sem teste negativo associado (candidatos por convenção de nome). */
function entradaSemNegativo(e, authz, exists) {
  if (!matchAny(e.path, authz.handlerGlobs)) return null;
  if (!MUTACAO.test(e.newText || '')) return null;
  if (candidatosNegativos(e.path).some(exists)) return null;
  return { file: e.path, line: 1, pattern: 'handler de mutação sem teste negativo associado' };
}

export function g34AuthzNegative(entries, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  const authz = cfg.authz || {};
  const vivas = entries.filter((e) => !foraDeEscopo(e));
  if (!vivas.length) return [];
  // Host sem convenção declarada = não auditado (linha explícita — nunca silêncio).
  if (!Array.isArray(authz.handlerGlobs) || !authz.handlerGlobs.length) {
    return julga({ gate: 'pokayoke-g34', hits: [], cfg, na: 'convenção de teste negativo não declarada no perfil (pokayoke.authz.handlerGlobs)' });
  }
  const exists = o.exists || ((p) => fs.existsSync(path.join(repoRoot(), p)));
  const fsLike = o.fs || fs;
  const hits = [];
  for (const e of vivas) {
    const hit = hitDeAuthz(e, authz, exists, fsLike);
    if (hit) hits.push(hit);
  }
  return julga({ gate: 'pokayoke-g34', hits, pattern: 'handler de mutação sem teste negativo', cfg });
}

/** Hit de handler de mutação: sibling ausente + (scanRepo ≠ false) sem teste no tree. */
function hitDeAuthz(e, authz, exists, fsLike) {
  const hit = entradaSemNegativo(e, authz, exists);
  if (!hit) return null;
  if (authz.scanRepo !== false) {
    const alvo = path.basename(e.path).replace(/\.[^.]+$/, '');
    if (temTesteNegativoNoRepo(alvo, fsLike)) return null;
  }
  return hit;
}

/** Hit de regra nova de Firestore sem arquivo de testes de rules (config/exists injetáveis). */
function hitDeRegras(e, cfg, exists) {
  const novos = (String(e.newText).match(/^\s*match\b/gm) || []).length;
  const velhos = e.oldText ? (String(e.oldText).match(/^\s*match\b/gm) || []).length : 0;
  if (novos <= velhos) return null;
  const alvo = cfg.rulesTest;
  if (!alvo) return { file: e.path, line: 1, pattern: 'regra nova sem testes de rules configurados (pokayoke.rulesTest)' };
  if (!exists(alvo)) return { file: e.path, line: 1, pattern: `arquivo de testes de rules ausente (${alvo})` };
  return null;
}

export function g35RulesNegative(entries, opts) {
  const o = opts || {};
  const cfg = pokayokeCfg(o.cfg);
  const exists = o.exists || ((p) => fs.existsSync(path.join(repoRoot(), p)));
  const alvo = entries.filter((e) => !foraDeEscopo(e) && e.path.endsWith('firestore.rules'));
  if (!alvo.length) return [];
  const hits = [];
  for (const e of alvo) {
    const hit = hitDeRegras(e, cfg, exists);
    if (hit) hits.push(hit);
  }
  return julga({ gate: 'pokayoke-g35', hits, pattern: 'regra nova sem teste de rules', cfg });
}
