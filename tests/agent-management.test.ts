import { describe, expect, it } from 'vitest';
import { filterAgents, isInvitationReceipt, matchesAgentDetails, type AgentDirectoryRow } from '../src/services/agent-management';
const base: AgentDirectoryRow={id:'a',profile_id:'p',name:'Mwamba Chanda',email:'agent@example.invalid',phone:'0970000000',title:'Consultant',is_published:false,branch:{name:'Lusaka'},profile:{is_active:true}};
const rows=[base,{...base,id:'b',name:'Other agent',profile:{is_active:false}},{...base,id:'c',name:'Unknown',profile:null}];
describe('agent management contracts',()=>{
  it('searches contact and branch case insensitively',()=>{expect(filterAgents(rows,' MWAMBA ','all')).toEqual([base]);expect(filterAgents(rows,'lusaka','all')).toHaveLength(3);});
  it('combines search and access filters',()=>expect(filterAgents(rows,'0970','inactive').map(row=>row.id)).toEqual(['b']));
  it('distinguishes missing access data from inactive accounts',()=>expect(filterAgents(rows,'','unknown').map(row=>row.id)).toEqual(['c']));
  it('rejects partial and malformed invitation receipts',()=>{expect(isInvitationReceipt({agentId:'a'})).toBe(false);expect(isInvitationReceipt({agentId:crypto.randomUUID(),userId:'invalid'})).toBe(false);});
  it('requires both identifiers and no error',()=>{const receipt={agentId:crypto.randomUUID(),userId:crypto.randomUUID()};expect(isInvitationReceipt(receipt)).toBe(true);expect(isInvitationReceipt({...receipt,error:'failed'})).toBe(false);});
  it('validates all persisted contact fields and identity',()=>{const details={name:'Agent',title:null,email:null,phone:null,bio:null};expect(matchesAgentDetails({id:'a',...details},'a',details)).toBe(true);expect(matchesAgentDetails({id:'b',...details},'a',details)).toBe(false);expect(matchesAgentDetails({id:'a',...details,phone:'other'},'a',details)).toBe(false);});
});
