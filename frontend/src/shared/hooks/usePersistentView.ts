import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../app/stores/useAuthStore';

/** Persist a view choice per signed-in user while allowing an explicit URL override. */
export function usePersistentView<T extends string>(
  paramName: string,
  storageName: string,
  defaultValue: T,
  allowedValues: readonly T[],
) {
  const [searchParams, setSearchParams] = useSearchParams();
  const userId = useAuthStore((state) => state.currentUser?.id ?? '');
  const storageKey = `printsync:view:${userId || 'anonymous'}:${storageName}`;
  const urlValue = searchParams.get(paramName);
  const isAllowed = useCallback(
    (value: string | null): value is T => value !== null && allowedValues.includes(value as T),
    [allowedValues],
  );
  const savedValue = useMemo(() => {
    try {
      const value = window.localStorage.getItem(storageKey);
      return isAllowed(value) ? value : defaultValue;
    } catch {
      return defaultValue;
    }
  }, [storageKey, isAllowed, defaultValue]);
  const [sessionValue, setSessionValue] = useState<{ storageKey: string; value: T } | null>(null);
  const value = isAllowed(urlValue)
    ? urlValue
    : sessionValue?.storageKey === storageKey
      ? sessionValue.value
      : savedValue;

  const setValue = useCallback((next: T) => {
    setSessionValue({ storageKey, value: next });
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // Keep the current page usable when browser storage is unavailable.
    }
    setSearchParams((previous) => {
      const nextParams = new URLSearchParams(previous);
      nextParams.delete(paramName);
      return nextParams;
    }, { replace: false });
  }, [storageKey, paramName, setSearchParams]);

  return [value, setValue] as const;
}
