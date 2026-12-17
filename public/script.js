const filters = document.querySelectorAll('[data-filter]');
const list = document.querySelector('#places');
const compact = document.querySelector('#compact');
const nameInput = document.querySelector('#name');
const preview = document.querySelector('#preview');

function setActiveFilter(value) {
  for (const button of filters) {
    const active = button.dataset.filter === value;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  applyFilter(value);
}

for (const button of filters) {
  button.addEventListener('click', () => setActiveFilter(button.dataset.filter));
}

function updatePreview() {
  preview.textContent = nameInput.value.trim() || 'Untitled place';
}
nameInput.addEventListener('input', updatePreview);

compact.addEventListener('click', () => {
  const active = list.classList.toggle('compact');
  compact.setAttribute('aria-pressed', String(active));
  compact.textContent = active ? 'Roomy view' : 'Compact view';
});

const form = document.querySelector('#place-form');
const message = document.querySelector('#message');
const cancel = document.querySelector('#cancel');
const stages = { saved: 'Saved', planned: 'Planned', visited: 'Visited' };
let places = [];
let editingId = null;
let filter = 'all';
let busy = false;
let loaded = false;

function notify(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}

function validName(value, max) {
  return typeof value === 'string' && [...value].length >= 2 && [...value].length <= max
    && /\p{L}/u.test(value) && !/\p{Cc}/u.test(value);
}

function validate({name, country, days, status}) {
  if (!validName(name, 80)) return 'Enter a place name of 2–80 characters including a letter.';
  if (!validName(country, 60)) return 'Enter a country of 2–60 characters including a letter.';
  if (!Number.isInteger(days) || days < 1 || days > 90) return 'Enter a whole number of days from 1 to 90.';
  if (!Object.hasOwn(stages, status)) return 'Choose a travel stage.';
  const key = value => value.toLowerCase().normalize('NFC');
  const duplicate = places.some(p => p.id !== editingId
    && key(p.name) === key(name) && key(p.country) === key(country));
  if (duplicate) return 'This place and country are already on your list.';
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function createCard(place) {
  const card = element('article', '', 'item-card');
  card.dataset.id = place.id;
  card.dataset.status = place.status;
  card.classList.toggle('is-selected', place.id === editingId);
  const title = element('div', '', 'place');
  const details = element('div');
  const stay = place.days === 1 ? '1 day' : place.days + ' days';
  details.append(element('h3', place.name), element('p', place.country + ' · ' + stay));
  title.append(details);
  const actions = element('div', '', 'actions');
  for (const action of ['Edit', 'Delete']) {
    const button = element('button', action, action.toLowerCase());
    button.type = 'button';
    button.dataset.action = action;
    button.setAttribute('aria-label', action + ' ' + place.name);
    button.disabled = busy || !loaded;
    actions.append(button);
  }
  card.append(title, element('span', stages[place.status], 'badge'), actions);
  return card;
}

function renderPlaces() {
  const matches = places.filter(place => filter === 'all' || filter === place.status);
  const days = matches.reduce((total, place) => total + place.days, 0);
  const summary = document.querySelector('#summary');
  summary.textContent = loaded
    ? matches.length + (matches.length === 1 ? ' place' : ' places') + ' · ' + days + (days === 1 ? ' day' : ' days')
    : 'Unavailable';
  list.replaceChildren(...matches.map(createCard));
  if (!loaded) list.replaceChildren(element('p', 'Destinations could not be loaded.', 'empty'));
  else if (!matches.length) {
    list.append(element('p', places.length ? 'No places in this stage.' : 'Your wishlist is empty.', 'empty'));
  }
}

function applyFilter(value) {
  filter = value;
  renderPlaces();
}

function setForm(place = null) {
  form.reset();
  editingId = place?.id ?? null;
  document.querySelector('#form-title').textContent = place ? 'Edit destination' : 'Add destination';
  document.querySelector('#save').textContent = place ? 'Save changes' : 'Add place';
  cancel.hidden = !place;
  if (place) {
    for (const key of ['name', 'country', 'days', 'status']) form.elements[key].value = place[key];
  }
  updatePreview();
  showAdvice();
  notify('');
  renderPlaces();
}

cancel.addEventListener('click', () => setForm());

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !loaded) return;
  const data = new FormData(form);
  const draft = {
    name: data.get('name').trim(),
    country: data.get('country').trim(),
    days: Number(data.get('days')),
    status: data.get('status')
  };
  const error = validate(draft);
  if (error) return notify(error, true);
  const action = editingId === null ? 'create' : 'update';
  if (await commit(action, draft, editingId)) {
    setForm();
    setActiveFilter('all');
    notify(draft.name + (action === 'create' ? ' added.' : ' updated.'));
  }
});

list.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || busy || !loaded) return;
  const id = button.closest('article').dataset.id;
  const place = places.find(item => String(item.id) === id);
  if (!place) return;
  if (button.dataset.action === 'Edit') {
    setForm(place);
    nameInput.focus();
  } else if (confirm('Remove ' + place.name + ', ' + place.country + ' from your wishlist?')) {
    if (await commit('delete', null, place.id)) {
      if (editingId === place.id) setForm();
      notify(place.name + ' removed.');
    }
  }
});

// Search results are temporary. Only the place form can save a destination.
function initDiscovery(prefill) {
  const form = document.querySelector('#api-search-form');
  const query = document.querySelector('#api-query');
  const results = document.querySelector('#api-results');
  const status = document.querySelector('#api-status');
  let active = null;

  function report(state, message) {
    status.dataset.state = state;
    status.textContent = message;
    results.setAttribute('aria-busy', String(state === 'loading'));
  }

  function clearResults() {
    active?.abort();
    active = null;
    results.replaceChildren();
    report('idle', '');
  }

  function renderPlace(raw) {
    if (typeof raw?.name !== 'string' || typeof raw.country !== 'string') return;
    const name = raw.name.trim();
    const country = raw.country.trim();
    if (name.length < 2 || name.length > 80 || country.length < 2 || country.length > 60) return;

    const card = document.createElement('article');
    card.className = 'api-result';
    const title = document.createElement('h3');
    title.textContent = `${name}, ${country}`;
    const zone = document.createElement('p');
    zone.textContent = typeof raw.timezone === 'string' && raw.timezone.trim()
      ? raw.timezone.trim() : 'Time zone unavailable';
    const coords = document.createElement('p');
    const { latitude, longitude } = raw;
    const valid = Number.isFinite(latitude) && Math.abs(latitude) <= 90
               && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
    coords.textContent = valid
      ? `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°` : 'Coordinates unavailable';
    const use = document.createElement('button');
    use.type = 'button';
    use.textContent = 'Use in form';
    use.addEventListener('click', () => {
      if (prefill({ name, country }) !== false) report('selected', `${name} copied to the form.`);
    });
    card.append(title, zone, coords, use);
    results.append(card);
  }

  async function search(sample) {
    clearResults();
    const term = query.value.trim();
    if (!sample && term.length < 2) {
      report('error', 'Enter at least two characters.');
      query.focus();
      return;
    }
    const url = sample ? new URL('sample-places.json', location.href)
                       : new URL('https://geocoding-api.open-meteo.com/v1/search');
    if (!sample) {
      url.searchParams.set('name', term);
      url.searchParams.set('count', '3');
      url.searchParams.set('language', 'en');
      url.searchParams.set('format', 'json');
    }

    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    report('loading', sample ? 'Loading local sample…' : 'Searching Open-Meteo…');
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (active !== controller) return;
      // Open-Meteo omits results for a search with no matches.
      if (data?.results === undefined && Number.isFinite(data?.generationtime_ms)) {
        report('empty', 'No matching places.');
        return;
      }
      if (!Array.isArray(data?.results)) throw new Error('Unexpected response format');
      data.results.forEach(renderPlace);
      const count = results.childElementCount;
      if (count === 0 && data.results.length) throw new Error('Missing place names or countries');
      if (count === 0) report('empty', 'No matching places.');
      else report('success', `${sample ? 'Local sample' : 'Open-Meteo'} · ${count} ${count === 1 ? 'place' : 'places'}`);
    } catch (error) {
      if (active !== controller) return;
      const reason = controller.signal.aborted ? 'Request timed out'
        : error instanceof SyntaxError ? 'Invalid JSON'
        : error instanceof TypeError ? 'Network error' : error.message;
      report('error', `${sample ? 'Local sample' : 'Open-Meteo'}: ${reason}.`);
      console.warn('Destination search:', reason);
    } finally {
      clearTimeout(timer);
      if (active === controller) active = null;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    search(false);
  });
  document.querySelector('#api-sample').addEventListener('click', () => search(true));
  document.querySelector('#api-clear').addEventListener('click', () => {
    clearResults();
    form.reset();
    query.focus();
  });
}

function prefill({name, country}) {
  if (!loaded || busy) return false;
  if (editingId !== null && !confirm('Leave edit mode and start a new place?')) return false;
  setForm();
  nameInput.value = name;
  form.elements.country.value = country;
  updatePreview();
  form.elements.days.focus();
  form.elements.days.select();
  return true;
}

initDiscovery(prefill);

async function request(url, method = 'GET', body) {
  const options = { method, signal: AbortSignal.timeout(10000) };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error('Server unreachable. Reload to check the latest changes.');
  }
  if (response.status === 204) return;
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(json?.error || 'Request failed: HTTP ' + response.status);
  if (!json) throw new Error('Invalid response from Waymark.');
  return json;
}

async function showServer() {
  const output = document.querySelector('#server');
  try {
    const info = await request('/api/info');
    output.textContent = [info.application, info.framework + ' ' + info.status, info.storage].join(' · ');
  } catch (error) {
    output.textContent = error.message;
  }
}

async function showAdvice() {
  const status = form.elements.status.value;
  const output = document.querySelector('#advice');
  if (output.dataset.stage === status) return;
  try {
    const result = await request('/api/stages/' + encodeURIComponent(status));
    if (form.elements.status.value === status) {
      output.textContent = result.advice;
      output.dataset.stage = status;
    }
  } catch {
    if (form.elements.status.value === status) {
      output.textContent = 'Travel advice unavailable.';
      delete output.dataset.stage;
    }
  }
}

form.elements.status.addEventListener('change', showAdvice);


function setBusy(value) {
  busy = value;
  for (const field of form.elements) field.disabled = busy || !loaded;
  document.querySelector('#reload').disabled = busy;
  for (const button of list.querySelectorAll('button')) button.disabled = busy || !loaded;
}

async function loadPlaces() {
  setBusy(true);
  notify('Loading destinations…');
  try {
    const rows = await request('/api/places');
    if (!Array.isArray(rows)) throw new Error('Invalid destination list.');
    places = rows;
    loaded = true;
    setForm();
  } catch (error) {
    loaded = false;
    notify(error.message, true);
    renderPlaces();
  } finally {
    setBusy(false);
    showServer();
  }
}

// Do not change the displayed records until SQLite has accepted the write.
async function commit(action, draft, id) {
  setBusy(true);
  try {
    if (action === 'create') {
      const created = await request('/api/places', 'POST', draft);
      places.push(created);
    } else if (action === 'update') {
      const updated = await request('/api/places/' + id, 'PUT', draft);
      places = places.map(place => place.id === id ? updated : place);
    } else {
      await request('/api/places/' + id, 'DELETE');
      places = places.filter(place => place.id !== id);
    }
    renderPlaces();
    return true;
  } catch (error) {
    notify(error.message, true);
    showServer();
    return false;
  } finally {
    setBusy(false);
  }
}

document.querySelector('#reload').addEventListener('click', loadPlaces);
loadPlaces();
