import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bunTestCommand } from '../lib/runners/typescript.mjs';

test('bunTestCommand prefere o script "test"', () => {
  const cmd = bunTestCommand({ name: '@severin/shared', scripts: { test: 'bun test', 'test:unit': 'bun test ./unit' } });
  assert.deepEqual(cmd, { script: 'test', args: ['-F', '@severin/shared', 'test'] });
});

test('bunTestCommand cai para "test:unit" quando não há "test"', () => {
  const cmd = bunTestCommand({ name: '@severin/core', scripts: { 'test:unit': 'bun test ./unit' } });
  assert.deepEqual(cmd, { script: 'test:unit', args: ['-F', '@severin/core', 'test:unit'] });
});

test('bunTestCommand ignora script vazio e devolve null sem nenhum script', () => {
  assert.equal(bunTestCommand({ name: '@severin/x', scripts: { test: '   ' } }), null);
  assert.equal(bunTestCommand({ name: '@severin/x', scripts: {} }), null);
});

test('bunTestCommand devolve null sem nome ou sem scripts', () => {
  assert.equal(bunTestCommand({ scripts: { test: 'bun test' } }), null);
  assert.equal(bunTestCommand(null), null);
  assert.equal(bunTestCommand({ name: '@severin/x' }), null);
});

test('bunTestCommand: forma dos args casa com a convenção do repo (bun -F <pkg> <script>)', () => {
  const cmd = bunTestCommand({ name: '@severin/agents', scripts: { test: 'echo' } });
  assert.equal(cmd.args[0], '-F');
  assert.equal(cmd.args[1], '@severin/agents');
  assert.equal(cmd.args[2], 'test');
});
