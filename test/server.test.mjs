import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'waymark-'));
const filename = join(dir, 'data', 'places.sqlite');
let child;
let origin;

async function start() {
  child = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: {...process.env, PORT: '0', WAYMARK_DB: filename},
    stdio: ['ignore', 'pipe', 'inherit']
  });
  for await (const chunk of child.stdout) {
    const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
    if (match) {
      origin = match[0];
      return;
    }
  }
  throw new Error('Server exited before listening.');
}

async function stop() {
  if (child.kill()) await once(child, 'exit');
}

before(start);
after(async () => {
  await stop();
  rmSync(dir, {recursive: true, force: true});
});

async function api(path, status = 200, method = 'GET', data) {
  const response = await fetch(origin + path, {
    method,
    headers: data === undefined ? {} : {'Content-Type': 'application/json'},
    body: typeof data === 'string' ? data : JSON.stringify(data)
  });
  assert.equal(response.status, status, method + ' ' + path);
  if (status === 204) {
    assert.equal(await response.text(), '');
    return;
  }
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const body = await response.json();
  if (status >= 400) assert.ok(body.error);
  if (status === 201) {
    assert.ok(Number.isSafeInteger(body.id) && body.id > 0);
    assert.equal(response.headers.get('location'), '/api/places/' + body.id);
  }
  return body;
}

test('health check', async () => {
  assert.deepEqual(await api('/api/health'), {status: 'ok'});
});

test('metadata describes the running service and database', async () => {
  assert.deepEqual(await api('/api/info'), {
    application: 'Waymark', runtime: 'Node.js', framework: 'Express',
    storage: 'SQLite', status: 'online'
  });
});

test('version matches package.json', async () => {
  assert.deepEqual(await api('/api/version'), {version: '2.0.0'});
});

test('each supported travel stage has its own advice', async () => {
  const texts = new Set();
  for (const status of ['saved', 'planned', 'visited']) {
    const stage = await api('/api/stages/' + status);
    assert.equal(stage.status, status);
    assert.ok(stage.advice);
    texts.add(stage.advice);
  }
  assert.equal(texts.size, 3);
});

test('unknown stages and routes return JSON errors', async () => {
  await api('/api/stages/unknown', 404);
  await api('/api/stages/constructor', 404);
  await api('/api/missing', 404);
});

test('missing files and project sources are not served', async () => {
  for (const path of ['/missing.css', '/server.mjs', '/package.json', '/data/places.sqlite', '/db.mjs']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /^text\/plain/);
    assert.equal(await response.text(), 'File not found.');
  }
});

const collection = '/api/places';
const sample = {name: 'Porto', country: 'Portugal', days: 3, status: 'saved'};

test('create, list, read, update and delete including Location and empty 204', async () => {
  assert.deepEqual(await api(collection), []);
  const place = await api(collection, 201, 'POST', {...sample, name: '  Porto ', country: ' Portugal '});
  const path = collection + '/' + place.id;
  assert.deepEqual(place, {id: place.id, ...sample});
  assert.deepEqual(await api(collection), [place]);
  assert.deepEqual(await api(path), place);
  const changed = {...sample, days: 5, status: 'planned'};
  assert.deepEqual(await api(path, 200, 'PUT', changed), {id: place.id, ...changed});
  await api(path, 204, 'DELETE');
  await api(path, 404);
  await api(path, 404, 'DELETE');
  await api(path, 404, 'PUT', sample);
});

test('invalid IDs differ from missing records', async () => {
  for (const id of ['0', '-1', 'abc', '1.1', '1e2', '9007199254740992']) {
    await api(collection + '/' + id, 400);
  }
  await api(collection + '/99999', 404);
});

test('reject invalid fields, client IDs, additional keys and partial updates', async () => {
  const place = await api(collection, 201, 'POST', sample);
  const path = collection + '/' + place.id;
  for (const change of [
    {days: '2'}, {days: 2.5}, {days: 0}, {days: 91}, {days: null}, {name: '  '}, {name: '123'},
    {country: '99'}, {name: 'a'.repeat(81)}, {country: 'b'.repeat(61)}, {name: 'X'},
    {country: 'Q'}, {country: ['UK']}, {status: 'waiting'}, {status: ['saved']},
    {status: {toString: 'visited'}}, {id: 100}, {extra: 'value'}
  ]) {
    await api(collection, 400, 'POST', {...sample, ...change});
  }
  await api(path, 400, 'PUT', {status: 'visited'});
  assert.deepEqual(await api(collection), [place]);
  await api(path, 204, 'DELETE');
});

test('reject duplicates on create and edit without changing either place', async () => {
  const porto = await api(collection, 201, 'POST', sample);
  const lisbon = await api(collection, 201, 'POST', {...sample, name: 'Lisbon'});
  const same = {...sample, name: ' PORTO ', country: 'portugal'};
  await api(collection, 409, 'POST', same);
  await api(collection + '/' + lisbon.id, 409, 'PUT', same);
  assert.deepEqual(await api(collection), [porto, lisbon]);
  for (const place of [porto, lisbon]) await api(collection + '/' + place.id, 204, 'DELETE');
});

test('malformed or absent JSON returns 400; oversized body returns 413', async () => {
  await api(collection, 400, 'POST', '{"days":');
  await api(collection, 400, 'POST');
  await api(collection, 400, 'POST', []);
  await api(collection, 413, 'POST', {...sample, name: 'a'.repeat(16384)});
});

test('an update survives a Node process restart and deletion persists too', async () => {
  const place = await api(collection, 201, 'POST', sample);
  const path = collection + '/' + place.id;
  const updated = await api(path, 200, 'PUT', {...sample, status: 'visited', days: 4});
  await stop();
  await start();
  assert.deepEqual(await api(path), updated);
  await api(path, 204, 'DELETE');
  await stop();
  await start();
  assert.deepEqual(await api(collection), []);
});

test('Express serves the travel wishlist and local discovery sample from public/', async () => {
  for (const [path, contentType] of [
    ['/', 'text/html'], ['/styles.css', 'text/css'], ['/script.js', 'javascript']
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    assert.ok(response.headers.get('content-type').includes(contentType));
    const text = await response.text();
    assert.ok(text.trim());
    if (path === '/') assert.match(text, /Waymark/i);
  }
  const sample = await api('/sample-places.json');
  assert.ok(sample.results.some(place => place.name === 'Porto'));
});
