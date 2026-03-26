'use strict';

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const yaml = require('js-yaml');
const swaggerUi = require('swagger-ui-express');

dotenv.config({ path: path.join(__dirname, '.env') });

const PORT = Number(process.env.PORT || 3080);
const SPEC_SOURCE = (process.env.OPENAPI_SPEC_SOURCE || 'file').toLowerCase();
const SPEC_PATH = process.env.OPENAPI_SPEC_PATH || path.join(__dirname, 'openapi', 'openapi.json');
const SPEC_URL = process.env.OPENAPI_SPEC_URL || '';
const API_BASE_URL = process.env.API_BASE_URL || '';
const OPENAPI_SERVERS_JSON = process.env.OPENAPI_SERVERS || '';
const RELOAD_TOKEN = process.env.SPEC_RELOAD_TOKEN || '';

let cachedSpec = null;
let cachedAt = 0;
let loadError = null;

function isYaml(p) {
  return /\.ya?ml$/i.test(p);
}

function parseBuffer(buf, sourceLabel) {
  const text = buf.toString('utf8').trim();
  if (!text) throw new Error('Empty spec: ' + sourceLabel);
  if (text.startsWith('{')) return JSON.parse(text);
  if (text.startsWith('openapi:') || text.startsWith('swagger:')) {
    return yaml.load(text);
  }
  try {
    return JSON.parse(text);
  } catch {
    return yaml.load(text);
  }
}

async function loadSpecFromUrl(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json, application/yaml, text/yaml, */*' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return parseBuffer(buf, url);
}

function loadSpecFromFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error('Spec file not found: ' + filePath);
  }
  const buf = fs.readFileSync(filePath);
  return parseBuffer(buf, filePath);
}

async function loadSpecRaw() {
  if (SPEC_SOURCE === 'url') {
    if (!SPEC_URL) throw new Error('OPENAPI_SPEC_URL is required when OPENAPI_SPEC_SOURCE=url');
    return loadSpecFromUrl(SPEC_URL);
  }
  return loadSpecFromFile(SPEC_PATH);
}

function applyServerOverride(spec) {
  const clone = JSON.parse(JSON.stringify(spec));
  if (OPENAPI_SERVERS_JSON.trim()) {
    try {
      const parsed = JSON.parse(OPENAPI_SERVERS_JSON);
      if (Array.isArray(parsed) && parsed.length) clone.servers = parsed;
    } catch (e) {
      console.warn('Invalid OPENAPI_SERVERS JSON, ignoring:', e.message);
    }
  } else if (API_BASE_URL) {
    clone.servers = [{ url: API_BASE_URL.replace(/\/$/, ''), description: 'From API_BASE_URL' }];
  }
  return clone;
}

async function refreshCache() {
  loadError = null;
  const raw = await loadSpecRaw();
  cachedSpec = applyServerOverride(raw);
  cachedAt = Date.now();
  return cachedSpec;
}

function getSpecSync() {
  if (loadError) throw loadError;
  if (!cachedSpec) throw new Error('Spec not loaded yet');
  return cachedSpec;
}

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    specSource: SPEC_SOURCE,
    cachedAt: cachedAt || null,
    lastError: loadError ? String(loadError.message) : null,
  });
});

app.get('/openapi.json', (_req, res) => {
  try {
    res.json(getSpecSync());
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

app.get('/openapi.yaml', (_req, res) => {
  try {
    res.type('text/yaml').send(yaml.dump(getSpecSync(), { lineWidth: 120 }));
  } catch (e) {
    res.status(503).json({ error: e.message });
  }
});

app.post('/admin/reload-spec', async (req, res) => {
  if (RELOAD_TOKEN) {
    const t = req.get('x-reload-token') || req.query.token;
    if (t !== RELOAD_TOKEN) {
      return res.status(401).json({ error: 'Invalid or missing reload token' });
    }
  }
  try {
    await refreshCache();
    res.json({ ok: true, cachedAt });
  } catch (e) {
    loadError = e;
    res.status(500).json({ error: e.message });
  }
});

const uiOptions = {
  customCss: '.swagger-ui .topbar { display: none }',
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
    filter: true,
    tryItOutEnabled: true,
    deepLinking: true,
    syntaxHighlight: { activate: true, theme: 'monokai' },
  },
};

app.use(
  '/',
  swaggerUi.serve,
  swaggerUi.setup(null, {
    ...uiOptions,
    swaggerOptions: {
      ...uiOptions.swaggerOptions,
      url: '/openapi.json',
    },
  })
);

refreshCache()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Swagger UI: http://localhost:${PORT}/`);
      console.log(`OpenAPI JSON: http://localhost:${PORT}/openapi.json`);
      if (SPEC_SOURCE === 'file') console.log('Spec file:', SPEC_PATH);
      else console.log('Spec URL:', SPEC_URL);
      if (API_BASE_URL) console.log('Server override:', API_BASE_URL);
    });
  })
  .catch((e) => {
    loadError = e;
    console.error('Initial spec load failed:', e.message);
    app.listen(PORT, () => {
      console.log(`Server up but spec failed — fix config then POST /admin/reload-spec`);
      console.log(`http://localhost:${PORT}/health`);
    });
  });
