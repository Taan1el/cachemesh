import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { OriginEntity, StampedeDemoResult } from '../../../shared/types.js';
import { LIMITS } from '../../../shared/limits.js';
import { fetchOriginEntities, runStampedeDemo, saveOriginEntity } from '../services/index.js';
import { ErrorSummary, type Problem } from './ErrorSummary.js';
import { pluralize } from '../utils/pluralize.js';
import { errorMessage } from '../utils/errors.js';

interface StampedeSandboxProps {
  onSuccess: () => void;
}

export const StampedeSandbox: React.FC<StampedeSandboxProps> = ({ onSuccess }) => {
  const [concurrency, setConcurrency] = useState<number>(30);
  const [delayMs, setDelayMs] = useState<number>(80);
  const [useSingleflight, setUseSingleflight] = useState<boolean>(true);
  const [origin, setOrigin] = useState<OriginEntity[] | null>(null);
  const [originError, setOriginError] = useState<string | null>(null);
  const [targetKey, setTargetKey] = useState<string>('');
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const [addProblems, setAddProblems] = useState<Problem[]>([]);
  const [added, setAdded] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [lastResult, setLastResult] = useState<StampedeDemoResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runProblems = useMemo<Problem[]>(() => (error ? [{ message: error }] : []), [error]);

  // The stampede test reads the keys the origin actually has, so a record added
  // here or through the API shows up in the list.
  const loadOrigin = useCallback(async (select?: string) => {
    try {
      const list = await fetchOriginEntities();
      const entities = Array.isArray(list) ? list : [];
      setOrigin(entities);
      setOriginError(null);
      setTargetKey((current) => select ?? (entities.some((entity) => entity.id === current) ? current : entities[0]?.id ?? ''));
    } catch (err) {
      setOrigin([]);
      setOriginError(errorMessage(err, 'Could not load the origin keys'));
    }
  }, []);

  useEffect(() => {
    void loadOrigin();
  }, [loadOrigin]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdded(null);
    const id = newKey.trim();
    const name = newName.trim();
    const problems: Problem[] = [];
    if (!id) problems.push({ message: 'Enter a key for the new record, for example "user:202".', fieldId: 'origin-new-key' });
    if (!name) problems.push({ message: 'Enter a name for the new record, for example "Mari Maasikas".', fieldId: 'origin-new-name' });
    if (problems.length > 0) {
      setAddProblems(problems);
      return;
    }
    setAddProblems([]);
    setIsAdding(true);
    try {
      // The category is the text before the first colon, so "user:202" is filed under "user".
      const colon = id.indexOf(':');
      const category = colon > 0 ? id.slice(0, Math.min(colon, LIMITS.categoryLength)) : 'custom';
      await saveOriginEntity({ id, category, name });
      await loadOrigin(id);
      setNewKey('');
      setNewName('');
      setAdded(`Added "${id}" to the origin and selected it above.`);
    } catch (err) {
      setAddProblems([{ message: errorMessage(err, 'The record could not be saved. Try again.'), fieldId: 'origin-new-key' }]);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsRunning(true);
    setError(null);
    try {
      const result = await runStampedeDemo({
        key: targetKey,
        concurrentRequests: concurrency,
        simulatedOriginDelayMs: delayMs,
        useSingleflight,
      });
      setLastResult(result);
      onSuccess();
    } catch (err) {
      setError(errorMessage(err, 'Simulation failed'));
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <section aria-labelledby="stampede-heading">
      <h2 id="stampede-heading" className="section-heading">Stampede test</h2>
      <p className="section-description">
        Send several concurrent requests for one cold key and compare origin calls with singleflight on and off.
      </p>

      <div className="stampede-section">
        <form className="stampede-form" onSubmit={handleRun}>
          <ErrorSummary problems={runProblems} />
          <div className="field">
            <label className="field-label" htmlFor="sandbox-target-key">Target key</label>
            <select
              id="sandbox-target-key"
              value={targetKey}
              onChange={(e) => setTargetKey(e.target.value)}
              disabled={isRunning || !origin || origin.length === 0}
            >
              {origin === null && <option value="">Loading keys</option>}
              {origin !== null && origin.length === 0 && <option value="">No keys in the origin</option>}
              {origin?.map((entity) => (
                <option key={entity.id} value={entity.id}>{entity.id}</option>
              ))}
            </select>
            {originError && (
              <div className="alert alert-error" role="alert">
                <span>{originError}</span>
                <button type="button" className="btn btn-secondary" onClick={() => void loadOrigin()}>Try again</button>
              </div>
            )}
          </div>

          <div className="field">
            <div className="field-row">
              <label className="field-label" htmlFor="sandbox-concurrency">Concurrent requests</label>
              <span className="field-value">{concurrency}</span>
            </div>
            <input
              id="sandbox-concurrency"
              type="range"
              min="5"
              max="100"
              step="5"
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              disabled={isRunning}
            />
          </div>

          <div className="field">
            <div className="field-row">
              <label className="field-label" htmlFor="sandbox-delay">Simulated origin latency</label>
              <span className="field-value">{delayMs} ms</span>
            </div>
            <input
              id="sandbox-delay"
              type="range"
              min="20"
              max="200"
              step="10"
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value))}
              disabled={isRunning}
            />
          </div>

          <div className="checkbox-field">
            <input
              id="sandbox-singleflight"
              type="checkbox"
              checked={useSingleflight}
              onChange={(e) => setUseSingleflight(e.target.checked)}
              disabled={isRunning}
            />
            <label htmlFor="sandbox-singleflight">Coalesce requests (singleflight)</label>
          </div>

          <button className="btn btn-primary" type="submit" disabled={isRunning || !targetKey}>
            {isRunning ? (
              <>
                <span className="spinner"></span> Sending {concurrency} {pluralize(concurrency, 'request')}
              </>
            ) : (
              <>Send {concurrency} {pluralize(concurrency, 'request')}</>
            )}
          </button>
        </form>

        {lastResult ? (
          <div className="result-panel">
            <div className="result-panel-header">
              <h3>Result for <code>{lastResult.key}</code></h3>
              <span className="badge">
                <span className={`status-dot ${lastResult.useSingleflight ? 'ok' : 'warn'}`}></span>
                {lastResult.useSingleflight ? 'Coalesced' : 'Not coalesced'}
              </span>
            </div>

            <dl className="result-list">
              <div>
                <dt>Requests sent</dt>
                <dd>{lastResult.concurrentRequests}</dd>
              </div>

              <div>
                <dt>Origin calls</dt>
                <dd>
                  {lastResult.originCalls}
                  <small>{lastResult.originCalls === 1 ? 'one shared query' : 'one call per request'}</small>
                </dd>
              </div>

              <div>
                <dt>Coalesced requests</dt>
                <dd>{lastResult.coalescedHits}</dd>
              </div>

              <div>
                <dt>Total duration</dt>
                <dd>
                  {lastResult.totalDurationMs} ms
                  <small>avg {lastResult.averageLatencyMs} ms</small>
                </dd>
              </div>

              <div>
                <dt>Origin load reduction</dt>
                <dd>{lastResult.savingsPercent}%</dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="result-empty">Send a batch of requests to see the origin call count.</div>
        )}
      </div>

      <form className="origin-add" onSubmit={handleAdd} noValidate aria-labelledby="origin-add-heading">
        <h3 id="origin-add-heading">Add an origin key</h3>
        <p className="section-description">
          The test reads the origin's own records. Add one to run it against your key.
          Its category is the text before the first colon, or custom.
        </p>
        <ErrorSummary problems={addProblems} />
        <div className="origin-add-fields">
          <div className="field">
            <label className="field-label" htmlFor="origin-new-key">New key</label>
            <input
              id="origin-new-key"
              type="text"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              disabled={isAdding}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="origin-new-name">Record name</label>
            <input
              id="origin-new-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              disabled={isAdding}
              autoComplete="off"
            />
          </div>
        </div>
        <button className="btn btn-secondary" type="submit" disabled={isAdding}>Add key</button>
        <div role="status">{added && <p className="origin-add-done">{added}</p>}</div>
      </form>
    </section>
  );
};
