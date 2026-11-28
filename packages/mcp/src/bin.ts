#!/usr/bin/env node
/** `solobrand-mcp`: the development MCP over stdio, run from the app directory. */
import { startServer } from './server.js';

const env = process.env.SOLOBRAND_LOCALE;
startServer({ cwd: process.env.SOLOBRAND_APP_DIR ?? process.cwd(), ...(env === 'es' || env === 'en' ? { locale: env } : {}) }).catch((e: unknown) => {
  process.stderr.write(`solobrand-mcp: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
