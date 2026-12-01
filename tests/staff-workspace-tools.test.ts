import {describe,expect,it} from 'vitest';
import {matchesWorkspaceSearch,matchesSavedFields,invitationEvidence,followUpState,requireEditorProfile} from '../src/staff-workspace-tools';
describe('staff workspace helpers',()=>{
  it('matches multiple search terms across fields',()=>expect(matchesWorkspaceSearch(['Lusaka','HP-001'],'hp lusaka')).toBe(true));
  it('rejects missing search terms',()=>expect(matchesWorkspaceSearch(['Lusaka'],'Ndola')).toBe(false));
  it('accepts blank search',()=>expect(matchesWorkspaceSearch([null],' ')).toBe(true));
  it('rejects a mismatched persisted value',()=>expect(matchesSavedFields({id:'a',title:'Old'},{id:'a',title:'New'})).toBe(false));
  it('confirms exact expected fields',()=>expect(matchesSavedFields({id:'a',title:'New',extra:1},{id:'a',title:'New'})).toBe(true));
  it('does not equate invitation issuance with acceptance',()=>expect(invitationEvidence({invited_at:'2026-01-01'})).toBe('Invitation recorded'));
  it('reports unavailable evidence honestly',()=>expect(invitationEvidence(undefined)).toBe('Unavailable'));
  it('labels sign-in evidence without claiming password setup',()=>expect(invitationEvidence({last_sign_in_at:'2026-01-01'})).toBe('Sign-in recorded'));
  it('distinguishes overdue and completed',()=>{expect(followUpState(null,'2026-01-01',Date.parse('2026-01-02'))).toBe('Overdue');expect(followUpState('2026-01-01','2026-01-01')).toBe('Completed');});
  it('handles invalid due dates',()=>expect(followUpState(null,'invalid')).toBe('Date unavailable'));
});

describe('editor profile response validation', () => {
  it('accepts the matching profile with a nullable phone', () => expect(requireEditorProfile({id:'editor-1',full_name:'Editor User',phone:null},'editor-1')).toEqual({id:'editor-1',full_name:'Editor User',phone:null}));
  it('accepts a valid phone string', () => expect(requireEditorProfile({id:'editor-1',full_name:'Editor User',phone:'123'},'editor-1').phone).toBe('123'));
  it('rejects null, arrays and missing fields', () => { for (const value of [null, [], {}, {id:'editor-1',full_name:'Editor User'}]) expect(() => requireEditorProfile(value,'editor-1')).toThrow(); });
  it('rejects a different or empty identity', () => { for (const id of ['editor-2','']) expect(() => requireEditorProfile({id:'editor-1',full_name:'Editor User',phone:null},id)).toThrow(); });
  it('rejects malformed profile fields', () => { for (const value of [{id:'editor-1',full_name:1,phone:null},{id:'editor-1',full_name:'Editor User',phone:123}]) expect(() => requireEditorProfile(value,'editor-1')).toThrow(); });
});
