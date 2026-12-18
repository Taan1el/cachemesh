import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CacheItemMetadata, CacheConfig } from '../../../shared/types.js';
import { CacheExplorer } from '../components/CacheExplorer.js';
import { OperationsPanel } from '../components/OperationsPanel.js';

function entry(key: string): CacheItemMetadata {
  return { key, value: { n: 1 }, sizeBytes: 8, hits: 1, createdAt: 0, lastAccessedAt: 0, expiresAt: null as unknown as number, frequency: 1 };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('focus after delete', () => {
  const keys = ['a:1', 'b:2', 'c:3'];

  function setup(fetchImpl: () => Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn(fetchImpl));
    const view = render(<CacheExplorer entries={keys.map(entry)} onMutated={() => undefined} onSelectKey={() => undefined} />);
    const refresh = (remaining: string[]) => view.rerender(<CacheExplorer entries={remaining.map(entry)} onMutated={() => undefined} onSelectKey={() => undefined} />);
    return { refresh };
  }

  it('moves to the delete button of the next key, not to the page body', async () => {
    const user = userEvent.setup();
    const { refresh } = setup(async () => json({ success: true, data: { key: 'b:2', deleted: true } }));
    await user.click(screen.getByRole('button', { name: 'Delete b:2' }));
    refresh(['a:1', 'c:3']);
    expect(screen.getByRole('button', { name: 'Delete c:3' })).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });

  it('moves to the previous key when the last one is deleted', async () => {
    const user = userEvent.setup();
    const { refresh } = setup(async () => json({ success: true, data: { key: 'c:3', deleted: true } }));
    await user.click(screen.getByRole('button', { name: 'Delete c:3' }));
    refresh(['a:1', 'b:2']);
    expect(screen.getByRole('button', { name: 'Delete b:2' })).toHaveFocus();
  });

  it('moves to the list heading when nothing is left', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(async () => json({ success: true, data: { key: 'a:1', deleted: true } })));
    const props = { onMutated: () => undefined, onSelectKey: () => undefined };
    const view = render(<CacheExplorer entries={[entry('a:1')]} {...props} />);
    await user.click(screen.getByRole('button', { name: 'Delete a:1' }));
    view.rerender(<CacheExplorer entries={[]} {...props} />);
    expect(screen.getByRole('heading', { name: /Keys in cache/ })).toHaveFocus();
  });

  it('moves to the list heading after the cache is cleared', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { refresh } = setup(async () => json({ success: true, message: 'cleared' }));
    await user.click(screen.getByRole('button', { name: 'Clear cache' }));
    refresh([]);
    expect(screen.getByRole('heading', { name: /Keys in cache/ })).toHaveFocus();
  });

  it('keeps the row and shows a summary when the delete fails', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    setup(async () => json({ error: 'The API key is missing.', detail: 'The API key is missing.' }, 401));
    await user.click(screen.getByRole('button', { name: 'Delete b:2' }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent('"b:2" could not be deleted.');
    expect(screen.getByRole('button', { name: 'Delete b:2' })).toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe('workbench forms', () => {
  const config: CacheConfig = { capacity: 50, defaultTtlSeconds: 60, policy: 'LRU' };

  it('focuses a summary that links to the key field and keeps what was typed when a save fails', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'Field "key" must be at most 256 characters', detail: 'Field "key" must be at most 256 characters' }, 400)));
    render(<OperationsPanel config={config} selectedKey="" onMutated={() => undefined} />);
    await user.click(screen.getByRole('tab', { name: /^set$/i }));
    const key = screen.getByLabelText('Key');
    await user.clear(key);
    await user.click(key);
    await user.paste('x'.repeat(300));
    await user.click(screen.getByRole('button', { name: 'Set key' }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('heading', { name: 'There is a problem' })).toBeInTheDocument();
    expect(screen.getByLabelText('Key')).toHaveValue('x'.repeat(300));
    await user.click(within(summary).getByRole('link', { name: /must be at most 256 characters/ }));
    expect(screen.getByLabelText('Key')).toHaveFocus();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('asks for a key instead of silently doing nothing when the key to retrieve is empty', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn(async () => json({ success: true, data: {} }));
    vi.stubGlobal('fetch', fetchSpy);
    render(<OperationsPanel config={config} selectedKey="" onMutated={() => undefined} />);
    await user.clear(screen.getByLabelText('Key to retrieve'));
    await user.click(screen.getByRole('button', { name: 'Get key' }));
    const summary = await screen.findByRole('alert');
    expect(summary).toHaveTextContent('Enter a key to retrieve');
    expect(summary).toHaveFocus();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports a failed purge and a failed settings save in the form instead of a dialog', async () => {
    const user = userEvent.setup();
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'Too many requests. Wait 12 seconds, then try again.', detail: 'Too many requests. Wait 12 seconds, then try again.' }, 429)));
    render(<OperationsPanel config={config} selectedKey="" onMutated={() => undefined} />);
    await user.click(screen.getByRole('tab', { name: /^purge$/i }));
    await user.click(screen.getByRole('button', { name: 'Purge pattern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait 12 seconds');
    await user.click(screen.getByRole('tab', { name: /^settings$/i }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait 12 seconds');
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
