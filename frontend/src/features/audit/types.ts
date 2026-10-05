// The audit-log record and its list result are the shared contract; re-export them
// so the viewer and the API cannot drift.
//
// The action and entity *codes* are deliberately NOT typed here. They used to be
// two unions, but both had quietly fallen to roughly a third of what the backend
// actually writes, and being typed as `string`-widening unions they still
// compiled — so they read as authoritative while being wrong. `labels.ts` is now
// the single list, and it is a `Record` with a fallback rather than a union,
// because a code this client has not been updated for must still render as
// English instead of failing to compile.
import type { AuditLogRecord, ListAuditLogsResult } from '@printsync/shared-types';

export type { AuditLogRecord, ListAuditLogsResult };

export type AuditLogListResult = ListAuditLogsResult;
