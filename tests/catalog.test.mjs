import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

test('у каждого модуля есть согласованные описание и реализация с уникальным id', () => {
  const folders = ['confluence', 'jira'].flatMap((platform) => fs.readdirSync('src/features/' + platform)
    .map((name) => ({ platform, name })));
  const ids = new Set();
  for (const folder of folders) {
    const directory = path.join('src/features', folder.platform, folder.name);
    for (const file of ['definition.ts', 'index.ts']) {
      assert.ok(fs.existsSync(path.join(directory, file)), `${directory}: отсутствует ${file}`);
    }
    const definition = loadTs(path.join(directory, 'definition.ts')).default;
    const feature = loadTs(path.join(directory, 'index.ts')).default;
    assert.equal(typeof definition.id, 'string', `${directory}: id должен быть строкой`);
    assert.ok(definition.id.trim(), `${directory}: пустой id`);
    assert.equal(definition.platform, folder.platform);
    assert.equal(feature.platform, definition.platform);
    assert.equal(feature.id, definition.id, `${directory}: id описания и реализации различаются`);
    assert.equal(ids.has(definition.id), false, `${directory}: повторный id ${definition.id}`);
    ids.add(definition.id);
  }
});
