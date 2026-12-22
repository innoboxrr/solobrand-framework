#!/usr/bin/env node
// The "version" step of the release: consumes .changeset/*.md, bumps every @solobrand/*
// package to the same version (the "fixed" group in .changeset/config.json), writes each
// CHANGELOG.md, then refreshes package-lock.json so `npm ci` keeps working on the
// version commit. Run it by hand on a branch (`npm run version-packages`, RELEASING.md). It also rewrites the
// generator's GENERATOR_VERSION constant to the new version (P24-66).
import { spawnSync } from 'node:child_process';
import { setInternalPeerRanges, syncGeneratorVersion } from './lib.mjs';

// On Windows npx and npm are .cmd files, which spawnSync only runs through a shell (the args
// here are fixed literals, nothing to quote), like publish.mjs.
const WIN = process.platform === 'win32';

function step(cmd, args) {
  console.log(`→ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: WIN });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// A minor of a peered package must not turn the 0.x group into 1.0.0 (see setInternalPeerRanges).
for (const line of await setInternalPeerRanges(process.cwd(), 'open')) console.log(`→ peer ${line}`);
step('npx', ['changeset', 'version']);
for (const line of await setInternalPeerRanges(process.cwd(), 'pin')) console.log(`→ peer ${line}`);
console.log(`→ GENERATOR_VERSION = ${await syncGeneratorVersion(process.cwd())}`);
step('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
