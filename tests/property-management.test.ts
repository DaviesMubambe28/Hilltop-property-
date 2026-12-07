import {beforeEach,describe,expect,it,vi} from 'vitest';

const mock=vi.hoisted(()=>({rpc:vi.fn(),single:vi.fn(),upload:vi.fn(),from:vi.fn(),maybeSingle:vi.fn()}));
vi.mock('../src/supabase',()=>({requireSupabase:()=>({
  rpc:mock.rpc,
  storage:{from:()=>({upload:mock.upload})},
  from:mock.from,
})}));
import {finalizeDraft,uploadDraftPhotos,recoverDraft,validatePhotoSelection, type ManagedDraftImage} from '../src/services/property-management';

beforeEach(()=>{vi.resetAllMocks();mock.rpc.mockReturnValue({single:mock.single});});

describe('finalize draft',()=>{
  it('uses exact RPC contract and validates submitted result',async()=>{
    mock.single.mockResolvedValue({data:{saved_property_id:'p',version:'v2',review_state:'submitted'},error:null});
    await expect(finalizeDraft('p','v1',['a','a'],[],true)).resolves.toMatchObject({version:'v2'});
    expect(mock.rpc).toHaveBeenCalledWith('finalize_property_draft',{p_property_id:'p',p_expected_updated_at:'v1',p_amenities:['a'],p_images:[],p_submit:true});
  });
  it('rejects unconfirmed submission',async()=>{
    mock.single.mockResolvedValue({data:{saved_property_id:'p',version:'v2',review_state:'draft'},error:null});
    await expect(finalizeDraft('p','v1',[],[],true)).rejects.toThrow();
  });
  it('rejects a different listing',async()=>{
    mock.single.mockResolvedValue({data:{saved_property_id:'other',version:'v2',review_state:'submitted'},error:null});
    await expect(finalizeDraft('p','v1',[],[],true)).rejects.toThrow();
  });
  it('recovers a lost RPC response only after persisted listing, image and amenity metadata match',async()=>{
    mock.single.mockResolvedValue({data:null,error:{code:'PGRST202'},status:404});
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:{id:'p',updated_at:'v2',review_status:'submitted'},error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>({order:()=>Promise.resolve({data:[{storage_path:'p/photo.jpg',alt_text:'Home property photograph',position:0,is_primary:true}],error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>Promise.resolve({data:[{amenity_id:'amenity-1'}],error:null})}),
    });

    await expect(finalizeDraft('p','v1',['amenity-1'],[
      {path:'p/photo.jpg',alt:'Home property photograph',primary:true},
    ],true)).resolves.toEqual({saved_property_id:'p',version:'v2',review_state:'submitted'});
  });
  it('does not treat a recovered RPC response as success when image metadata differs',async()=>{
    mock.single.mockResolvedValue({data:null,error:{code:'PGRST202'},status:404});
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:{id:'p',updated_at:'v2',review_status:'submitted'},error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>({order:()=>Promise.resolve({data:[{storage_path:'p/other.jpg',alt_text:'Home property photograph',position:0,is_primary:true}],error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>Promise.resolve({data:[{amenity_id:'amenity-1'}],error:null})}),
    });

    await expect(finalizeDraft('p','v1',['amenity-1'],[
      {path:'p/photo.jpg',alt:'Home property photograph',primary:true},
    ],true)).rejects.toThrow('not confirmed');
  });
  it('recovers a confirmed save when the RPC request rejects',async()=>{
    mock.single.mockRejectedValue(new Error('network'));
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:{id:'p',updated_at:'v2',review_status:'submitted'},error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>({order:()=>Promise.resolve({data:[{storage_path:'p/photo.jpg',alt_text:'Home property photograph',position:0,is_primary:true}],error:null})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>Promise.resolve({data:[{amenity_id:'amenity-1'}],error:null})}),
    });

    await expect(finalizeDraft('p','v1',['amenity-1'],[
      {path:'p/photo.jpg',alt:'Home property photograph',primary:true},
    ],true)).resolves.toMatchObject({version:'v2'});
  });
});

describe('upload draft photos',()=>{
  it('validates cumulative selection count, supported types and non-empty files',()=>{
    const valid=new File(['image'],'home.jpg',{type:'image/jpeg'});
    expect(validatePhotoSelection(29,[valid])).toEqual([valid]);
    expect(()=>validatePhotoSelection(30,[valid])).toThrow('at most 30');
    expect(()=>validatePhotoSelection(0,[new File([''], 'empty.jpg',{type:'image/jpeg'})])).toThrow('non-empty');
    expect(()=>validatePhotoSelection(0,[new File(['image'], 'home.gif',{type:'image/gif'})])).toThrow('JPG, PNG, WebP or AVIF');
  });
  it('records the first attempted path before an ambiguous upload and retains the file',async()=>{
    mock.upload.mockResolvedValue({error:{message:'network'}});
    const file=new File(['image'],'home.jpg',{type:'image/jpeg'});
    const image:ManagedDraftImage={id:'i',file,url:'blob:test',isPrimary:true};
    await expect(uploadDraftPhotos('p',[image],'Home')).rejects.toThrow();
    expect(image.pendingPath).toMatch(/^p\/[0-9a-f-]+-home\.jpg$/);
    expect(image.file).toBe(file);
    expect(image.storagePath).toBeUndefined();
  });
  it('uses a fresh path on retry instead of reusing an ambiguous path',async()=>{
    mock.upload.mockImplementationOnce(async()=>({error:{message:'network'}}));
    mock.upload.mockImplementationOnce(async(path:string)=>({data:{path},error:null}));
    const file=new File(['image'],'home.jpg',{type:'image/jpeg'});
    const image:ManagedDraftImage={id:'i',file,url:'blob:test',isPrimary:true};
    await expect(uploadDraftPhotos('p',[image],'Home')).rejects.toThrow();
    const firstPath=image.pendingPath;
    const photos=await uploadDraftPhotos('p',[image],'Home');
    expect(photos).toHaveLength(1);
    expect(mock.upload).toHaveBeenCalledTimes(2);
    expect(mock.upload.mock.calls[0][0]).toBe(firstPath);
    expect(mock.upload.mock.calls[1][0]).not.toBe(firstPath);
    expect(photos[0].path).toBe(mock.upload.mock.calls[1][0]);
    expect(image.file).toBeUndefined();
  });
  it('does not clear the file when storage rejects the request',async()=>{
    mock.upload.mockRejectedValue(new Error('network'));
    const file=new File(['image'],'home.jpg',{type:'image/jpeg'});
    const image:ManagedDraftImage={id:'i',file,url:'blob:test',isPrimary:true};
    await expect(uploadDraftPhotos('p',[image],'Home')).rejects.toThrow('not confirmed');
    expect(image.pendingPath).toMatch(/^p\/[0-9a-f-]+-home\.jpg$/);
    expect(image.file).toBe(file);
    expect(image.storagePath).toBeUndefined();
  });
  it('confirms that storage returned the intended path before adopting it',async()=>{
    mock.upload.mockResolvedValue({data:{path:'p/different.jpg'},error:null});
    const file=new File(['image'],'home.jpg',{type:'image/jpeg'});
    const image:ManagedDraftImage={id:'i',file,url:'blob:test',isPrimary:true};
    await expect(uploadDraftPhotos('p',[image],'Home')).rejects.toThrow('not confirmed');
    expect(image.file).toBe(file);
    expect(image.storagePath).toBeUndefined();
  });
  it('records confirmed uploaded paths in finalization metadata',async()=>{
    mock.upload.mockImplementation(async(path:string)=>({data:{path},error:null}));
    const file=new File(['image'],'home.jpg',{type:'image/jpeg'});
    const image:ManagedDraftImage={id:'i',file,url:'blob:test',isPrimary:true};
    const photos=await uploadDraftPhotos('p',[image],'Home');
    expect(photos).toHaveLength(1);
    expect(photos[0].path).toMatch(/^p\/[0-9a-f-]+-home\.jpg$/);
    expect(image.pendingPath).toBe(photos[0].path);
    expect(image.storagePath).toBe(photos[0].path);
    expect(image.file).toBeUndefined();
  });
});

describe('recover draft',()=>{
  it('adopts an existing owned draft with a verified version',async()=>{
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:{id:'p',created_by:'u',updated_at:'v2',status:'draft',review_status:'draft'},error:null})})}),
    });
    await expect(recoverDraft('p','u',{title:'Home'})).resolves.toMatchObject({id:'p',updated_at:'v2'});
  });
  it('keeps the failure message safe and logs when an errored insert cannot be verified',async()=>{
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:null,error:null})})}),
    }).mockReturnValueOnce({
      insert:()=>({select:()=>({maybeSingle:()=>Promise.resolve({data:null,error:{code:'23505'},status:409})})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:null,error:null,status:200})})}),
    });

    await expect(recoverDraft('p','u',{title:'Home'})).rejects.toThrow(
      'A property with conflicting unique details already exists. Check the reference and URL slug.'
    );
    expect(warn).toHaveBeenNthCalledWith(1,'[Hilltop data]',{
      operation:'property draft creation',status:409,code:'23505',
    });
    expect(warn).toHaveBeenNthCalledWith(2,'[Hilltop data]',{
      operation:'property draft creation verification',status:200,code:'23505',
    });
  });
  it.each([
    ['properties_reference_key','This property reference is already in use. Enter a unique property reference before saving.'],
    ['properties_slug_key','This property URL slug is already in use. Enter a unique slug before saving.'],
    ['other_unique_key','A property with conflicting unique details already exists. Check the reference and URL slug.'],
  ])('explains unique insert conflict for %s',async(constraint,message)=>{
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:null,error:null})})}),
    }).mockReturnValueOnce({
      insert:()=>({select:()=>({maybeSingle:()=>Promise.resolve({
        data:null,error:{code:'23505',message:`duplicate key violates ${constraint}`},status:409,
      })})}),
    }).mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:null,error:null,status:200})})}),
    });

    await expect(recoverDraft('p','u',{title:'Home'})).rejects.toThrow(message);
  });
  it('rejects a draft owned by someone else',async()=>{
    mock.from.mockReturnValueOnce({
      select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:{id:'p',created_by:'other',updated_at:'v2',status:'draft',review_status:'draft'},error:null})})}),
    });
    await expect(recoverDraft('p','u',{})).rejects.toThrow('cannot be resumed');
  });
});
