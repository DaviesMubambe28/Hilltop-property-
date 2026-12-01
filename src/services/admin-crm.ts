// Migration 029 contract. Keep public enquiry submission separate.
export const enquiryStatuses = ['new', 'contacted', 'qualified', 'closed', 'spam'] as const;
export type EnquiryStatus = typeof enquiryStatuses[number];
export type EnquiryChanges = { status?: EnquiryStatus; assigned_to?: string | null; branch_id?: string | null };
export type EnquiryVersion = { id: string; status: EnquiryStatus; assigned_to: string | null; branch_id: string | null; updated_at: string };
export type CrmNote = { id: string; enquiry_id: string; author_id: string; body: string; is_internal: boolean; created_at: string };
export type CrmFollowUp = { id: string; enquiry_id: string; staff_id: string; due_at: string; completed_at: string | null; outcome: string | null };
export type CrmRpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
export class CrmMutationError extends Error {
  constructor(message: string, readonly ambiguous: boolean) { super(message); }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unconfirmed();
  return value as Record<string, unknown>;
}
function unconfirmed() { return new CrmMutationError('The save could not be confirmed. Retry the same request before changing its values.', true); }
function timestamp(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function nullableString(value: unknown): boolean { return value === null || typeof value === 'string'; }
async function call(rpc: CrmRpc, name: string, args: Record<string, unknown>) {
  let result: Awaited<ReturnType<CrmRpc>>;
  try { result = await rpc(name, args); } catch { throw unconfirmed(); }
  if (result.error) {
    switch (result.error.code) {
      case '40001': throw new CrmMutationError('This record changed on the server. Review the latest record before saving again.', false);
      case '42501': throw new CrmMutationError('Administrator permission is required.', false);
      case '22023': case '22P02': throw new CrmMutationError('The server rejected these values. Check the form and try again.', false);
      case '23505': throw new CrmMutationError('This request conflicts with an existing record. Review the enquiry before retrying.', false);
      case 'P0002': throw new CrmMutationError('The record no longer exists. Refresh the enquiry.', false);
      default: throw unconfirmed();
    }
  }
  return record(result.data);
}
export async function updateEnquiry(rpc: CrmRpc, previous: EnquiryVersion, changes: EnquiryChanges): Promise<EnquiryVersion> {
  const row = await call(rpc, 'admin_update_enquiry', { p_enquiry_id: previous.id, p_expected_updated_at: previous.updated_at, p_changes: changes });
  const expected = { ...previous, ...changes };
  if (row.id !== previous.id || row.status !== expected.status || row.assigned_to !== expected.assigned_to || row.branch_id !== expected.branch_id || !timestamp(row.updated_at)) throw unconfirmed();
  return row as EnquiryVersion;
}
export async function addCrmNote(rpc: CrmRpc, enquiryId: string, requestId: string, staffId: string, body: string): Promise<CrmNote> {
  const row = await call(rpc, 'admin_add_enquiry_note', { p_enquiry_id: enquiryId, p_request_id: requestId, p_body: body.trim() });
  if (row.id !== requestId || row.enquiry_id !== enquiryId || row.author_id !== staffId || row.body !== body.trim() || row.is_internal !== true || !timestamp(row.created_at)) throw unconfirmed();
  return row as CrmNote;
}
export async function addCrmFollowUp(rpc: CrmRpc, enquiryId: string, requestId: string, staffId: string, dueAt: string): Promise<CrmFollowUp> {
  const row = await call(rpc, 'admin_add_enquiry_follow_up', { p_enquiry_id: enquiryId, p_request_id: requestId, p_due_at: dueAt });
  if (row.id !== requestId || row.enquiry_id !== enquiryId || row.staff_id !== staffId || !timestamp(row.due_at) || Date.parse(row.due_at) !== Date.parse(dueAt) || !(row.completed_at === null || timestamp(row.completed_at)) || !nullableString(row.outcome)) throw unconfirmed();
  return row as CrmFollowUp;
}
export async function completeCrmFollowUp(rpc: CrmRpc, previous: CrmFollowUp, outcome: string): Promise<CrmFollowUp> {
  const row = await call(rpc, 'admin_complete_enquiry_follow_up', { p_enquiry_id: previous.enquiry_id, p_follow_up_id: previous.id, p_outcome: outcome.trim() });
  if (row.id !== previous.id || row.enquiry_id !== previous.enquiry_id || row.staff_id !== previous.staff_id || !timestamp(row.due_at) || Date.parse(row.due_at) !== Date.parse(previous.due_at) || !timestamp(row.completed_at) || row.outcome !== outcome.trim()) throw unconfirmed();
  return row as CrmFollowUp;
}
