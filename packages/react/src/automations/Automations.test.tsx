// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/client.js';
import { I18nProvider } from '../i18n/index.js';
import type { ApiClient } from '../index.js';
import { valueOf } from './AutomationForm.js';
import { Automations } from './Automations.js';
import { useAutomationsAccess } from './useAutomations.js';

afterEach(cleanup);

type Json = Record<string, unknown>;
const item = (over: Json = {}): Json => ({ id: 1, name: 'Welcome', trigger: { type: 'event', event: 'lead.created' }, when: [], action: 'notes.create_note', action_label: 'Create note', input: { body: 'Hi {{data.name}}' }, enabled: true, stopped: null, mine: true, by: 'ana@example.test', ...over });
const run = (over: Json = {}): Json => ({ id: 5, automation_id: 1, name: 'Welcome', status: 'done', code: null, message: null, mine: true, created_at: '2026-12-21T10:00:00.000Z', finished_at: null, ...over });
const OPTIONS: Json = {
  events: [{ event: 'lead.created', places: ['data.id', 'data.name'] }, { event: 'orders.paid', places: [] }],
  actions: [
    { id: 'notes.create_note', label: 'Create note', description: 'A short note.', asks: false, credits: false, fields: [{ name: 'body', type: 'string', required: true }, { name: 'count', type: 'integer', required: false }] },
    { id: 'notes.publish_note', label: 'Publish note', description: null, asks: true, credits: true, fields: [] },
  ],
};

/** `answers`: `METHOD path` → what it answers (an Error is thrown). */
function server(list: Json, answers: Record<string, unknown> = {}): { client: ApiClient; sent: [string, unknown][] } {
  const sent: [string, unknown][] = [];
  const call = (method: string) => async (path: string, body?: unknown) => {
    const key = `${method} ${path.replace('/api/automations', '') || '/'}`;
    if (key !== 'GET /') sent.push([key, body]);
    const answer = key === 'GET /' ? { automations: [], runs: [], ...OPTIONS, ...list } : answers[key];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { client: { get: call('GET'), post: call('POST'), put: call('PUT'), patch: call('PATCH'), delete: call('DELETE') } as unknown as ApiClient, sent };
}

async function open(client: ApiClient): Promise<void> {
  render(
    <I18nProvider locale="en">
      <Automations client={client} />
    </I18nProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Automations' });
}
const click = (name: string | RegExp): void => void fireEvent.click(screen.getByRole('button', { name }));
const write = (label: string | RegExp, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('<Automations />', () => {
  it('makes one: when, only if, do, with what; what each action needs is on screen', async () => {
    const { client, sent } = server({}, { 'POST /': { id: 1 } });
    await open(client);
    expect(screen.getByText('No automations yet')).toBeTruthy();
    click('New automation');
    write(/^Name/, 'Big leads');
    write(/^When/, 'event:orders.paid');
    expect(screen.getByText(/has not happened yet/)).toBeTruthy();
    write(/^When/, 'event:lead.created');
    expect(screen.queryByText(/has not happened yet/)).toBeNull();
    click('Add a condition');
    write(/^Data of the event/, 'data.total');
    write(/^Comparison/, 'gt');
    write(/^Value/, '100');
    write(/^Do/, 'notes.publish_note');
    expect(screen.getByText(/runs when you approve it.*It spends credits/)).toBeTruthy();
    write(/^Do/, 'notes.create_note');
    expect(screen.getByText(/It runs by itself.*anyone can make it run, up to 60 times an hour/)).toBeTruthy();
    expect(screen.getByText(/\{\{data\.name\}\}/)).toBeTruthy();
    write(/^body/, 'Call {{data.name}}');
    write(/^count/, '7');
    click('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual([
      'POST /',
      { name: 'Big leads', trigger: { type: 'event', event: 'lead.created' }, when: [{ field: 'data.total', op: 'gt', value: '100' }], action: 'notes.create_note', input: { body: 'Call {{data.name}}', count: 7 } },
    ]);
    await screen.findByText('No automations yet');
  });

  it('a daily one has its hour and no conditions; what the app refuses is said on its field, and nothing written is lost', async () => {
    const refused = new ApiClientError(422, 'validation_failed', 'The data sent is not valid.', { errors: { 'input.body': ['The action needs this field.'] } });
    const { client, sent } = server({}, { 'POST /': refused });
    await open(client);
    click('New automation');
    write(/^Name/, 'Daily');
    write(/^When/, 'daily');
    write(/^At/, '7');
    expect(screen.queryByText('Only if (optional)')).toBeNull();
    write(/^Do/, 'notes.create_note');
    expect(screen.queryByText(/anyone can make it run/)).toBeNull();
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement);
    await screen.findByText('The data sent is not valid.');
    expect(sent[0]?.[1]).toMatchObject({ trigger: { type: 'schedule', every: 'daily', hour: 7 }, when: [], input: {} });
    expect(screen.getByLabelText(/^body/).getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Daily');
  });

  it("changes only one's own; anyone's can be turned off or deleted, after asking", async () => {
    const { client, sent } = server({ automations: [item(), item({ id: 2, name: 'Of Beto', mine: false, by: 'beto@example.test' }), item({ id: 3, name: 'Stopped', mine: false, enabled: false, stopped: 'person' })] }, {});
    await open(client);
    expect(screen.queryByRole('button', { name: 'Change: Of Beto' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn on: Stopped' })).toBeNull();
    expect(screen.getByText(/no longer manages the app/)).toBeTruthy();
    click('Turn off: Of Beto');
    await waitFor(() => expect(sent).toEqual([['POST /2/switch', { enabled: false }]]));
    click('Delete: Welcome');
    const dialog = await screen.findByRole('alertdialog');
    expect(sent).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent.at(-1)?.[0]).toBe('DELETE /1'));
    click('Change: Welcome');
    expect((screen.getByLabelText(/^body/) as HTMLInputElement).value).toBe('Hi {{data.name}}');
    click('Save');
    await waitFor(() => expect(sent.at(-1)).toEqual(['PUT /1', { name: 'Welcome', trigger: { type: 'event', event: 'lead.created' }, when: [], action: 'notes.create_note', input: { body: 'Hi {{data.name}}' } }]));
  });

  it('what waits is looked at before it can be approved, with the confirmation of what was seen', async () => {
    const { client, sent } = server(
      { automations: [item()], runs: [run({ id: 9, status: 'waiting' }), run({ id: 8, status: 'waiting', mine: false, name: 'Of Beto' })] },
      { 'POST /runs/9/review': { confirms: true, preview: { will_delete: '<b>tea</b>' }, confirmation_id: 'cf_1' }, 'POST /runs/9/approve': { status: 'done' } },
    );
    await open(client);
    expect(screen.queryByRole('button', { name: 'Do it: Welcome' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Of Beto$/ })).toBeNull();
    click('See what it will do: Welcome');
    await screen.findByText('<b>tea</b>');
    expect(screen.getByText('This cannot be undone.')).toBeTruthy();
    click('Do it: Welcome');
    await waitFor(() => expect(sent).toEqual([['POST /runs/9/review', undefined], ['POST /runs/9/approve', { confirmation_id: 'cf_1' }]]));
  });

  it('an answer that did not count asks to look again; one that cannot run says why; no is no', async () => {
    const { client, sent } = server({ automations: [item()], runs: [run({ id: 9, status: 'waiting' })] }, { 'POST /runs/9/review': { confirms: false, preview: { a: 1 } }, 'POST /runs/9/approve': { status: 'waiting', error: { code: 'confirmation_invalid', message: 'Ask again.' } } });
    await open(client);
    click('See what it will do: Welcome');
    await screen.findByRole('button', { name: 'Do it: Welcome' });
    click('Do it: Welcome');
    await screen.findByText('Ask again.');
    expect(screen.queryByRole('button', { name: 'Do it: Welcome' })).toBeNull();
    click('No: Welcome');
    await waitFor(() => expect(sent.at(-1)?.[0]).toBe('POST /runs/9/decline'));
    cleanup();

    const gone = server({ runs: [run({ id: 9, status: 'waiting' })] }, { 'POST /runs/9/review': { confirms: false, error: { code: 'not_found', message: 'Not found.' } } });
    await open(gone.client);
    click('See what it will do: Welcome');
    await screen.findByText('Not found.');
    expect(screen.queryByRole('button', { name: 'Do it: Welcome' })).toBeNull();
  });

  it('the history says why something failed, and what the app could not read', async () => {
    const { client } = server({ runs: [run(), run({ id: 6, status: 'failed', code: 'interrupted' }), run({ id: 7, status: 'failed', code: 'not_found', message: 'Not found.' }), run({ id: 8, status: 'failed', code: 'forbidden', mine: false })] });
    await open(client);
    expect(screen.getByText('It was cut halfway: check whether it was done.')).toBeTruthy();
    expect(screen.getByText('Not found.')).toBeTruthy();
    expect(screen.getAllByText('Failed')).toHaveLength(3);
    cleanup();
    let fail = true;
    const flaky = { ...client, get: async (path: string) => (fail ? Promise.reject(new ApiClientError(403, 'forbidden', 'You are not allowed to do this.')) : client.get(path)) } as ApiClient;
    render(
      <I18nProvider locale="en">
        <Automations client={flaky} />
      </I18nProvider>,
    );
    await screen.findByText(/You are not allowed/);
    fail = false;
    click('Try again');
    await screen.findByRole('heading', { level: 1 });
  });
});

describe('useAutomationsAccess', () => {
  it('asks again when the page changes; what is not a yes is a no', async () => {
    const answers: unknown[] = [{ enabled: true, waiting: 2 }, { enabled: 'yes' }, new Error('x')];
    const client = { get: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; } } as unknown as ApiClient;
    const { result, rerender } = renderHook(({ at }) => useAutomationsAccess(client, at), { initialProps: { at: '/a' } });
    expect(result.current).toEqual({ enabled: false, waiting: 0 });
    await waitFor(() => expect(result.current).toEqual({ enabled: true, waiting: 2 }));
    rerender({ at: '/b' });
    await waitFor(() => expect(result.current.enabled).toBe(false));
    rerender({ at: '/c' });
    await act(async () => undefined);
    expect([answers.length, result.current]).toEqual([0, { enabled: false, waiting: 0 }]);
  });
});

describe('valueOf', () => {
  it('numbers and yes/no as such; a place and any text as written', () => {
    expect([valueOf('7', 'integer'), valueOf('07 ', 'id'), valueOf('{{data.id}}', 'id'), valueOf('7.5', 'integer'), valueOf('true', 'boolean'), valueOf('7', 'string'), valueOf('{{data.ok}}', 'bool')]).toEqual([7, 7, '{{data.id}}', '7.5', true, '7', '{{data.ok}}']);
  });
});
