import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPlaces } from '../db.mjs';

const place = {name: "L'Aquila", country: 'Italy', days: 4, status: 'saved'};

test('parameters preserve apostrophes and deleting a place does not recycle its ID', t => {
  const db = openPlaces(':memory:');
  t.after(() => db.close());
  const saved = db.create(place);
  assert.equal(db.find(saved.id).name, "L'Aquila");
  assert.ok(db.remove(saved.id));
  assert.equal(db.find(saved.id), undefined);
  assert.ok(db.create(place).id > saved.id);
});

test('SQLite rejects invalid fields even without Express validation', t => {
  const db = openPlaces(':memory:');
  t.after(() => db.close());
  for (const invalid of [{days: 91}, {days: 2.5}, {status: 'other'}, {name: 'X'}, {country: ''}]) {
    assert.throws(() => db.create({...place, ...invalid}));
  }
  assert.deepEqual(db.list(), []);
});

test('Unicode case and equivalent spellings share a key within one country', t => {
  const db = openPlaces(':memory:');
  t.after(() => db.close());
  db.create({...place, name: 'Łódź', country: 'Poland'});
  const otherCase = 'ŁÓDŹ'.normalize('NFD');
  assert.throws(() => db.create({...place, name: otherCase, country: 'POLAND'}), /UNIQUE/);
  db.create({...place, name: 'Victoria', country: 'Canada'});
  db.create({...place, name: 'Victoria', country: 'Seychelles'});
  assert.equal(db.list().length, 3);
});
