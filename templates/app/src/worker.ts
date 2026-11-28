/**
 * The Worker entry. Like Laravel's `public/index.php`: it only hands the
 * request to the HTTP kernel. Nothing to write here.
 */
import type { Kernel } from '@solobrand/http';
import { kernel } from '../app/kernel.js';

type Env = Readonly<Record<string, unknown>>;

// One kernel per isolate (and per env object): the app boots once, not per request.
let cached: { env: Env; kernel: Kernel } | null = null;

function kernelFor(env: Env): Kernel {
  if (cached === null || cached.env !== env) cached = { env, kernel: kernel(env) };
  return cached.kernel;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return kernelFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
