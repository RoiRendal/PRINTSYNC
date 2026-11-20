import { useCallback, useEffect, useRef } from 'react';
import type { CreateOrder } from '../types';
import { createIdempotencyKey } from './useCheckoutAttemptKey';

interface SavedOrderAttempt { signature: string; key: string; payload: CreateOrder; resolved?: boolean }
const storageKey = (key: string) => `printsync:pos-order-attempt:v1:${key}`;
const attempts = new Map<string, SavedOrderAttempt>();

function load(key?: string): SavedOrderAttempt | undefined {
  if (!key) return;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null');
    if (saved?.signature && /^[0-9a-f-]{36}$/i.test(saved.key) && saved.payload?.customer && Array.isArray(saved.payload.lineItems)) return saved;
  } catch { /* a new attempt can still be made if no stored request exists */ }
}

/** Keeps custom-order retries tied to the exact request that may have committed. */
export function usePOSOrderAttemptKey(signature: string, draftKey?: string) {
  const attempt = useRef<SavedOrderAttempt | null>(null);
  const initializedForKey = useRef<string | undefined>(undefined);
  if (initializedForKey.current !== draftKey) {
    attempt.current = draftKey ? attempts.get(draftKey) ?? load(draftKey) ?? null : null;
    initializedForKey.current = draftKey;
  }
  useEffect(() => { attempt.current = draftKey ? attempts.get(draftKey) ?? load(draftKey) ?? null : null; }, [draftKey]);

  const beginAttempt = useCallback((payload: CreateOrder): CreateOrder => {
    const current = attempt.current;
    if (current && !current.resolved) {
      if (current.signature !== signature) throw new Error('A previous order request may have completed. Restore its original details and retry it first.');
      if (draftKey) {
        localStorage.setItem(storageKey(draftKey), JSON.stringify(current));
        attempts.set(draftKey, current);
      }
      return { ...current.payload, idempotencyKey: current.key };
    }
    const key = createIdempotencyKey();
    const saved = { signature, key, payload };
    if (draftKey) {
      localStorage.setItem(storageKey(draftKey), JSON.stringify(saved));
      attempts.set(draftKey, saved);
    }
    attempt.current = saved;
    return { ...payload, idempotencyKey: key };
  }, [draftKey, signature]);

  const completeAttempt = useCallback(() => {
    attempt.current = null;
    if (draftKey) { attempts.delete(draftKey); try { localStorage.removeItem(storageKey(draftKey)); } catch { /* safe to retry the idempotent request */ } }
  }, [draftKey]);
  const resolveRejection = useCallback(() => {
    if (!attempt.current) return;
    const resolved = { ...attempt.current, resolved: true };
    attempt.current = resolved;
    if (draftKey) { try { localStorage.setItem(storageKey(draftKey), JSON.stringify(resolved)); } catch { /* keep the in-memory state */ } attempts.set(draftKey, resolved); }
  }, [draftKey]);
  const hasPendingAttempt = () => attempt.current !== null && !attempt.current.resolved;
  return { beginAttempt, completeAttempt, resolveRejection, hasPendingAttempt };
}
