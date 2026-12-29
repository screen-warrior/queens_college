# New York AAPI Atlas & Archive

A private demo: a statewide county atlas, a question builder over a million fictional people, a statewide report, a local history archive and a simulated staff workspace. **Every figure, person, organization and archive object is synthetic.** County names and boundaries are real. It is not an official Queens College or CUNY site.

## Set it up

You need Python 3.12 or later and Node 24. Run these from this folder:

```
python -m pip install uv
uv sync
uv run python -m atlas setup
cd web
npm ci
npm run build
cd ..
uv run python -m atlas serve
```

`setup` asks for the demo key once and keeps it in a private file outside this folder (`%LOCALAPPDATA%\aapi-atlas\server.env` on Windows). It also builds the data. The service won't start without a key.

Open **https://127.0.0.1:8443**. The browser warns about the certificate because it is made on this computer and nothing is added to the trusted list. Continue past the warning on this address only.

After a change in `web/`, run `npm run build` again and reload. There is no separate development server, because it would show the site without the key.

## Check it

| Check | Command |
|---|---|
| Service, data and calculations | `uv run pytest -n 6` |
| Original v3 figures | `uv run python -m atlas baseline` |
| Python style | `uv run ruff check atlas tests tools` |
| Types, style, unit tests | in `web/`: `npm run typecheck`, `npm run lint`, `npm test` |
| Browser tests, using installed Chrome | in `web/`: `npm run e2e` |
| Full-size timings | `uv run python tools/measure.py` |

Browser tests start their own services with throwaway keys and data. They never touch your copy.

## How it is built

- **Service:** Python, FastAPI and SQLite in one process. One gate sits outside the whole app, so any new page or data address is locked until someone signs in.
- **Interface:** React and TypeScript. React was chosen because one question drives the sentence, shelves, map, chart, table and web address at once, and they must never disagree. Maps use MapLibre with local shapes, with a drawn fallback when WebGL is missing. Nothing loads from another site.
- **Data:** a generator with a fixed seed. The same seed, size and numpy version give the same people. `setup --size small` makes a quick copy. `manifest.json` beside the database records the seed, versions and counts.
- **Questions:** a small checked format, turned into parameterized SQL. No SQL is accepted from the browser.

## More

- [DEMO.md](DEMO.md): five-minute script
- [docs/service-areas.md](docs/service-areas.md): requested services, screens and checks
- [docs/verification.md](docs/verification.md): what was run, and what was not
- [docs/access.md](docs/access.md): who can reach each address, and time limits
- [docs/data-dictionary.md](docs/data-dictionary.md): all 80 fields
- [docs/staff-guide.md](docs/staff-guide.md): updating data and archive objects
- [docs/census-handoff.md](docs/census-handoff.md): moving to real Census data
- [deploy/README.md](deploy/README.md): putting it on a domain
