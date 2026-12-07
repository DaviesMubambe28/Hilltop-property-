export interface RecentProperty {
  slug:string;
  title:string;
  viewedAt:number;
}

export function readRecentlyViewed(storage?:Storage):RecentProperty[]{
  try{
    const value:unknown=JSON.parse((storage??window.localStorage).getItem('hilltop_recently_viewed')??'[]');
    return Array.isArray(value)?value.filter((item):item is RecentProperty=>item!==null&&typeof item==='object'&&
      typeof item.slug==='string'&&typeof item.title==='string'&&Number.isFinite(item.viewedAt)):[];
  }catch{return [];}
}

export function recordRecentlyViewed(slug:string,title:string,storage?:Storage,max=8):RecentProperty[]{
  if(!slug||!title||!Number.isSafeInteger(max)||max<1)return [];
  try{
    const store=storage ?? window.localStorage;
    let parsed:unknown;
    let existing:string|null;
    try{existing=store.getItem('hilltop_recently_viewed');}
    catch{return [];}
    try{parsed=JSON.parse(existing??'[]');}catch{parsed=[];}
    const records=Array.isArray(parsed)?parsed:[];
    const safe=records.filter((value):value is RecentProperty=>value!==null&&typeof value==='object'&&
      typeof (value as RecentProperty).slug==='string'&&typeof (value as RecentProperty).title==='string'&&
      Number.isFinite((value as RecentProperty).viewedAt));
    const next=[{slug,title,viewedAt:Date.now()},...safe.filter(value=>value.slug!==slug)].slice(0,Math.min(max,20));
    try{store.setItem('hilltop_recently_viewed',JSON.stringify(next));}catch{/* optional feature */}
    return next;
  }catch{return [];}
}

export function clearRecentlyViewed(storage?:Storage):void{
  try{(storage??window.localStorage).removeItem('hilltop_recently_viewed');}catch{/* optional feature */}
}
