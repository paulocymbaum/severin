import { catalog, estadoCatalogo, t, statusLabel, tierLabel } from './messages.mjs';

/** Um resultado de gate. `key`/`params` referenciam o catálogo pt-BR. */
export function result(gate, status, key, params = {}) {
  return { gate, status, key, params, file: params.file ?? null, line: params.line ?? null };
}

/** ALERTA quando a admissão degradou o orçamento deste run (env do enforceLimits); null caso
 *  contrário. Nunca silêncio: o relatório diz que o ritmo foi reduzido, não o que foi verificado. */
export function resultadoRecursosCompartilhados() {
  if (process.env.QUALITY_DEGRADADO !== '1') return null;
  return result('ferramentas', 'warn', 'recursos.condividido', {
    modo: process.env.QUALITY_MODO ?? 'eco',
    segundos: Math.round(Number(process.env.QUALITY_ESPERADO_MS || 0) / 1000),
  });
}

export function counts(results) {
  const c = { pass: 0, fail: 0, warn: 0, skip: 0 };
  for (const r of results) c[r.status]++;
  return c;
}

const ORDER = { fail: 0, warn: 1, pass: 2, skip: 3 };

/** Localização do resultado: `arquivo:linha` (ou só `arquivo`); '' quando o gate não aponta arquivo. */
export function localDo(r) {
  if (!r.file) return '';
  return r.line != null ? `${r.file}:${r.line}` : String(r.file);
}

/** Texto do catálogo. Chave ausente é defeito do harness: fica visível na linha, sem derrubar os demais vereditos. */
function mensagemDe(r) {
  try {
    return t(r.key, r.params);
  } catch (erro) {
    return `Mensagem ausente no catálogo (${r.key}): ${erro.message}`;
  }
}

/**
 * Uma linha de veredito: `<ícone> <STATUS> [gate] arquivo:linha: mensagem`.
 * A localização vem na frente (o terminal do IDE transforma `arquivo:linha` em link) e o texto
 * do catálogo NÃO repete o caminho — quem sabe a linha repassa `line` em `params`.
 */
export function renderLine(r) {
  const label = statusLabel(r.status).padEnd(9);
  const local = localDo(r);
  return `${catalog.icon[r.status]} ${label} [${r.gate}] ${local ? `${local}: ` : ''}${mensagemDe(r)}`;
}

/** Linhas de texto; aprovações repetidas do mesmo gate são agregadas numa linha. */
export function renderResults(results, { aggregateAbove = 3 } = {}) {
  // Resolução LAZY do catálogo: um fluxo só-de-aprovados pode chegar aqui sem nenhum t() antes —
  // o acesso a `catalog` abaixo exige o catálogo resolvido (review iter-2: TypeError provado).
  estadoCatalogo();
  const sorted = [...results].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const lines = [];
  const passByGate = new Map();
  for (const r of sorted) {
    if (r.status === 'pass') {
      if (!passByGate.has(r.gate)) passByGate.set(r.gate, []);
      passByGate.get(r.gate).push(r);
    } else {
      lines.push(renderLine(r));
    }
  }
  for (const [gate, list] of passByGate) {
    const aggKey = `agg.${gate}`;
    if (list.length > aggregateAbove && typeof catalog[aggKey] === 'string') {
      lines.push(renderLine(result(gate, 'pass', aggKey, { count: list.length })));
    } else {
      for (const r of list) lines.push(renderLine(r));
    }
  }
  return lines;
}

export function summaryLine(tier, results) {
  const c = counts(results);
  if (results.length === 0) return t('summary.empty', { tier: tierLabel(tier) });
  const params = { tier: tierLabel(tier), passed: c.pass, failed: c.fail, warned: c.warn, skipped: c.skip };
  if (c.fail > 0) return t('summary.fail', params);
  // Escopo vazio não vira "todos os gates aprovados": nada foi medido e a linha final admite —
  // o alerta [escopo] já disse; aqui o fechamento não o contradiz (feedback H-8.4, 2026-12-21).
  if (results.some((r) => r.gate === 'escopo' && r.key === 'scope.empty')) return t('summary.pass.vazio', params);
  return t('summary.pass', params);
}

/** Reprovados agrupados por gate, do maior para o menor: `optional-chaining (52), tamanho (3)`. */
export function reprovadosPorGate(results) {
  const porGate = new Map();
  for (const r of results) {
    if (r.status === 'fail') porGate.set(r.gate, (porGate.get(r.gate) ?? 0) + 1);
  }
  return [...porGate]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([gate, n]) => `${gate} (${n})`)
    .join(', ');
}

/** Relatório do nível: cabeçalho, vereditos e fechamento — com reprovação, diz quantos por gate e como rodar de novo. */
export function renderReport(tier, results, extraHeader = []) {
  const fechamento = [summaryLine(tier, results)];
  if (counts(results).fail > 0) {
    // O comando usa o id do nível (rapido), não o rótulo ("rápido"): copiar e colar precisa funcionar.
    fechamento.push(t('summary.byGate', { lista: reprovadosPorGate(results) }), t('summary.rerun', { tier }));
  }
  return [...extraHeader, ...renderResults(results), '', ...fechamento].join('\n');
}
