import {describe,it,expect} from 'vitest';
import {recordRecentlyViewed,clearRecentlyViewed} from '../src/recently-viewed';

function memoryStorage():Storage{
  const values=new Map<string,string>();
  return {length:0,key:()=>null,getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value)},removeItem:key=>{values.delete(key)},clear:()=>values.clear()} as Storage;
}

describe('recently viewed',()=>{
  it('deduplicates and bounds entries',()=>{
    const storage=memoryStorage();
    recordRecentlyViewed('a','A',storage,2);
    recordRecentlyViewed('b','B',storage,2);
    expect(recordRecentlyViewed('a','A',storage,2).map(item=>item.slug)).toEqual(['a','b']);
  });
  it('clears entries',()=>{
    const storage=memoryStorage();
    recordRecentlyViewed('a','A',storage);
    clearRecentlyViewed(storage);
    expect(storage.getItem('hilltop_recently_viewed')).toBeNull();
  });
  it('ignores null, object and corrupt JSON data',()=>{
    const storage=memoryStorage();
    storage.setItem('hilltop_recently_viewed','null');
    expect(recordRecentlyViewed('a','A',storage)).toHaveLength(1);
    storage.setItem('hilltop_recently_viewed','{bad');
    expect(recordRecentlyViewed('b','B',storage)).toHaveLength(1);
  });
  it('returns no entries when storage is blocked',()=>{
    const storage={
      getItem:()=>{throw new Error('blocked');},
      setItem:()=>{throw new Error('blocked');},
      removeItem:()=>{throw new Error('blocked');},
    } as unknown as Storage;
    expect(recordRecentlyViewed('a','A',storage)).toEqual([]);
    expect(()=>clearRecentlyViewed(storage)).not.toThrow();
  });
});
