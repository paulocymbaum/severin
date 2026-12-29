// Índice dos gates poka-yoke (G10–G35) e composição por tier.
// rápido: G10–G20 (código) · rotina: G21–G25 + G31/G32/G34/G35 · completo: G26–G30 + G33.
import { ativaRegistro } from './_engine.mjs';
import { pokayokeCodigoGates } from './codigo.mjs';
import { pokayokeConfigGates } from './config.mjs';
import { g31AuditProd, g32EnginePin, g33ArtifactClean } from './deps.mjs';
import { g34AuthzNegative, g35RulesNegative } from './negativo.mjs';
import { pokayokeSmokeGates } from './smoke.mjs';

// Wiring real ⇒ o baseline MEDIDA grava em quality/.state/pokayoke/<gate>.json (R9).
ativaRegistro(true);

/** Tier rápido: gates de código sobre cada entrada viva do diff. */
export function pokayokeFastGates(live) {
  const out = [];
  for (const e of live) out.push(...pokayokeCodigoGates(e));
  return out;
}

/** Tier rotina: config-lint + deps/artefato + teste negativo estrito sobre as entradas.
 *  `opts` (cfg de teste, hoje, runners injetados) segue para TODOS os gates — sem ele o perfil
 *  do host nunca seria consultado e `pokayoke.block` não valeria para os gates de configuração. */
export function pokayokeRotinaGates(entries, opts) {
  const o = opts || {};
  const out = [];
  for (const e of entries) out.push(...pokayokeConfigGates(e, o));
  out.push(...g31AuditProd(entries, o));
  out.push(...g32EnginePin(entries, o));
  out.push(...g34AuthzNegative(entries, o));
  out.push(...g35RulesNegative(entries, o));
  return out;
}

/** Tier completo: smoke HTTP (assíncrono) + artefato de build limpo. */
export async function pokayokeCompletoGates(entries, opts) {
  const o = opts || {};
  const out = [];
  out.push(...(await pokayokeSmokeGates(entries, o)));
  out.push(...g33ArtifactClean(entries, o));
  return out;
}
