import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyWorkspace } from './replay';
import { LocalReplay } from './LocalReplay';
import { resetPersistenceRequest } from './persistence';

const store = vi.hoisted(() => ({ loadWorkspaceSnapshot: vi.fn(), saveWorkspace: vi.fn() }));
const runner = vi.hoisted(() => ({ importLog: vi.fn(), runReplay: vi.fn() }));
vi.mock('./workspace', () => store);
vi.mock('./runReplay', () => runner);

function setStorage(value: unknown) {
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

async function save() {
  render(<LocalReplay />);
  const button = screen.getByRole('button', { name: 'Save and replay' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Capacities, in keys'), { target: { value: '1,2' } });
  fireEvent.click(button);
  return button;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetPersistenceRequest();
  store.loadWorkspaceSnapshot.mockResolvedValue({ data: emptyWorkspace(), revision: 0 });
  store.saveWorkspace.mockResolvedValue(1);
  runner.runReplay.mockResolvedValue(null);
});
afterEach(() => setStorage(undefined));

describe('saving in the browser', () => {
  it('asks the browser to keep the data after the first save and says what it answered', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persist });
    const button = await save();
    expect(await screen.findByText(/This browser will keep the workspace unless you clear site data/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saved in this browser.');
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(store.saveWorkspace).toHaveBeenCalledTimes(2));
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('says the data may be removed when the browser refuses or cannot promise', async () => {
    setStorage({ persist: async () => false });
    await save();
    expect(await screen.findByText(/may remove the workspace when it needs space/)).toBeInTheDocument();
  });

  it('shows the full-storage message and keeps what is on the page when a write fails', async () => {
    const persist = vi.fn(async () => true);
    setStorage({ persist });
    store.saveWorkspace.mockRejectedValueOnce(new Error('This browser has no space left to save your workspace. Nothing on this page was lost. Export a backup, free some browser storage, then try saving again.'));
    await save();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('no space left');
    expect(alert).toHaveTextContent('Export a backup');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByLabelText('Capacities, in keys')).toHaveValue('1,2');
    expect(persist).not.toHaveBeenCalled();
  });

  it('moves focus to the validation error after a failed replay save', async () => {
    render(<LocalReplay />);
    const button = screen.getByRole('button', { name: 'Save and replay' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Capacities, in keys'), { target: { value: '' } });
    button.focus();
    fireEvent.click(button);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Enter capacities');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(store.saveWorkspace).not.toHaveBeenCalled();
  });
});
