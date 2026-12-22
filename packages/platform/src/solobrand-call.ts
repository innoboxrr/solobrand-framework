/**
 * Door A's signed call, as `X-SoloBrand-Call` on the services the action spends (P26-22-P4b, with
 * SB·6). While `actions.run` of `solobrandActions` runs, every `services.call` of that request —
 * also what it leaves for `waitUntil`, and on a preview — carries the id of the body SoloBrand
 * signed (it holds for 15 minutes from its signature), so SoloBrand charges that spend to the call
 * and its key's cap. Nothing outside that call sends it: the mark lives on the request's container,
 * which door A sets after verifying the signature and claiming the id, and the platform client of
 * that container reads it. It is not a client option an app could pass.
 */
import type { Container } from '@solobrand/core';

/** The header SoloBrand reads to tie a service call to door A's signed call. */
export const SOLOBRAND_CALL_HEADER = 'X-SoloBrand-Call';

const CALL_ID = /^[0-9A-Za-z_-]{10,64}$/;
const calls = new WeakMap<Container, string>();

/**
 * Framework only (door A of @solobrand/actions): marks the request's container with the verified call
 * id. The kernel opens one container per request, so a mark never outlives its call.
 */
export function markSolobrandCall(container: Container, id: string): void {
  if (!CALL_ID.test(id)) throw new Error('@solobrand/platform: not a signed call id');
  calls.set(container, id);
}

/** The signed call this container's request runs for, if any (read by the platform client). */
export function solobrandCallOf(container: Container): string | undefined {
  return calls.get(container);
}
