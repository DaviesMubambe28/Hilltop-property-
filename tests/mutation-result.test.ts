import { describe,it,expect } from 'vitest';
import { requirePersisted } from '../src/services/mutation-result';

describe('persistence contract',()=>{
  it('returns the confirmed row',()=>expect(requirePersisted({data:{id:'a'},error:null},'failed')).toEqual({id:'a'}));
  it('rejects zero returned rows',()=>expect(()=>requirePersisted({data:null,error:null},'failed')).toThrow('failed'));
  it('rejects server failures',()=>expect(()=>requirePersisted({data:{id:'a'},error:{code:'42501'}},'failed')).toThrow('failed'));
});
