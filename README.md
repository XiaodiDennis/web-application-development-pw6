# Waymark · Practical Work 6

A travel wishlist with an Express 5 REST API and a SQLite database.

## Run

Node.js 22.13 or newer (24 recommended) and npm:

```sh
npm ci
npm start
```

Open [http://127.0.0.1:3000/](http://127.0.0.1:3000/). Set `PORT` to change the port. On first start, the server creates an empty `data/places.sqlite` outside `public/`. It neither imports nor erases the old browser data.

## Places

POST and PUT require the complete set of editable fields:

```json
{"name":"Porto","country":"Portugal","days":3,"status":"saved"}
```

| Method | Route | Success |
| --- | --- | --- |
| GET | `/api/places` | 200 · array in ID order |
| GET | `/api/places/:id` | 200 · place |
| POST | `/api/places` | 201 · new place and Location header |
| PUT | `/api/places/:id` | 200 · replaced place with the same ID |
| DELETE | `/api/places/:id` | 204 · empty body |

SQLite assigns positive integer IDs. The server trims names (2–80 characters) and countries (2–60); both must contain a letter and no control characters. Days must be an integer from 1 to 90. Status must be `saved`, `planned` or `visited`.

Invalid IDs, JSON, extra fields or invalid values return 400. Missing records return 404. A duplicate name and country, ignoring case, returns 409. JSON bodies over 16 KB return 413.

The read-only routes are `/api/health`, `/api/info`, `/api/version` and `/api/stages/:status`. [Open-Meteo search](https://open-meteo.com/en/docs/geocoding-api) and the local `/sample-places.json` only prefill the form. A successful POST or PUT saves the place.

## Persistence test

`npm test` uses a temporary database selected by `WAYMARK_DB`. The test creates Porto, updates the stay to four days and marks it visited. A second Node process reads the saved row with the original ID, then deletes it. A third process confirms the list is empty. The test also checks validation, duplicate handling, static files and all routes.
