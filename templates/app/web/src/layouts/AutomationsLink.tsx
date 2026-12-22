/** The menu's link to the automations: only for who makes them, with how many runs wait for their answer. */
import { Badge, useAuth, useAutomationsAccess, useT } from '@solobrand/react';
import { NavLink, useLocation } from 'react-router-dom';

export function AutomationsLink({ className }: { className: (state: { isActive: boolean }) => string }) {
  const { client } = useAuth();
  const t = useT();
  const { enabled, waiting } = useAutomationsAccess(client, useLocation().pathname);
  if (!enabled) return null;
  return (
    <NavLink to="/app/automations" className={className}>
      <span>{t('automations.title')}</span>{' '}
      {waiting > 0 && <Badge tone="warning">{waiting}</Badge>}
    </NavLink>
  );
}
