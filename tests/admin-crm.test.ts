import { describe, expect, it, vi } from 'vitest';
import { addCrmFollowUp, addCrmNote, completeCrmFollowUp, updateEnquiry, type EnquiryVersion } from '../src/services/admin-crm';

const version: EnquiryVersion = { id: 'enquiry', status: 'new', assigned_to: null, branch_id: null, updated_at: '2026-11-29T10:00:00Z' };
const note = { id: 'request', enquiry_id: 'enquiry', author_id: 'admin', body: 'Called customer', is_internal: true, created_at: version.updated_at };
const follow = { id: 'request', enquiry_id: 'enquiry', staff_id: 'admin', due_at: '2026-12-01T10:00:00Z', completed_at: null, outcome: null };
const response = (data: unknown) => vi.fn().mockResolvedValue({ data, error: null });

describe('administrator CRM migration 029 contract', () => {
  it('updates only intended fields with the original version', async () => {
    const rpc = response({ ...version, status: 'contacted' });
    await expect(updateEnquiry(rpc, version, { status: 'contacted' })).resolves.toMatchObject({ status: 'contacted' });
    expect(rpc).toHaveBeenCalledWith('admin_update_enquiry', { p_enquiry_id: version.id, p_expected_updated_at: version.updated_at, p_changes: { status: 'contacted' } });
  });
  it('rejects a mismatched assignment or missing version', async () => {
    await expect(updateEnquiry(response({ ...version, assigned_to: 'other' }), version, { assigned_to: 'staff' })).rejects.toMatchObject({ ambiguous: true });
    await expect(updateEnquiry(response({ ...version, updated_at: null }), version, { status: 'new' })).rejects.toMatchObject({ ambiguous: true });
  });
  it('treats conflicts and permission failures as rejected operations', async () => {
    for (const code of ['40001','42501','22023']) {
      const rpc = vi.fn().mockResolvedValue({ data: null, error: { code } });
      await expect(updateEnquiry(rpc,version,{status:'closed'})).rejects.toMatchObject({ ambiguous: false });
    }
  });
  it('sends the note request ID and validates the author and internal flag', async () => {
    const rpc = response(note);
    await expect(addCrmNote(rpc,'enquiry','request','admin',' Called customer ')).resolves.toEqual(note);
    expect(rpc).toHaveBeenCalledWith('admin_add_enquiry_note',{p_enquiry_id:'enquiry',p_request_id:'request',p_body:'Called customer'});
    await expect(addCrmNote(response({...note,is_internal:false}),'enquiry','request','admin',note.body)).rejects.toMatchObject({ambiguous:true});
    await expect(addCrmNote(response({...note,author_id:'other'}),'enquiry','request','admin',note.body)).rejects.toMatchObject({ambiguous:true});
  });
  it('retains the caller-provided request ID across a lost response and retry', async () => {
    const rpc = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({data:note,error:null});
    await expect(addCrmNote(rpc,'enquiry','request','admin',note.body)).rejects.toMatchObject({ambiguous:true});
    await expect(addCrmNote(rpc,'enquiry','request','admin',note.body)).resolves.toEqual(note);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  });
  it('validates the due time including equivalent offsets', async () => {
    const rpc = response({...follow,due_at:'2026-12-01T12:00:00+02:00'});
    await expect(addCrmFollowUp(rpc,'enquiry','request','admin',follow.due_at)).resolves.toMatchObject({id:'request'});
    expect(rpc).toHaveBeenCalledWith('admin_add_enquiry_follow_up',{p_enquiry_id:'enquiry',p_request_id:'request',p_due_at:follow.due_at});
    await expect(addCrmFollowUp(response({...follow,due_at:version.updated_at}),'enquiry','request','admin',follow.due_at)).rejects.toMatchObject({ambiguous:true});
  });
  it('confirms completion only for the intended enquiry, follow-up and outcome', async () => {
    const completed = {...follow,completed_at:version.updated_at,outcome:'Spoke to customer'};
    const rpc = response(completed);
    await expect(completeCrmFollowUp(rpc,follow,'Spoke to customer')).resolves.toEqual(completed);
    expect(rpc).toHaveBeenCalledWith('admin_complete_enquiry_follow_up',{p_enquiry_id:'enquiry',p_follow_up_id:'request',p_outcome:'Spoke to customer'});
    await expect(completeCrmFollowUp(response({...completed,enquiry_id:'other'}),follow,'Spoke to customer')).rejects.toMatchObject({ambiguous:true});
    await expect(completeCrmFollowUp(response(follow),follow,'Spoke to customer')).rejects.toMatchObject({ambiguous:true});
  });
  it('rejects malformed or absent success responses', async () => {
    for (const data of [null, [], {}, true]) await expect(updateEnquiry(response(data),version,{status:'closed'})).rejects.toMatchObject({ambiguous:true});
  });
});
