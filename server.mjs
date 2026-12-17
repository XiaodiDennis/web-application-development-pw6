import express from 'express';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { openPlaces } from './db.mjs';

const app = express();
const port = Number(process.env.PORT || 3000);
const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
const dbFile = process.env.WAYMARK_DB || fileURLToPath(new URL('./data/places.sqlite', import.meta.url));
mkdirSync(dirname(dbFile), {recursive: true});
const places = openPlaces(dbFile);
app.use(express.json({limit: '16kb'}));

const advice = {
  saved: 'Choose a season and estimate how many days you need.',
  planned: 'Check your transport and accommodation dates.',
  visited: 'Update the stay length to match your trip.'
};

app.get('/api/health', (req, res) => res.json({status: 'ok'}));
app.get('/api/version', (req, res) => res.json({version: '2.0.0'}));

app.get('/api/info', (req, res) => {
  res.json({
    application: 'Waymark',
    runtime: 'Node.js',
    framework: 'Express',
    storage: 'SQLite',
    status: 'online'
  });
});

app.get('/api/stages/:status', (req, res) => {
  const status = req.params.status;
  if (!Object.hasOwn(advice, status)) {
    return res.status(404).json({error: 'Unknown travel stage.'});
  }
  res.json({status, advice: advice[status]});
});

app.param('id', (req, res, next, value) => {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({error: 'Use a positive integer for the place ID.'});
  }
  req.placeId = id;
  next();
});

// Both POST and PUT accept a complete record without its server-generated ID.
function validatePlace(req, res, next) {
  const body = req.body;
  const fields = ['name', 'country', 'days', 'status'];
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !fields.includes(key))) {
    return res.status(400).json({error: 'Send only name, country, days and status.'});
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const country = typeof body.country === 'string' ? body.country.trim() : '';
  const {days, status} = body;
  if (!validName(name, 80)) {
    return res.status(400).json({error: 'Enter a place name of 2–80 characters including a letter.'});
  }
  if (!validName(country, 60)) {
    return res.status(400).json({error: 'Enter a country of 2–60 characters including a letter.'});
  }
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    return res.status(400).json({error: 'Enter a whole number of days from 1 to 90.'});
  }
  if (typeof status !== 'string' || !Object.hasOwn(advice, status)) {
    return res.status(400).json({error: 'Choose saved, planned or visited.'});
  }
  req.place = {name, country, days, status};
  next();
}

function validName(text, max) {
  const length = [...text].length;
  return length >= 2 && length <= max && /\p{L}/u.test(text) && !/\p{Cc}/u.test(text);
}

function notFound(res) {
  return res.status(404).json({error: 'Place not found.'});
}

app.get('/api/places', (req, res) => res.json(places.list()));

app.get('/api/places/:id', (req, res) => {
  const place = places.find(req.placeId);
  if (!place) return notFound(res);
  res.json(place);
});

app.post('/api/places', validatePlace, (req, res) => {
  const place = places.create(req.place);
  res.location(`/api/places/${place.id}`).status(201).json(place);
});

app.put('/api/places/:id', validatePlace, (req, res) => {
  const place = places.update(req.placeId, req.place);
  if (!place) return notFound(res);
  res.json(place);
});

app.delete('/api/places/:id', (req, res) => {
  if (!places.remove(req.placeId)) return notFound(res);
  res.status(204).end();
});

// API errors are JSON; a missing static asset is a separate text response.
app.use('/api', (req, res) => res.status(404).json({error: 'Unknown API endpoint.'}));
app.use(express.static(publicDirectory));
app.use((req, res) => res.status(404).type('text').send('File not found.'));

app.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({error: 'The JSON body exceeds 16 KB.'});
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({error: 'Invalid JSON.'});
  }
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({error: 'Invalid request.'});
  }
  if (error.errcode === 2067) { // SQLITE_CONSTRAINT_UNIQUE
    return res.status(409).json({error: 'This place and country are already on your list.'});
  }
  console.error(error);
  res.status(500).json({error: 'Could not complete the request.'});
});

const server = app.listen(port, '127.0.0.1', error => {
  if (error) {
    console.error('Could not start Waymark:', error.message);
    places.close();
    process.exitCode = 1;
    return;
  }
  console.log(`Waymark: http://127.0.0.1:${server.address().port}`);
});
