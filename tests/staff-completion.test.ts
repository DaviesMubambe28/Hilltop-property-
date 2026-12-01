import { describe, expect, it } from 'vitest';
import { parsePerformance, rate, validDraftSlug, moveImage, matchesImageOrder, requireContentDraft } from '../src/staff-completion';
const row={days:30,portfolio:4,published:2,enquiries:10,qualified:3,closed:2,spam:1,viewings:5,completed_viewings:2,follow_ups:6,completed_follow_ups:3};
describe('staff completion helpers',()=>{
  it('validates report counts',()=>expect(parsePerformance(row,30).qualified).toBe(3));
  it('rejects a stale period',()=>expect(()=>parsePerformance(row,90)).toThrow());
  it('rejects missing and negative counts',()=>{expect(()=>parsePerformance({},30)).toThrow();expect(()=>parsePerformance({...row,portfolio:-1},30)).toThrow();});
  it('rejects inconsistent counts',()=>expect(()=>parsePerformance({...row,completed_viewings:6},30)).toThrow());
  it('distinguishes unavailable denominator from zero percent',()=>{expect(rate(0,0)).toBe('Not applicable');expect(rate(0,5)).toBe('0.0%');expect(rate(1,3)).toBe('33.3%');});
  it('validates draft slugs',()=>{expect(validDraftSlug('buying-guide')).toBe(true);for(const v of ['', 'a--b','/admin','A B','a'.repeat(101)])expect(validDraftSlug(v)).toBe(false);});
  it('reorders without mutating the input',()=>{const ids=['a','b','c'];expect(moveImage(ids,1,-1)).toEqual(['b','a','c']);expect(ids).toEqual(['a','b','c']);});
  it('keeps order at boundaries',()=>expect(moveImage(['a','b'],0,-1)).toEqual(['a','b']));
  it('verifies exact returned gallery order',()=>{expect(matchesImageOrder({property_id:'p',order:['a','b']},'p',['a','b'])).toBe(true);expect(matchesImageOrder({property_id:'p',order:['b','a']},'p',['a','b'])).toBe(false);expect(matchesImageOrder({property_id:'q',order:['a','b']},'p',['a','b'])).toBe(false);});
});

const draft = {id:'draft-a', title:'Buying guide', slug:'buying-guide', body:'Body', excerpt:'Summary', meta_title:null, meta_description:'Description', is_published:false, updated_at:'2026-11-30T00:00:00.123456+00:00'};
describe('content draft response validation',()=>{
  it('accepts a valid article and preserves its exact version',()=>expect(requireContentDraft(draft,'articles','draft-a')).toEqual(draft));
  it('accepts a page without an excerpt',()=>{const page: Record<string, unknown> = {...draft}; delete page.excerpt; expect(requireContentDraft(page,'pages','draft-a')).toEqual({...page,excerpt:''});});
  it('rejects null and non-record responses',()=>{for(const value of [null,undefined,[],42])expect(()=>requireContentDraft(value,'pages','draft-a')).toThrow();});
  it('rejects published, mismatched and unconfirmed publication state',()=>{for(const value of [{...draft,is_published:true},{...draft,id:'draft-b'},{...draft,is_published:null}])expect(()=>requireContentDraft(value,'articles','draft-a')).toThrow();});
  it('rejects missing or invalid version timestamps',()=>{for(const updated_at of [null,'','invalid'])expect(()=>requireContentDraft({...draft,updated_at},'articles','draft-a')).toThrow();});
  it('rejects malformed content and SEO fields',()=>{for(const value of [{...draft,body:null},{...draft,excerpt:42},{...draft,meta_title:[]},{...draft,meta_description:undefined}])expect(()=>requireContentDraft(value,'articles','draft-a')).toThrow();});
});
