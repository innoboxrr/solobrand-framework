/** Translation keys of the migrator (es + en). */
export const migrationMessages = {
  es: {
    'db.migrations.invalid_name': 'El nombre de migración «{name}» no sigue AAAA_MM_DD_HHMMSS_slug.',
    'db.migrations.invalid_slug': 'El slug «{slug}» no deja nada tras normalizarlo (usa letras y dígitos).',
    'db.migrations.duplicate_name': 'Hay dos migraciones llamadas «{name}».',
    'db.migrations.invalid_steps': 'rollback() necesita un número entero de lotes ≥ 1.',
    'db.migrations.missing_for_rollback': 'La migración aplicada «{name}» ya no está en el código: no se puede revertir.',
    'db.migrations.failed': 'La migración «{name}» falló y no se aplicó nada de ella.',
  },
  en: {
    'db.migrations.invalid_name': 'Migration name "{name}" does not follow YYYY_MM_DD_HHMMSS_slug.',
    'db.migrations.invalid_slug': 'Slug "{slug}" leaves nothing after normalizing (use letters and digits).',
    'db.migrations.duplicate_name': 'There are two migrations named "{name}".',
    'db.migrations.invalid_steps': 'rollback() needs a whole number of batches ≥ 1.',
    'db.migrations.missing_for_rollback': 'Applied migration "{name}" is no longer in the code: it cannot be rolled back.',
    'db.migrations.failed': 'Migration "{name}" failed and nothing of it was applied.',
  },
} as const satisfies Record<'es' | 'en', Record<string, string>>;
