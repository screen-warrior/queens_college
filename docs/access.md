# Who can reach each address

One gate wraps the whole app, so a new address is locked by default. Made by `tools/make_docs.py`.

- **Locked out** gets the key page (status 401) for a page, or a plain 401 for data and files.
- **Changes** also need the exact site address as `Origin` and the header `X-Demo-Request: 1`. Otherwise the answer is 403.
- **Everyone who is signed in is equal.** The staff area is a simulation with no separate role.
- A program outside a browser may send the key in `X-API-Key` with each data request. No session is made.

| Method | Address | No session | Signed in |
|---|---|---|---|
| POST | `/api/session` | Checks the key. Five wrong tries a minute, then 429 | Replaces the session |
| GET, DELETE | `/api/session` | 401 | Time left, or signs out |
| POST | `/api/activity` | 401 | Extends the idle limit |
| GET | every page, script, style, font and image file | 401 | Yes |
| GET | `/api/health` | 401 | Yes |
| GET | `/api/manifest` | 401 | Yes |
| GET | `/api/atlas` | 401 | Yes |
| GET | `/api/atlas/zones` | 401 | Yes |
| GET | `/api/geo/counties` | 401 | Yes |
| GET | `/api/atlas/evidence` | 401 | Yes |
| GET | `/api/atlas/export.csv` | 401 | Yes |
| GET | `/api/report` | 401 | Yes |
| GET | `/api/layers/theme/{name}` | 401 | Yes |
| GET | `/api/layers/sites` | 401 | Yes |
| GET | `/api/layers/facilities` | 401 | Yes |
| GET | `/api/layers/routes` | 401 | Yes |
| GET | `/api/layers/jobs` | 401 | Yes |
| GET | `/api/layers/history` | 401 | Yes |
| GET | `/api/organizations` | 401 | Yes |
| GET | `/api/organizations/{org_id}` | 401 | Yes |
| GET | `/api/archive` | 401 | Yes |
| GET | `/api/archive/{item_id}` | 401 | Yes |
| GET | `/api/archive/{item_id}/metadata.json` | 401 | Yes |
| GET | `/api/media/{item_id}.svg` | 401 | Yes |
| GET | `/api/exhibits` | 401 | Yes |
| GET | `/api/exhibits/{exhibit_id}` | 401 | Yes |
| GET | `/api/search` | 401 | Yes |
| GET | `/api/connections/{node_id}` | 401 | Yes |
| GET | `/api/dictionary` | 401 | Yes |
| POST | `/api/analyze` | 401 | Yes, with the change checks |
| POST | `/api/analyze/map` | 401 | Yes, with the change checks |
| POST | `/api/analyze/trend` | 401 | Yes, with the change checks |
| POST | `/api/analyze/compare` | 401 | Yes, with the change checks |
| POST | `/api/parse` | 401 | Yes, with the change checks |
| GET | `/api/analyze/export.csv` | 401 | Yes |
| GET | `/api/analyses` | 401 | Yes |
| POST | `/api/analyses` | 401 | Yes, with the change checks |
| PATCH | `/api/analyses/{analysis_id}` | 401 | Yes, with the change checks |
| DELETE | `/api/analyses/{analysis_id}` | 401 | Yes, with the change checks |
| GET | `/api/staff/import` | 401 | Yes |
| POST | `/api/staff/import/sample` | 401 | Yes, with the change checks |
| POST | `/api/staff/import/upload` | 401 | Yes, with the change checks |
| GET | `/api/staff/import/raw.csv` | 401 | Yes |
| GET | `/api/staff/import/quality.csv` | 401 | Yes |
| POST | `/api/staff/import/reviewed` | 401 | Yes, with the change checks |
| DELETE | `/api/staff/import` | 401 | Yes, with the change checks |
| POST | `/api/staff/import/publish` | 401 | Yes, with the change checks |
| GET | `/api/staff/census` | 401 | Yes |
| POST | `/api/staff/inspect` | 401 | Yes, with the change checks |
| GET | `/api/staff/households/{household_id}` | 401 | Yes |
| GET | `/api/staff/drafts` | 401 | Yes |
| PUT | `/api/staff/drafts/{item_id}` | 401 | Yes, with the change checks |
| DELETE | `/api/staff/drafts/{item_id}` | 401 | Yes, with the change checks |
| POST | `/api/staff/drafts/{item_id}/publish` | 401 | Yes, with the change checks |
| GET | `/api/staff/workspace` | 401 | Yes |
| PUT | `/api/staff/consultations/{key}` | 401 | Yes, with the change checks |
| PUT | `/api/staff/milestones/{key}` | 401 | Yes, with the change checks |
| POST | `/api/staff/reset` | 401 | Yes, with the change checks |
| GET | `/api/staff/profile` | 401 | Yes |

Any other method, WebSocket, wrong host or key placed in an address is refused.

## Time limits

| Setting | Default | Meaning |
|---|---|---|
| `ATLAS_IDLE_SECONDS` | 3600 | Ends after an hour with no real use. Background checks don't count |
| `ATLAS_MAX_SECONDS` | 43200 | Ends after 12 hours in any case |

Restarting the service or changing the key ends every session.
