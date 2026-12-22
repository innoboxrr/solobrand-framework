/** «When this happens, do that»: for who manages the app (`automationsProvider`, bootstrap/app.ts). */
import { Automations, useAuth } from '@solobrand/react';

export function AutomationsPage() {
  const { client } = useAuth();
  return <Automations client={client} />;
}
