/**
 * Read-only: parses Laravel routes/api.php files and emits OpenAPI 3.0 JSON.
 * Does not modify Laravel. Configure SOURCE_FILES in this script or env GENERATE_ROUTE_FILES.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'openapi', 'openapi.json');

const DEFAULT_FILES = [
  path.join(ROOT, '..', 'user-module', 'crm_backend_users', 'routes', 'api.php'),
  path.join(ROOT, '..', 'marketing-module', 'routes', 'api.php'),
  path.join(ROOT, '..', 'messaging-module', 'crm_backend_messaging', 'routes', 'api.php'),
];

function getIndent(line) {
  const m = line.match(/^(\s*)/);
  return (m[1] || '').replace(/\t/g, '    ').length;
}

function stripComments(src) {
  return src.replace(/\/\/.*$/gm, '');
}

function extractPath(arg) {
  if (!arg) return null;
  arg = arg.trim();
  const m1 = arg.match(/^'([^']*)'/);
  if (m1) return m1[1];
  const m2 = arg.match(/^"([^"]*)"/);
  if (m2) return m2[1];
  return null;
}

function joinPath(prefixes, p) {
  if (!p) return null;
  if (p.startsWith('/')) return p.replace(/\/+/g, '/');
  const base = prefixes.filter(Boolean).join('/');
  if (!base) return '/' + p.replace(/^\/+/, '');
  return '/' + base + '/' + p.replace(/^\/+/, '');
}

function tagForPath(fullPath, moduleTag) {
  const s = fullPath.toLowerCase();
  if (s.includes('/auth')) return `${moduleTag} · Auth`;
  if (s.startsWith('/users') || s.includes('/users/')) return `${moduleTag} · Users`;
  if (s.includes('/role')) return `${moduleTag} · Roles`;
  if (s.includes('/leads') || s.startsWith('/lead')) return `${moduleTag} · Leads`;
  if (s.includes('followup')) return `${moduleTag} · Follow-ups`;
  if (s.includes('/message') || s.includes('/ivr')) return `${moduleTag} · Messaging`;
  if (s.includes('/dashboard')) return `${moduleTag} · Dashboard`;
  if (s.includes('/facebook') || s.includes('/linkedin') || s.includes('/oauth')) return `${moduleTag} · Social`;
  if (s.includes('/master')) return `${moduleTag} · Master data`;
  if (s.includes('/template')) return `${moduleTag} · Templates`;
  if (s.includes('/rule') || s.includes('lead_flow')) return `${moduleTag} · Rules`;
  if (s.includes('/prompt')) return `${moduleTag} · AI prompts`;
  if (s.includes('leads_report') || s.includes('filter_report')) return `${moduleTag} · Reports`;
  if (s.includes('/marketing')) return `${moduleTag} · Marketing`;
  if (s.includes('export_logs')) return `${moduleTag} · Export logs`;
  if (s.includes('/common')) return `${moduleTag} · Common`;
  return `${moduleTag} · Other`;
}

function parsePhpRoutes(filePath, moduleTag) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const src = stripComments(raw);
  const lines = src.split(/\r?\n/);
  /** @type {{ prefix: string, indent: number }[]} */
  const stack = [];
  const routes = [];

  const prefixGroupRe =
    /Route::group\s*\(\s*\[\s*['"]prefix['"]\s*=>\s*['"]([^'"]+)['"]/i;
  const prefixMethodRe = /Route::prefix\s*\(\s*['"]([^'"]+)['"]\s*\)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = getIndent(line);

    const pg = line.match(prefixGroupRe);
    if (pg) {
      stack.push({ prefix: pg[1], indent });
      continue;
    }

    const pm = line.match(prefixMethodRe);
    if (pm && /->\s*group\s*\(\s*function/i.test(line)) {
      stack.push({ prefix: pm[1], indent });
      continue;
    }

    if (/^\s*\}\);\s*$/.test(line)) {
      for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].indent === indent) {
          stack.splice(j, 1);
          break;
        }
      }
      continue;
    }

    const low = line.replace(/^route::/i, 'Route::');

    let m = low.match(
      /Route::(get|post|put|patch|delete)\s*\(\s*((?:'[^']*'|"[^"]*"))/i
    );
    if (m) {
      const method = m[1].toLowerCase();
      const p = extractPath(m[2]);
      const prefixes = stack.map((s) => s.prefix);
      const full = joinPath(prefixes, p);
      if (full) routes.push({ method, path: full, moduleTag });
      continue;
    }

    m = low.match(
      /Route::match\s*\(\s*\[([^\]]+)\]\s*,\s*((?:'[^']*'|"[^"]*"))/i
    );
    if (m) {
      const methodsPart = m[1];
      const p = extractPath(m[2]);
      const methods = methodsPart
        .split(',')
        .map((x) => x.replace(/['"\s]/g, '').toLowerCase())
        .filter((x) => ['get', 'post', 'put', 'patch', 'delete'].includes(x));
      const prefixes = stack.map((s) => s.prefix);
      const full = joinPath(prefixes, p);
      if (full) {
        const toAdd = methods.length ? methods : ['get', 'post'];
        for (const method of toAdd) {
          routes.push({ method, path: full, moduleTag });
        }
      }
    }
  }

  return routes;
}

function buildOpenApi(allRoutes) {
  const paths = {};
  const tagSet = new Set();

  const opTemplate = (tag, summary) => ({
    tags: [tag],
    summary: summary || undefined,
    description:
      'Laravel-style API. Most POST endpoints expect a JSON body (even for reads). Use **Authorize** and set **both** Bearer (JWT/Passport) and **session-token** (header from login).',
    security: [{ bearerAuth: [], sessionToken: [] }],
    parameters: [],
    requestBody: {
      description: 'Request payload (JSON). Adjust fields per controller validation.',
      required: false,
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/GenericRequest' },
          example: { page: 1, per_page: 15 },
        },
      },
    },
    responses: {
      '200': {
        description: 'Success',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/GenericSuccess' },
          },
        },
      },
      '401': { $ref: '#/components/responses/Unauthorized' },
      '403': { $ref: '#/components/responses/Forbidden' },
      '422': { $ref: '#/components/responses/ValidationError' },
      '500': { $ref: '#/components/responses/ServerError' },
    },
  });

  const getOp = (tag, summary) => {
    const base = opTemplate(tag, summary);
    delete base.requestBody;
    return base;
  };

  const isPublic = (p, method) => {
    const x = p.toLowerCase();
    if (/^\/auth\/(app_login|forgot_password|reset_password|validate_pwd_token)\/?$/.test(x))
      return method === 'post';
    if (x === '/create_tokens' || x === '/update_secret') return method === 'post';
    if (x === '/test_api' || x === '/common/get_label_list') return true;
    if (x.startsWith('/oauth/')) return method === 'get';
    if (x.includes('/webhook')) return true;
    return false;
  };

  for (const r of allRoutes) {
    const tag = tagForPath(r.path, r.moduleTag);
    tagSet.add(tag);
    const pathKey = r.path.replace(/\{([^}]+)\}/g, '{$1}');
    if (!paths[pathKey]) paths[pathKey] = {};

    const summary = `${r.method.toUpperCase()} ${pathKey}`;
    let op;
    if (r.method === 'get') {
      op = getOp(tag, summary);
    } else {
      op = opTemplate(tag, summary);
    }
    if (isPublic(pathKey, r.method)) op.security = [];
    paths[pathKey][r.method] = op;
  }

  const tags = [...tagSet].sort().map((name) => ({ name }));

  return {
    openapi: '3.0.3',
    info: {
      title: 'CRM API',
      description:
        'Aggregated documentation from Laravel route files (Users, Marketing, Messaging modules). **Protected routes** need **Bearer** + **session-token** header (see Authorize). **Servers** can be overridden by the Swagger service env vars.',
      version: '1.0.0',
    },
    servers: [{ url: 'https://api.example.com', description: 'Replace via API_BASE_URL / server' }],
    tags,
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Passport / Sanctum / API access token (Authorization: Bearer …).',
        },
        sessionToken: {
          type: 'apiKey',
          in: 'header',
          name: 'session-token',
          description:
            'Session token from login (`VerifySessionToken` / `user_session_tokens`). HTTP header name: session-token.',
        },
      },
      schemas: {
        GenericRequest: {
          type: 'object',
          additionalProperties: true,
          description: 'Typical CRM POST body; fields vary by endpoint.',
        },
        GenericSuccess: {
          type: 'object',
          additionalProperties: true,
          description: 'Typical JSON success envelope (structure varies).',
        },
        Error: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            errors: { type: 'object', additionalProperties: true },
          },
        },
      },
      responses: {
        Unauthorized: {
          description: 'Missing or invalid Bearer token',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: { message: 'Unauthenticated.' },
            },
          },
        },
        Forbidden: {
          description: 'Valid auth but insufficient permissions',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: { message: 'Forbidden' },
            },
          },
        },
        ValidationError: {
          description: 'Validation failed (422)',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                message: 'The given data was invalid.',
                errors: { email: ['The email field is required.'] },
              },
            },
          },
        },
        ServerError: {
          description: 'Server error',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
            },
          },
        },
      },
    },
    security: [{ bearerAuth: [], sessionToken: [] }],
  };
}

function main() {
  const envFiles = process.env.GENERATE_ROUTE_FILES;
  const files = envFiles
    ? envFiles.split(path.delimiter).map((f) => path.resolve(f.trim()))
    : DEFAULT_FILES;

  const all = [];
  for (const fp of files) {
    if (!fs.existsSync(fp)) {
      console.warn('Skip missing file:', fp);
      continue;
    }
    let mod = 'CRM Core';
    if (fp.includes('marketing-module')) mod = 'Marketing';
    if (fp.includes('messaging-module')) mod = 'Messaging';
    all.push(...parsePhpRoutes(fp, mod));
  }

  if (!all.length) {
    console.error('No routes parsed. Check paths in scripts/generate-openapi.js');
    process.exit(1);
  }

  const spec = buildOpenApi(all);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(spec, null, 2), 'utf8');
  console.log('Wrote', OUT, '—', all.length, 'operations');
}

main();
