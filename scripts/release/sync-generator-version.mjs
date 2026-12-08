#!/usr/bin/env node
// Rewrites packages/generator/src/manifest/version.ts to the generator's package.json version
// (P24-66). `npm run build` runs it first, so a build never carries another version even when
// a release ran `changeset version` by hand instead of scripts/release/version.mjs.
import { syncGeneratorVersion } from './lib.mjs';

const version = await syncGeneratorVersion(process.cwd());
console.log(`GENERATOR_VERSION = ${version}`);
