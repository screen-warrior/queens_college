# Put the demo on a domain

One small Linux server with Docker is enough. Building the data peaked at 490 MB of memory and the running service at 166 MB on the test machine, so 2 GB of memory and 5 GB of free disk leave room.

**Not tested yet:** the container image and Caddy setup have not been run. The app's behind-a-proxy mode has automated tests.

1. Point the domain's A record at the server. Open ports 80 and 443 only.
2. Copy only these to a new folder on the server: `.dockerignore`, `pyproject.toml`, `uv.lock`, `atlas/`, `fixtures/`, `deploy/`, and `web/` without `node_modules/`. Copy nothing else, so briefs, tender files, `docs/` and local data never reach the server.
3. Create two private files in `deploy/`:

   `server.env`
   ```
   AAARI_DEMO_KEY=<a long random key>
   ATLAS_ORIGIN=https://<your domain>
   ```
   `proxy.env`
   ```
   ATLAS_HOST=<your domain>
   ```
   Then run `chmod 600 deploy/*.env`.
4. Start it: `docker compose -f deploy/compose.yml up -d --build`. The first start also builds the data.
5. Open the domain in a private window. You should see only the key page.

**Use a new key.** The key chosen for local review is short and appears in the written brief. On the open internet, use a random one, for example from `openssl rand -base64 24`, and share it privately. Sign-in allows five wrong keys a minute from one address.

- **Change the key or sign everyone out:** edit `server.env`, then run `docker compose -f deploy/compose.yml up -d --force-recreate atlas`. Any restart ends every session.
- **Return to the starting data:** use Reset demo on the staff page.
- **Keep one app container.** Sessions live in that process.
- **Everyone with the key can publish and reset** in the staff demo, and all visitors share the result. Reset before a presentation.
- Hold only synthetic data here. One shared key is not suitable for personal data or a real public release.
