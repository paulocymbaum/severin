import { test } from 'node:test';
import assert from 'node:assert/strict';
import { julgaLote } from '../lib/gates/duplicacao.mjs';
import { lizardBatch } from '../lib/tools.mjs';
import { languageOf } from '../lib/layers.mjs';

// Corpo idêntico em dois arquivos: par de clones (kind 'clone') para o ratchet.
const CORPO = `export function probeAlpha(items: string[]): number {
  let total = 0;
  for (const item of items) {
    if (item.length > 2) {
      total += item.length;
    } else {
      total += 1;
    }
  }
  return total;
}
`;
const SEM_CLONE = `export const probeConst = 1;
`;
const ARQS = [
  { path: 'probe-a.ts', text: CORPO },
  { path: 'probe-b.ts', text: CORPO },
];

function veredito(textoHeadFn) {
  const medidas = lizardBatch(ARQS, languageOf);
  assert.ok(medidas, 'lizard deve medir os arquivos de prova');
  const vivos = ARQS.map((t) => ({ path: t.path, newText: t.text }));
  return julgaLote(vivos, medidas, textoHeadFn);
}

test('clone NOVO no diff reprova mesmo com HEAD sem o par', () => {
  const out = veredito(() => SEM_CLONE);
  assert.ok(out.some((r) => r.status === 'fail' && r.key === 'duplicacao.cloneCorpo'), 'clone novo deve reprovar');
  assert.ok(!out.some((r) => r.key === 'duplicacao.legadoCarregado'), 'nada é legado quando o HEAD não tinha o clone');
});

test('clone JÁ existente no HEAD é abatido (warn de legado, sem fail)', () => {
  const out = veredito((p) => (p === 'probe-a.ts' || p === 'probe-b.ts' ? CORPO : null));
  assert.ok(!out.some((r) => r.status === 'fail' && r.key === 'duplicacao.cloneCorpo'), 'clone carregado não pode reprovar');
  assert.ok(out.some((r) => r.key === 'duplicacao.legadoCarregado'), 'abate transparente exige aviso');
});

test('clone em arquivo NOVO (HEAD null) reprova — falha aberta, nada é abatido', () => {
  const out = veredito(() => null);
  assert.ok(out.some((r) => r.status === 'fail' && r.key === 'duplicacao.cloneCorpo'), 'sem HEAD não há abate');
  assert.ok(!out.some((r) => r.key === 'duplicacao.legadoCarregado'), 'sem HEAD não há aviso de legado');
});

test('par incompleto no HEAD (só um lado existia) não abate o clone', () => {
  const out = veredito((p) => (p === 'probe-a.ts' ? CORPO : null));
  assert.ok(out.some((r) => r.status === 'fail' && r.key === 'duplicacao.cloneCorpo'), 'par incompleto no HEAD = clone novo');
});
