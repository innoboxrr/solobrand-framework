#!/usr/bin/env node
// The "version" step of the release: consumes .changeset/*.md, bumps every @solobrand/*
// package to the same version (the "fixed" group in .changeset/config.json), writes each
// CHANGELOG.md, then refreshes package-lock.json so `npm ci` keeps working on the
// "Version Packages" PR. changesets/action runs this to build that PR.
import { spawnSync } from 'node:child_process';

function step(cmd, args) {
  console.log(`→ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

step('npx', ['changeset', 'version']);
step('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
