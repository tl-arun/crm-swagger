# CRM Swagger (OpenAPI) microservice

Standalone **Node.js + Express** service that serves **Swagger UI** and your **OpenAPI 3** document. It does **not** use Laravel, does not connect to your database, and does not change the CRM codebase.

## Features

- Swagger UI (current stack: `swagger-ui-express` → Swagger UI 5.x)
- **Try it out** for all methods; **Authorize** with **Bearer** JWT **and** **`session-token`** header (required by CRM `verify.session` middleware)
- Tag-based groups (Auth, Leads, Users, Marketing, Messaging, …) and **filter** box
- Spec from **local file** (JSON or YAML) or **remote URL**
- **Override servers** for dev/staging/prod (`API_BASE_URL` or `OPENAPI_SERVERS`)
- **Reload spec without restart**: `POST /admin/reload-spec` (optional token)
- Public URLs: `GET /openapi.json`, `GET /openapi.yaml`

## Quick start (local)

```bash
cd swagger
npm install
npm run generate:openapi
cp .env.example .env
# Edit .env — set API_BASE_URL to your real API host
npm start
```

Open **http://localhost:3080/** (or your `PORT`).

### Regenerate the spec from Laravel routes (read-only)

The generator reads these files (if present) under the parent `CRM` folder:

- `user-module/crm_backend_users/routes/api.php`
- `marketing-module/routes/api.php`
- `messaging-module/crm_backend_messaging/routes/api.php`

```bash
npm run generate:openapi
```

Custom list (absolute paths, separated by `;` on Windows or `:` on Unix):

```bash
set GENERATE_ROUTE_FILES=D:\paths\api1.php;D:\paths\api2.php
npm run generate:openapi
```

Generated output: `openapi/openapi.json`.

## Configuration

| Variable | Description |
|----------|-------------|
| `PORT` | HTTP port (default `3080`) |
| `OPENAPI_SPEC_SOURCE` | `file` or `url` |
| `OPENAPI_SPEC_PATH` | Path to `openapi.json` / `openapi.yaml` when `file` |
| `OPENAPI_SPEC_URL` | URL when `url` |
| `API_BASE_URL` | Replaces `servers` in the served spec (single server) |
| `OPENAPI_SERVERS` | JSON array of `{ "url", "description" }` — overrides `API_BASE_URL` |
| `SPEC_RELOAD_TOKEN` | If set, required for `POST /admin/reload-spec` |

## Reload spec without restarting

After editing `openapi/openapi.json` (or when the remote URL updated):

```bash
curl -X POST http://localhost:3080/admin/reload-spec
```

With token:

```bash
curl -X POST http://localhost:3080/admin/reload-spec -H "x-reload-token: YOUR_SECRET"
```

## Remote spec (Option B)

`.env`:

```env
OPENAPI_SPEC_SOURCE=url
OPENAPI_SPEC_URL=https://crm-domain.com/api/openapi.json
API_BASE_URL=https://crm-domain.com
```

Then start the service as usual. **Reload** re-fetches the URL.

## Deployment

### Node process

Run behind **Nginx**, **Caddy**, or a platform (Railway, Fly.io, Azure App Service, etc.). Set env vars on the host. Example hostname: `https://swagger.yourdomain.com` pointing to this service; set `API_BASE_URL=https://api.yourdomain.com` so Try-it-out hits the API.

### Docker

```bash
docker build -t crm-swagger .
docker run --rm -p 3080:3080 -e API_BASE_URL=https://api.example.com crm-swagger
```

Mount a custom spec:

```bash
docker run --rm -p 3080:3080 -v D:\spec\openapi.json:/app/openapi/openapi.json -e API_BASE_URL=https://api.example.com crm-swagger
```

## Try it out + CORS

Browsers call your API from the Swagger origin. Your **Laravel API** must send appropriate **CORS** headers for that origin (or a proxy in front of the API). This microservice does not proxy API traffic.

## Sharing with clients

- Share **only** the public URL of this service (e.g. `https://swagger.yourdomain.com/`).
- They can download the contract from `/openapi.json` or `/openapi.yaml` without access to your repo.

## OpenAPI content note

The bundled generator produces **accurate paths and HTTP methods** from `routes/api.php`, with **shared request/response schemas** and **Bearer + session-token** security for protected routes. Per-endpoint request bodies and validation mirror the real API only where you refine the YAML/JSON manually or export a richer spec from another tool.
