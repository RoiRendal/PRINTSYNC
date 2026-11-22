import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../../shared/errors.js';
import { deleteAuditLog } from './audit.service.js';

const input = {
  id: '10000000-0000-4000-8000-000000000001',
  actorId: '20000000-0000-4000-8000-000000000002',
  branchId: '30000000-0000-4000-8000-000000000003',
  canViewAllBranches: false,
};

function clientReturning(data: boolean | null, error: { message: string } | null = null) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data, error };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test('deleteAuditLog calls the atomic RPC with the authenticated actor and branch scope', async () => {
  const { client, calls } = clientReturning(true);

  assert.equal(await deleteAuditLog(client, input), true);
  assert.deepEqual(calls, [{
    name: 'delete_audit_log',
    args: {
      p_log_id: input.id,
      p_actor_id: input.actorId,
      p_branch_id: input.branchId,
      p_can_view_all_branches: false,
      p_ip_address: null,
      p_user_agent: null,
      p_request_id: null,
    },
  }]);
});

test('deleteAuditLog reports an out-of-scope or already deleted row as not deleted', async () => {
  const { client } = clientReturning(false);
  assert.equal(await deleteAuditLog(client, input), false);
});

test('deleteAuditLog surfaces database failures without reporting success', async () => {
  const { client } = clientReturning(null, { message: 'transaction failed' });
  await assert.rejects(
    deleteAuditLog(client, input),
    (error: unknown) => error instanceof AppError && error.statusCode === 503 && error.code === 'AUDIT_LOG_DELETE_FAILED',
  );
});
