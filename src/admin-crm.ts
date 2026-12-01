import { branchValue } from './launch-scope';
import { requireSupabase } from './supabase';
import { safeText } from './validation';
import { lusakaDatetimeLocal, lusakaLocalToIso } from './lead-submission';
import { addCrmFollowUp, addCrmNote, completeCrmFollowUp, CrmMutationError, enquiryStatuses, updateEnquiry, type CrmFollowUp, type CrmNote, type EnquiryStatus, type EnquiryVersion, type CrmRpc } from './services/admin-crm';

type Listing = { reference: string; title: string };
type Enquiry = EnquiryVersion & { name: string; email: string; phone: string | null; type: string; created_at: string; property: Listing | null; message?: string };
type Staff = { id: string; full_name: string; role: string; is_active: boolean };
type Branch = { id: string; name: string };
type Note = CrmNote & { author?: { full_name: string } | null };
type Follow = CrmFollowUp & { staff?: { full_name: string } | null };
const fields = 'id,name,email,phone,type,status,created_at,assigned_to,branch_id,updated_at,property:properties(reference,title)';
const limit = 1000;
const esc = safeText;
function date(value: string) {
  return Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('en-ZM', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lusaka' }).format(new Date(value)) : 'Unavailable';
}
function statusOptions(selected: string) { return enquiryStatuses.map(value => `<option value="${value}"${value === selected ? ' selected' : ''}>${value}</option>`).join(''); }
function options(items: { id: string; label: string }[], selected: string | null, empty: string) {
  return `<option value=""${!selected ? ' selected' : ''}>${empty}</option>${selected && !items.some(item => item.id === selected) ? `<option value="${esc(selected)}" selected>Current assignment (not eligible for new assignment)</option>` : ''}${items.map(item => `<option value="${esc(item.id)}"${item.id === selected ? ' selected' : ''}>${esc(item.label)}</option>`).join('')}`;
}
function textValue(form: HTMLFormElement, field: string) { return String(new FormData(form).get(field) ?? '').trim(); }
function checkedDate(value: string) {
  const iso = lusakaLocalToIso(value);
  if (lusakaDatetimeLocal(iso) !== value) throw new Error('Choose a valid date and time in Zambia.');
  return iso;
}

export function createAdminCrm(client: ReturnType<typeof requireSupabase>, staffId: string, current: () => boolean) {
  const panel = document.querySelector<HTMLElement>('[data-panel="enquiries"]')!;
  const list = panel.querySelector<HTMLElement>('#enquiry-admin-list')!;
  const detail = panel.querySelector<HTMLElement>('#enquiry-detail')!;
  const summary = panel.querySelector<HTMLElement>('#crm-summary')!;
  const feedback = panel.querySelector<HTMLElement>('#crm-feedback')!;
  const filters = panel.querySelector<HTMLFormElement>('#crm-filters')!;
  const rpc: CrmRpc = (name, args) => client.rpc(name, args);
  let rows: Enquiry[] = [];
  let loaded = false;
  let truncated = false;
  let loading = false;
  let listVersion = 0;
  let selected: Enquiry | null = null;
  let detailRequest = 0;
  let busy = false;
  let notes: Note[] = [];
  let follows: Follow[] = [];
  // Request IDs remain bound to the original payload after an uncertain response.
  const pending = new Map<string, { id: string; value: string }>();
  const uncertainCompletions = new Map<string, string>();
  const tell = (value: string, kind = 'info') => { if (current()) { feedback.textContent = value; feedback.dataset.kind = kind; } };
  const errorText = (error: unknown) => error instanceof Error ? error.message : 'The CRM request failed. Please retry.';
  const renderList = () => {
    if (!current() || !loaded) return;
    const query = textValue(filters, 'query').toLowerCase();
    const status = textValue(filters, 'status');
    const assignment = textValue(filters, 'assignment');
    const from = textValue(filters, 'from');
    const to = textValue(filters, 'to');
    const matches = rows.filter(row => {
      const day = lusakaDatetimeLocal(row.created_at).slice(0, 10);
      return (!query || [row.name, row.email, row.phone, row.property?.reference, row.property?.title].some(value => String(value ?? '').toLowerCase().includes(query))) && (!status || row.status === status) && (!assignment || (assignment === 'assigned' ? !!row.assigned_to : !row.assigned_to)) && (!from || day >= from) && (!to || day <= to);
    });
    summary.textContent = `${matches.length} matching · ${rows.length} loaded${truncated ? ' · newest 1,000 only; older records are not searched' : ''}`;
    list.innerHTML = matches.length ? `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Customer</th><th>Property / type</th><th>Status</th><th>Assignment</th><th>Received (CAT)</th><th>Action</th></tr></thead><tbody>${matches.map(row => `<tr><td>${esc(row.name)}<br><small>${esc(row.email)} · ${esc(row.phone)}</small></td><td>${esc(row.property?.reference ?? row.type)}<br><small>${esc(row.property?.title)}</small></td><td>${esc(row.status)}</td><td>${row.assigned_to ? 'Assigned' : 'Unassigned'}</td><td>${esc(date(row.created_at))}</td><td><button type="button" data-crm-view="${esc(row.id)}">View</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="portal-state">No enquiries match these filters.</p>';
  };
  async function load() {
    if (!current() || loading || busy) return;
    loading = true;
    const version = listVersion;
    list.setAttribute('aria-busy', 'true');
    try {
      const result = await client.from('enquiries').select(fields, { count: 'exact' }).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
      if (result.error || !Array.isArray(result.data)) throw new Error('Enquiries could not be loaded.');
      if (!current() || version !== listVersion) return;
      rows = result.data as unknown as Enquiry[];
      truncated = typeof result.count === 'number' ? result.count > rows.length : rows.length >= limit;
      loaded = true;
      renderList();
    } finally { loading = false; list.removeAttribute('aria-busy'); }
  }
  function renderNotes() {
    const target = detail.querySelector<HTMLElement>('#crm-notes')!;
    target.innerHTML = notes.length ? [...notes].sort((a,b) => Date.parse(b.created_at)-Date.parse(a.created_at)).map(note => `<article class="crm-history"><p>${esc(note.body)}</p><small>${esc(note.author?.full_name ?? (note.author_id === staffId ? 'You' : 'Staff member'))} · ${esc(date(note.created_at))}</small></article>`).join('') : '<p>No internal notes.</p>';
  }
  function followMarkup(follow: Follow) {
    const status = follow.completed_at ? 'Completed' : Date.parse(follow.due_at) < Date.now() ? 'Overdue' : 'Scheduled';
    return `<article class="crm-history" data-crm-follow-row="${esc(follow.id)}"><p><strong>${status}</strong> · ${esc(date(follow.due_at))} · ${esc(follow.staff?.full_name ?? (follow.staff_id === staffId ? 'You' : 'Staff member'))}</p>${follow.completed_at ? `<p>${esc(follow.outcome)}</p><small>Completed ${esc(date(follow.completed_at))}</small>` : `<form data-crm-action="complete" data-follow-id="${esc(follow.id)}"><label>Outcome<textarea name="outcome" required maxlength="4000"></textarea></label><button type="submit">Complete follow-up</button></form>`}</article>`;
  }
  function renderFollows() {
    const target = detail.querySelector<HTMLElement>('#crm-follows')!;
    target.innerHTML = follows.length ? [...follows].sort((a,b) => Date.parse(a.due_at)-Date.parse(b.due_at)).map(followMarkup).join('') : '<p>No follow-ups.</p>';
  }
  function hasDraft() {
    if (!selected) return false;
    const routing = detail.querySelector<HTMLFormElement>('[data-crm-action="update"]');
    return !!(routing && (textValue(routing,'status') !== selected.status || (textValue(routing,'assigned_to') || null) !== selected.assigned_to || branchValue(selected.branch_id, routing.querySelector<HTMLSelectElement>('[name="branch_id"]')?.disabled === false, new FormData(routing).get('branch_id')) !== selected.branch_id)) || Array.from(detail.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea,input')).some(input => !!input.value.trim());
  }
  function canLeave() {
    if (busy) return false;
    if (selected && (pending.has(`${selected.id}:note`) || pending.has(`${selected.id}:follow`) || follows.some(f => uncertainCompletions.has(f.id)))) { tell('A CRM save is unconfirmed. Retry the original request before closing or refreshing this enquiry.', 'error'); return false; }
    return !hasDraft() || window.confirm('Discard unsaved CRM form changes?');
  }
  async function open(id: string) {
    if (!current() || !canLeave()) return;
    const token = ++detailRequest;
    selected = null;
    detail.hidden = false;
    detail.innerHTML = '<p role="status">Loading enquiry…</p><button type="button" data-crm-close>Close</button>';
    try {
      const [enquiry, staff, branches, agents, noteRows, followRows] = await Promise.all([
        client.from('enquiries').select(`${fields},message`).eq('id', id).single(),
        client.from('profiles').select('id,full_name,role,is_active').in('role',['agent','editor','admin']).order('full_name'),
        client.from('branches').select('id,name').eq('is_active',true).order('name'),
        client.from('agents').select('profile_id'),
        client.from('enquiry_notes').select('id,enquiry_id,author_id,body,is_internal,created_at,author:profiles(full_name)').eq('enquiry_id',id).eq('is_internal',true).order('created_at',{ascending:false}),
        client.from('follow_ups').select('id,enquiry_id,staff_id,due_at,completed_at,outcome,staff:profiles(full_name)').eq('enquiry_id',id).order('due_at'),
      ]);
      if (!current() || token !== detailRequest) return;
      if (enquiry.error || staff.error || agents.error || noteRows.error || followRows.error || !enquiry.data || !Array.isArray(staff.data) || !Array.isArray(agents.data) || !Array.isArray(noteRows.data) || !Array.isArray(followRows.data)) throw new Error('Enquiry details could not be loaded.');
      const item = enquiry.data as unknown as Enquiry;
      if (item.id !== id || !item.updated_at || !enquiryStatuses.includes(item.status)) throw new Error('Enquiry version could not be verified.');
      selected = item;
      notes = noteRows.data as unknown as Note[];
      follows = followRows.data as unknown as Follow[];
      const eligibleAgents = new Set(agents.data.map(agent => agent.profile_id));
      const staffOptions = (staff.data as unknown as Staff[]).filter(person => person.is_active && (person.role !== 'agent' || eligibleAgents.has(person.id))).map(person => ({ id:person.id, label:`${person.full_name} (${person.role})` }));
      const branchAvailable = !branches.error && Array.isArray(branches.data);
      const branchOptions = branchAvailable ? (branches.data as unknown as Branch[]).map(branch => ({ id:branch.id,label:branch.name })) : [];
      detail.innerHTML = `<article class="crm-detail"><div class="crm-heading"><div><p class="eyebrow">Enquiry details</p><h2 tabindex="-1">${esc(item.name)}</h2><p>${esc(item.email)} · ${esc(item.phone ?? 'No phone')} · ${esc(date(item.created_at))} CAT</p></div><div><button type="button" data-crm-refresh="${esc(id)}">Refresh details</button> <button type="button" data-crm-close>Close</button></div></div><p><strong>${esc(item.property?.reference ?? 'General enquiry')}</strong> ${esc(item.property?.title)}</p><p class="crm-message">${esc(item.message)}</p><section><h3>Status and assignment</h3><form class="crm-routing" data-crm-action="update"><label>Status<select name="status" aria-label="Status">${statusOptions(item.status)}</select></label><label>Assigned staff<select name="assigned_to" aria-label="Assigned staff">${options(staffOptions,item.assigned_to,'Unassigned')}</select></label><label>Branch<select name="branch_id" aria-label="Branch" ${branchAvailable?'':'disabled'}>${options(branchOptions,item.branch_id,'Unrouted')}</select></label>${branchAvailable?'':'<p role="status">Branch lookup unavailable. Existing branch assignment will be preserved.</p>'}<button type="submit">Save enquiry</button></form></section><section><h3>Internal notes</h3><div id="crm-notes"></div><form data-crm-action="note"><label>New internal note<textarea name="body" required maxlength="4000"></textarea></label><button type="submit">Add note</button></form></section><section><h3>Follow-ups</h3><p>All times are Zambia time (CAT). New follow-ups belong to the signed-in administrator.</p><div id="crm-follows"></div><form data-crm-action="follow"><label>Due date and time (CAT)<input type="datetime-local" name="due_at" required></label><button type="submit">Schedule follow-up</button></form></section></article>`;
      renderNotes(); renderFollows();
      detail.querySelector<HTMLElement>('h2')?.focus();
    } catch (error) {
      if (!current() || token !== detailRequest) return;
      detail.innerHTML = `<p role="alert">${esc(errorText(error))}</p><button type="button" data-crm-refresh="${esc(id)}">Retry details</button> <button type="button" data-crm-close>Close</button>`;
    }
  }
  function request(key: string, value: string) {
    const previous = pending.get(key);
    if (previous && previous.value !== value) throw new Error('The previous save is unconfirmed. Restore its original value and retry.');
    if (previous) return previous.id;
    const id = crypto.randomUUID();
    pending.set(key, { id, value });
    return id;
  }
  async function mutate(form: HTMLFormElement) {
    if (!current() || busy || !selected || !detail.contains(form)) return;
    const item = selected;
    const action = form.dataset.crmAction;
    const data = new FormData(form);
    const branchAvailable = form.querySelector<HTMLSelectElement>('[name="branch_id"]')?.disabled === false;
    const controls = Array.from(detail.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement>('input,textarea,select,button')).filter(control => !control.disabled);
    // Read FormData before disabling controls, then block all concurrent detail writes.
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    detail.setAttribute('aria-busy','true');
    let key: string | undefined;
    let submittedRequest = false;
    try {
      const value = (field: string) => String(data.get(field) ?? '').trim();
      const body = (field: string) => { const v = value(field); if (!v || [...v].length > 4000) throw new Error('Enter between 1 and 4000 characters.'); return v; };
      if (action === 'update') {
        const status = value('status') as EnquiryStatus;
        if (!enquiryStatuses.includes(status)) throw new Error('Choose a valid status.');
        const assigned_to = value('assigned_to') || null;
        const branch_id = branchValue(item.branch_id, branchAvailable, data.get('branch_id'));
        const changes = { ...(status !== item.status ? { status } : {}), ...(assigned_to !== item.assigned_to ? { assigned_to } : {}), ...(branch_id !== item.branch_id ? { branch_id } : {}) };
        if (!Object.keys(changes).length) { tell('No changes to save.'); return; }
        const saved = await updateEnquiry(rpc,item,changes);
        if (!current()) return;
        selected = { ...item, ...saved };
        ++listVersion;
        rows = rows.map(row => row.id === item.id ? { ...row, ...saved } : row);
        renderList(); tell('Enquiry saved.','success');
      } else if (action === 'note') {
        const text = body('body'); key = `${item.id}:note`;
        const id = request(key,text); submittedRequest = true;
        const saved = await addCrmNote(rpc,item.id,id,staffId,text);
        pending.delete(key);
        if (!current()) return;
        notes = [...notes.filter(note => note.id !== saved.id),saved]; renderNotes(); form.reset(); tell('Internal note saved.','success');
      } else if (action === 'follow') {
        const due = checkedDate(value('due_at')); key = `${item.id}:follow`;
        if (!pending.has(key) && Date.parse(due) <= Date.now()) throw new Error('Choose a future follow-up time.');
        const id = request(key,due); submittedRequest = true;
        const saved = await addCrmFollowUp(rpc,item.id,id,staffId,due);
        pending.delete(key);
        if (!current()) return;
        follows = [...follows.filter(follow => follow.id !== saved.id),saved];
        const target = detail.querySelector<HTMLElement>('#crm-follows')!;
        if (target.querySelector('.crm-history')) target.insertAdjacentHTML('beforeend',followMarkup(saved)); else renderFollows();
        form.reset(); tell('Follow-up scheduled.','success');
      } else if (action === 'complete') {
        const follow = follows.find(f => f.id === form.dataset.followId);
        if (!follow || follow.completed_at) throw new Error('This follow-up is no longer open.');
        const outcome = body('outcome');
        const previous = uncertainCompletions.get(follow.id);
        if (previous !== undefined && previous !== outcome) throw new Error('Restore the original outcome and retry the unconfirmed completion.');
        uncertainCompletions.set(follow.id,outcome);
        let saved: CrmFollowUp;
        try { saved = await completeCrmFollowUp(rpc,follow,outcome); } catch (error) { if (error instanceof CrmMutationError && !error.ambiguous) uncertainCompletions.delete(follow.id); throw error; }
        uncertainCompletions.delete(follow.id);
        if (!current()) return;
        const merged = { ...follow,...saved };
        follows = follows.map(f => f.id === saved.id ? merged : f);
        const article = form.closest<HTMLElement>('.crm-history'); if (article) article.outerHTML = followMarkup(merged);
        tell('Follow-up completed.','success');
      }
    } catch (error) {
      if (key && submittedRequest && error instanceof CrmMutationError && !error.ambiguous) pending.delete(key);
      tell(errorText(error),'error');
    } finally {
      busy = false; controls.forEach(control => { control.disabled = false; }); detail.removeAttribute('aria-busy');
    }
  }
  filters.addEventListener('submit', event => { event.preventDefault(); renderList(); });
  filters.addEventListener('input', renderList);
  filters.addEventListener('reset', () => queueMicrotask(renderList));
  panel.addEventListener('click', event => {
    const target = event.target as HTMLElement;
    const view = target.closest<HTMLElement>('[data-crm-view],[data-crm-refresh]');
    if (view) void open(view.dataset.crmView ?? view.dataset.crmRefresh!);
    if (target.closest('[data-crm-close]') && canLeave()) { ++detailRequest; selected = null; detail.hidden = true; detail.replaceChildren(); }
    if (target.closest('[data-crm-reload]') && !busy) void load().catch(error => tell(errorText(error),'error'));
  });
  detail.addEventListener('submit', event => { const form = event.target as HTMLFormElement; if (form.dataset.crmAction) { event.preventDefault(); void mutate(form); } });
  return { load };
}
