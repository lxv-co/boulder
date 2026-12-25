import { AngularAppEngine, createRequestHandler } from '@angular/ssr';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createAscentApiApp } from './infrastructure/http/ascent-api-router';
import { LibsqlAscentRepository } from './infrastructure/persistence/libsql-ascent-repository';

const browserDistFolder = resolve(import.meta.dirname, '../browser');
const repository = new LibsqlAscentRepository();
const angularApp = new AngularAppEngine();

const app = createAscentApiApp(repository);

// Serve built static browser assets when running under Bun production server
app.get('*', async (c, next) => {
  const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
  const relativePath = reqPath.replace(/^\/+/, '');
  const candidate = resolve(join(browserDistFolder, relativePath));

  if (
    typeof Bun !== 'undefined' &&
    candidate.startsWith(browserDistFolder) &&
    existsSync(candidate) &&
    statSync(candidate).isFile() &&
    reqPath !== '/'
  ) {
    const file = Bun.file(candidate);
    return new Response(file);
  }
  return next();
});

// Angular SSR catch-all
app.all('*', async (c) => {
  const response = await angularApp.handle(c.req.raw);
  if (response) {
    return response;
  }
  return c.text('Not Found', 404);
});

if (typeof Bun !== 'undefined' && import.meta.main) {
  const port = Number(process.env['PORT'] ?? '3000');
  Bun.serve({
    port,
    hostname: '0.0.0.0',
    fetch: app.fetch,
  });
  console.log(`Bun Hono server listening on http://0.0.0.0:${port}`);
}

export const reqHandler = createRequestHandler((req) => app.fetch(req));
