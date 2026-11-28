export type * from './contracts.js';
export { MANIFEST_PATH } from './contracts.js';
import { notImplemented, type Result } from '@solobrand/core';
import type { AppSpec, FileSystem, Finding, GenerateOptions, GenerateReport } from './contracts.js';

/** Implemented by F4 (P24-59). Validates app.json and says every problem with its path. */
export function parseSpec(_json: unknown): Result<AppSpec> {
  return notImplemented('F4 generator');
}

/** Implemented by F4 (P24-59). */
export function generate(_spec: AppSpec, _fs: FileSystem, _options: GenerateOptions): Promise<GenerateReport> {
  return notImplemented('F4 generator');
}

/** verify: everything the manifest lists exists and matches app.json. */
export function verify(_fs: FileSystem, _root: string): Promise<Finding[]> {
  return notImplemented('F4 generator');
}

/** guard: no generated file was edited outside its huecos. */
export function guard(_fs: FileSystem, _root: string): Promise<Finding[]> {
  return notImplemented('F4 generator');
}

/** audit: hand-written routes, requests or policies without `// @a-mano`. */
export function audit(_fs: FileSystem, _root: string): Promise<Finding[]> {
  return notImplemented('F4 generator');
}
