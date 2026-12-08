/** P24-135: identifiers in English (naming "en") and the interface in each language (labels). */
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../contracts.js';
import { modelInfo } from '../pieces/backend/info.js';
import { generateFrontend } from '../pieces/frontend/index.js';
import { validateSpec } from './parse.js';

const contact = { fields: { name: 'string|max:120', status: 'enum:active,lost' } };

describe('naming: which rule pluralizes model names (P24-135.1)', () => {
  it('an es app keeps the Spanish rule by default (existing tables never move); naming "en" gives English', () => {
    const es: AppSpec = { app: 'crm', locales: ['es', 'en'], models: { Contact: contact } };
    expect(modelInfo(es, 'Contact', contact).table).toBe('contactes');
    expect(modelInfo({ ...es, naming: 'locale' }, 'Contact', contact).table).toBe('contactes');
    const en: AppSpec = { ...es, naming: 'en', models: { Contact: contact, Category: { fields: {} }, Person: { fields: {}, plural: 'people' } } };
    const m = modelInfo(en, 'Contact', contact);
    expect([m.table, m.resource]).toEqual(['contacts', 'contacts']);
    expect(modelInfo(en, 'Category', { fields: {} }).table).toBe('categories');
    // A model's plural still wins.
    expect(modelInfo(en, 'Person', { fields: {}, plural: 'people' }).table).toBe('people');
  });

  it('the parser accepts "en" and "locale" only', () => {
    const models = { Contact: contact };
    expect(validateSpec({ app: 'crm', naming: 'en', models })).toEqual([]);
    expect(validateSpec({ app: 'crm', naming: 'locale', models })).toEqual([]);
    expect(validateSpec({ app: 'crm', naming: 'es', models }).map((i) => i.path)).toEqual(['naming']);
  });
});

describe('labels: the interface in each language (P24-135.2)', () => {
  const spec: AppSpec = {
    app: 'crm',
    locales: ['es', 'en'],
    naming: 'en',
    models: {
      Company: { fields: { name: 'string' } },
      Contact: {
        ...contact,
        belongs_to: ['Company'],
        labels: {
          es: { title: 'Contactos', singular: 'Contacto', fields: { name: 'Nombre', status: 'Estado', company_id: 'Empresa' }, enum: { status: { active: 'Activo', lost: 'Perdido' } } },
          en: { fields: { status: 'Stage' } },
        },
      },
    },
  };
  const catalog = (l: 'es' | 'en'): Record<string, string> => {
    const f = generateFrontend(spec).find((x) => x.path === `web/src/modules/contacts/i18n.${l}.json`);
    return JSON.parse(f?.contents ?? '{}') as Record<string, string>;
  };

  it('es says what labels.es says; en falls back to the humanized identifier where it says nothing', () => {
    expect(catalog('es')).toMatchObject({
      'web.contacts.title': 'Contactos',
      'web.contacts.singular': 'Contacto',
      'web.contacts.fields.name': 'Nombre',
      'web.contacts.fields.status': 'Estado',
      'web.contacts.fields.company_id': 'Empresa',
      'web.contacts.enum.status.active': 'Activo',
      'web.contacts.enum.status.lost': 'Perdido',
    });
    expect(catalog('en')).toMatchObject({
      'web.contacts.title': 'Contacts',
      'web.contacts.singular': 'Contact',
      'web.contacts.fields.name': 'Name',
      'web.contacts.fields.status': 'Stage',
      'web.contacts.enum.status.active': 'Active',
    });
  });

  it('without labels nothing changes (the humanized identifier in both)', () => {
    const plain = generateFrontend({ ...spec, models: { Contact: contact } }).find((x) => x.path.endsWith('contacts/i18n.es.json'));
    expect(JSON.parse(plain?.contents ?? '{}')).toMatchObject({ 'web.contacts.fields.name': 'Name', 'web.contacts.enum.status.active': 'Active' });
  });

  it('the parser refuses labels for unknown fields, a non-enum, a value the enum lacks, another locale, empty text', () => {
    const at = (labels: unknown): string[] => validateSpec({ ...spec, models: { ...spec.models, Contact: { ...contact, belongs_to: ['Company'], labels } } }).map((i) => i.path);
    expect(at(spec.models['Contact']?.labels)).toEqual([]);
    expect(at({ es: { fields: { nope: 'X' } } })).toEqual(['models.Contact.labels.es.fields.nope']);
    expect(at({ es: { enum: { name: { a: 'A' } } } })).toEqual(['models.Contact.labels.es.enum.name']);
    expect(at({ es: { enum: { status: { won: 'Ganado' } } } })).toEqual(['models.Contact.labels.es.enum.status.won']);
    expect(at({ fr: { title: 'Contacts' } })).toEqual(['models.Contact.labels.fr']);
    expect(at({ es: { title: '' } })).toEqual(['models.Contact.labels.es.title']);
  });
});
