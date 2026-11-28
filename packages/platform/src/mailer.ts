import type { Mailer } from '@solobrand/auth';
import type { PlatformClient } from './index.js';

/**
 * The auth package's `Mailer` port, sent through SoloBrand's `mail.send` service.
 * Bind it where your app wires auth:
 *
 *     app.singleton(authTokens.mailer, (c) => platformMailer(c.make(platformToken)));
 */
export function platformMailer(client: Pick<PlatformClient, 'mail'>): Mailer {
  return { send: (message) => client.mail.send(message) };
}
