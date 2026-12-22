// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/client.js';
import { I18nProvider } from '../i18n/index.js';
import type { ApiClient } from '../index.js';
import { Assistant, previewRows } from './Assistant.js';

afterEach(cleanup);

type Json = Record<string, unknown>;
const turn = (state: string, more: Json = {}): Json => ({ append: [], state, asks: [], ran: [], next: [], ...more });
const says = (text: string): Json => ({ role: 'assistant', content: [{ type: 'text', text }] });
const uses = (id = 'toolu_00000001'): Json => ({ role: 'assistant', content: [{ type: 'tool_use', id, name: 'notes__create_note', input: { body: 'tea' } }] });
const ask = (over: Json = {}): Json => ({ id: 'toolu_00000001', action: 'notes.create_note', label: 'Create note', confirms: false, preview: { action: 'notes.create_note', input: { body: 'tea', color: null } }, ...over });

function server(answers: (Json | Error)[], enabled: unknown = true): { client: ApiClient; posted: { path: string; body: { messages: Json[]; decisions: Json } }[]; asked: string[] } {
  const posted: { path: string; body: { messages: Json[]; decisions: Json } }[] = [];
  const asked: string[] = [];
  const client = {
    get: async (path: string) => {
      asked.push(path);
      if (enabled instanceof Error) throw enabled;
      return { enabled };
    },
    post: async (path: string, body: { messages: Json[]; decisions: Json }) => {
      posted.push({ path, body: JSON.parse(JSON.stringify(body)) as never });
      const next = answers.shift();
      if (next === undefined) throw new Error('one turn too many');
      if (next instanceof Error) throw next;
      return next;
    },
  } as unknown as ApiClient;
  return { client, posted, asked };
}

async function open(client: ApiClient, props: Partial<Parameters<typeof Assistant>[0]> = {}): Promise<void> {
  render(
    <I18nProvider locale="en">
      <Assistant client={client} {...props} />
    </I18nProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: String(props.title ?? 'Assistant') }));
}

function write(text: string): void {
  fireEvent.change(screen.getByRole('textbox', { name: 'Write a message' }), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('<Assistant />', () => {
  it('shows nothing while it is off, unknown or unreachable', async () => {
    for (const enabled of [false, null, 'yes', new ApiClientError(404, 'not_found', 'x')]) {
      const { client, asked } = server([], enabled);
      const { container } = render(<Assistant client={client} />);
      await act(async () => undefined);
      expect(asked).toEqual(['/api/assistant']);
      expect(container.innerHTML).toBe('');
      cleanup();
    }
  });

  it('goes on by itself while it reads, says what it did, and answers', async () => {
    const { client, posted } = server([turn('more', { append: [uses()], next: ['List notes'] }), turn('done', { append: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_00000001', content: 'raw data' }] }, says('You have one.')], ran: [{ label: 'List notes', ok: true }] })]);
    await open(client);
    write('  what notes?  ');
    const log = screen.getByRole('log');
    await within(log).findByText('You have one.');
    expect(within(log).getByText('what notes?')).toBeTruthy();
    expect(log.textContent).toContain('List notes: done');
    expect(log.textContent).not.toContain('raw data');
    expect(posted.map((p) => p.body.messages.length)).toEqual([1, 2]);
    expect(posted[0]?.body.messages).toEqual([{ role: 'user', content: 'what notes?' }]);
  });

  it('a change waits for the click: what it will do is on screen, and nothing is sent until then', async () => {
    const { client, posted } = server([turn('ask', { append: [uses()], asks: [ask()] }), turn('done', { append: [says('Done.')], ran: [{ label: 'Create note', ok: true }] })]);
    await open(client);
    write('note: tea');
    const card = await screen.findByRole('group', { name: 'Create note' });
    expect(within(card).getByText('tea')).toBeTruthy();
    expect(card.textContent).not.toContain('cannot be undone');
    expect(posted).toHaveLength(1);
    // Writing does not get around it.
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'yes' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(posted).toHaveLength(1);
    fireEvent.click(within(card).getByRole('button', { name: 'Do it' }));
    await screen.findByText('Done.');
    expect(posted[1]?.body.decisions).toEqual({ toolu_00000001: { approve: true } });
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('several at once go together, each with its answer; the id of what was shown goes only with a yes', async () => {
    const two = [ask({ id: 'toolu_00000001', label: 'Delete note', confirms: true, confirmation_id: 'cf_1', preview: { will_delete: { id: 1, body: 'a' } } }), ask({ id: 'toolu_00000002', label: 'Delete another', confirms: true, confirmation_id: 'cf_2' })];
    const { client, posted } = server([turn('ask', { append: [uses()], asks: two }), turn('done', { append: [says('ok')] })]);
    await open(client);
    write('delete both');
    const first = await screen.findByRole('group', { name: 'Delete note' });
    expect(first.textContent).toContain('This cannot be undone.');
    expect(first.textContent).toContain('will_delete.body');
    fireEvent.click(within(first).getByRole('button', { name: 'Do it' }));
    expect(posted).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('group', { name: 'Delete another' })).getByRole('button', { name: 'No' }));
    await screen.findByText('ok');
    expect(posted[1]?.body.decisions).toEqual({ toolu_00000001: { approve: true, confirmation_id: 'cf_1' }, toolu_00000002: { approve: false } });
  });

  it('an error keeps what was said and decided: trying again sends exactly the same turn', async () => {
    const { client, posted } = server([turn('ask', { append: [uses()], asks: [ask()] }), new ApiClientError(0, 'network', 'You are offline.'), turn('error', { error: { code: 'credit_cap_reached', message: 'That is all for today.' } })]);
    await open(client);
    write('note');
    fireEvent.click(await screen.findByRole('button', { name: 'Do it' }));
    expect((await screen.findByRole('alert')).textContent).toContain('You are offline.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('That is all for today.');
    expect(posted[2]).toEqual(posted[1]);
  });

  it('what it says is text, whatever it looks like', async () => {
    const { client } = server([turn('done', { append: [says('<img src=x onerror=alert(1)> [click](https://evil.test)')] })]);
    await open(client);
    write('hi');
    await screen.findByText(/onerror/);
    expect(document.querySelector('.sb-assistant img, .sb-assistant a')).toBeNull();
  });

  it('starting over forgets the conversation, also an answer still on its way', async () => {
    let answer: (v: Json) => void = () => undefined;
    const { client, posted } = server([]);
    (client as { post: unknown }).post = (path: string, body: never) => {
      posted.push({ path, body: JSON.parse(JSON.stringify(body)) as never });
      return new Promise((resolve) => (answer = resolve));
    };
    await open(client);
    write('secret plan');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await act(async () => answer(turn('done', { append: [says('about your secret plan')] })));
    expect(screen.getByRole('log').textContent).not.toContain('secret');
    write('hello');
    expect(posted[1]?.body.messages).toEqual([{ role: 'user', content: 'hello' }]);
  });

  it('keyboard: Enter sends, Shift+Enter does not, Escape closes and gives the focus back; a buyer has their own session', async () => {
    const { client, posted, asked } = server([turn('done', { append: [says('hi')] })]);
    await open(client, { audience: 'buyer', title: 'Help' });
    const field = screen.getByRole('textbox');
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.change(field, { target: { value: 'hey' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(posted).toHaveLength(0);
    fireEvent.keyDown(field, { key: 'Enter' });
    await screen.findByText('hi');
    expect([asked[0], posted[0]?.path]).toEqual(['/api/assistant?as=buyer', '/api/assistant?as=buyer']);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Help' }));
  });
});

it('a preview is shown as its data', () => {
  expect(previewRows({ action: 'a.b_c', input: { body: 'x', tags: ['a'], note: null } })).toEqual([['body', 'x'], ['tags', '["a"]']]);
  expect(previewRows({ will_delete: { id: 1 }, total: 3 })).toEqual([['will_delete.id', '1'], ['total', '3']]);
  expect(previewRows('text')).toEqual([['', 'text']]);
  expect(previewRows(null)).toEqual([]);
});
