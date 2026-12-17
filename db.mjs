import { DatabaseSync } from 'node:sqlite';

export function openPlaces(filename) {
  const db = new DatabaseSync(filename);
  // SQLite's built-in NOCASE comparison only folds ASCII letters.
  db.function('place_key', {deterministic: true}, text => text.toLowerCase().normalize('NFC'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS places (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
      country TEXT NOT NULL CHECK (length(trim(country)) BETWEEN 2 AND 60),
      days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 90),
      status TEXT NOT NULL CHECK (status IN ('saved', 'planned', 'visited'))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS unique_destination
      ON places (place_key(name), place_key(country));
  `);

  const list = db.prepare('SELECT * FROM places ORDER BY id');
  const find = db.prepare('SELECT * FROM places WHERE id = ?');
  const create = db.prepare(`
    INSERT INTO places (name, country, days, status) VALUES (?, ?, ?, ?) RETURNING *
  `);
  const update = db.prepare(`
    UPDATE places SET name = ?, country = ?, days = ?, status = ? WHERE id = ? RETURNING *
  `);
  const remove = db.prepare('DELETE FROM places WHERE id = ?');

  return {
    list: () => list.all(),
    find: id => find.get(id),
    create: place => create.get(place.name, place.country, place.days, place.status),
    update: (id, place) => update.get(place.name, place.country, place.days, place.status, id),
    remove: id => remove.run(id).changes > 0,
    close: () => db.close()
  };
}
