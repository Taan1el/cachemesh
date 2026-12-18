import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StampedeSandbox } from '../components/StampedeSandbox.js';
import { clearApiKey, setApiKey } from '../services/apiKey.js';
import { saveOriginEntity as apiSave } from '../services/api.js';
import { fetchOriginEntities as demoFetch, resetDemoData, saveOriginEntity as demoSave } from '../services/demoApi.js';

interface Row { id: string; category: string; name: string; payload: Record<string, unknown>; updatedAt: string }
const row = (id: string, name = id): Row => ({ id, category: id.split(':')[0], name, payload: {}, updatedAt: '2026-01-01T00:00:00.000Z' });

function json(body: unknown, status = 200, type = 'application/json') {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': type } });
}

// A tiny origin: GET lists it, POST adds to it, stampede answers for any key.
function fakeOrigin(initial: Row[], options: { failPost?: { status: number; body: unknown } } = {}) {
  const rows = [...initial];
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/origin/entities') && init?.method === 'POST') {
      if (options.failPost) return json(options.failPost.body, options.failPost.status, 'application/problem+json');
      const body = JSON.parse(String(init.body));
      rows.push(row(body.id, body.name));
      return json({ success: true, data: row(body.id, body.name) });
    }
    if (url.endsWith('/origin/entities')) return json({ success: true, data: rows });
    return json({ success: true, data: { key: 'x', concurrentRequests: 5, originCalls: 1, cacheHits: 0, coalescedHits: 4, totalDurationMs: 1, averageLatencyMs: 1, savingsPercent: 80, useSingleflight: true } });
  }));
  return calls;
}

beforeEach(() => clearApiKey());
afterEach(() => vi.unstubAllGlobals());

describe('stampede target keys', () => {
  it('lists the keys the origin has, not a fixed set', async () => {
    fakeOrigin([row('config:cluster-routing'), row('custom:alpha'), row('user:101')]);
    render(<StampedeSandbox onSuccess={() => undefined} />);
    const select = await screen.findByLabelText('Target key');
    await waitFor(() => expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['config:cluster-routing', 'custom:alpha', 'user:101']));
    expect(select).toHaveValue('config:cluster-routing');
  });

  it('runs the test against a key that was not in the old fixed list', async () => {
    const user = userEvent.setup();
    const calls = fakeOrigin([row('custom:alpha')]);
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText('Target key')).toHaveValue('custom:alpha'));
    await user.click(screen.getByRole('button', { name: /send 30 requests/i }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/stampede-demo'))).toBe(true));
    const run = calls.find((call) => call.url.endsWith('/stampede-demo'))!;
    expect(JSON.parse(String(run.init?.body)).key).toBe('custom:alpha');
  });

  it('says so when the origin cannot be read and offers another try', async () => {
    const user = userEvent.setup();
    let fail = true;
    vi.stubGlobal('fetch', vi.fn(async () => (fail ? json({ detail: 'Origin database is busy. Try again.', error: 'Origin database is busy. Try again.' }, 503, 'application/problem+json') : json({ success: true, data: [row('user:101')] }))));
    render(<StampedeSandbox onSuccess={() => undefined} />);
    expect(await screen.findByText('Origin database is busy. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send 30 requests/i })).toBeDisabled();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByLabelText('Target key')).toHaveValue('user:101'));
    expect(screen.getByRole('button', { name: /send 30 requests/i })).toBeEnabled();
  });

  it('shows a plain message when a non-Error is thrown during a run', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/origin/entities')) return json({ success: true, data: [row('user:101')] });
      throw 'offline';
    }));
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await waitFor(() => expect(screen.getByLabelText('Target key')).toHaveValue('user:101'));
    await user.click(screen.getByRole('button', { name: /send 30 requests/i }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveTextContent('offline');
    expect(summary).toHaveFocus();
  });
});

describe('adding an origin key', () => {
  it('posts the record with the stored API key and selects it', async () => {
    const user = userEvent.setup();
    setApiKey('secret-test-key');
    const calls = fakeOrigin([row('user:101')]);
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await screen.findByRole('option', { name: 'user:101' });
    await user.type(screen.getByLabelText('New key'), 'user:202');
    await user.type(screen.getByLabelText('Record name'), 'Mari Maasikas');
    await user.click(screen.getByRole('button', { name: 'Add key' }));
    await waitFor(() => expect(screen.getByLabelText('Target key')).toHaveValue('user:202'));
    const post = calls.find((call) => call.init?.method === 'POST')!;
    expect(post.url).toBe('/api/origin/entities');
    expect(JSON.parse(String(post.init?.body))).toEqual({ id: 'user:202', category: 'user', name: 'Mari Maasikas' });
    expect((post.init?.headers as Record<string, string>).Authorization).toBe('Bearer secret-test-key');
    expect(screen.getByLabelText('New key')).toHaveValue('');
    expect(await screen.findByText(/Added "user:202"/)).toBeInTheDocument();
  });

  it('files a key without a colon under custom', async () => {
    const user = userEvent.setup();
    const calls = fakeOrigin([row('user:101')]);
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await screen.findByRole('option', { name: 'user:101' });
    await user.type(screen.getByLabelText('New key'), 'plain');
    await user.type(screen.getByLabelText('Record name'), 'Plain record');
    await user.click(screen.getByRole('button', { name: 'Add key' }));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'POST')).toBe(true));
    expect(JSON.parse(String(calls.find((call) => call.init?.method === 'POST')!.init?.body)).category).toBe('custom');
  });

  it('puts focus on a summary that links to the empty fields and keeps what was typed', async () => {
    const user = userEvent.setup();
    fakeOrigin([row('user:101')]);
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await screen.findByRole('option', { name: 'user:101' });
    await user.type(screen.getByLabelText('New key'), 'user:303');
    await user.click(screen.getByRole('button', { name: 'Add key' }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('heading', { name: 'There is a problem' })).toBeInTheDocument();
    expect(screen.getByLabelText('New key')).toHaveValue('user:303');
    await user.click(within(summary).getByRole('link', { name: /Enter a name for the new record/ }));
    expect(screen.getByLabelText('Record name')).toHaveFocus();
  });

  it('shows the server reason in the summary and keeps the values when the origin refuses', async () => {
    const user = userEvent.setup();
    const detail = 'Field "id" must be at most 256 characters';
    fakeOrigin([row('user:101')], { failPost: { status: 400, body: { detail, error: detail, success: false } } });
    render(<StampedeSandbox onSuccess={() => undefined} />);
    await screen.findByRole('option', { name: 'user:101' });
    await user.type(screen.getByLabelText('New key'), 'k');
    await user.type(screen.getByLabelText('Record name'), 'Name');
    await user.click(screen.getByRole('button', { name: 'Add key' }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveTextContent(detail);
    expect(screen.getByLabelText('New key')).toHaveValue('k');
    expect(screen.getByLabelText('Record name')).toHaveValue('Name');
  });
});

describe('saveOriginEntity', () => {
  it('sends a POST and explains a missing key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ success: false, error: 'API key required' }, 401, 'application/problem+json')));
    await expect(apiSave({ id: 'a', category: 'c', name: 'n' })).rejects.toThrow('Enter the key under "API key"');
  });

  it('is applied by the browser demo with the same limits as the server', async () => {
    localStorage.clear();
    resetDemoData();
    await expect(demoSave({ id: '', category: 'c', name: 'n' })).rejects.toThrow('Field "id" must be a non-empty string');
    await expect(demoSave({ id: 'a', category: 'c'.repeat(65), name: 'n' })).rejects.toThrow('Field "category" must be at most 64 characters');
    await expect(demoSave({ id: 'a', category: 'c', name: ' ' })).rejects.toThrow('Field "name" must be a non-empty string');
    const saved = await demoSave({ id: 'custom:one', category: 'custom', name: 'One' });
    expect(saved.id).toBe('custom:one');
    expect((await demoFetch()).map((entity) => entity.id)).toContain('custom:one');
  });
});
