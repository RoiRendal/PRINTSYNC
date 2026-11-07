import { useCallback, useEffect, useRef, useState } from 'react';
import { customersApi } from '../../customers/api/customersApi';
import type { Customer } from '../../customers/types';
import { describeApiError } from '../../../shared/api/errors';
import { subscribeToDataChanges } from '../../../shared/store/dataEvents';

/** The till needs the entire branch directory, independent of the Customers page. */
export function usePOSCustomers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    try {
      const result = await customersApi.listAll();
      if (request === generation.current) { setCustomers(result); setError(null); }
    } catch (cause) {
      if (request === generation.current) setError(describeApiError(cause, 'Customers could not be loaded.'));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsubscribe = subscribeToDataChanges((domains) => {
      if (domains.includes('customers')) void refresh();
    });
    return () => { generation.current += 1; unsubscribe(); };
  }, [refresh]);
  return { customers, loading, error, refresh };
}
