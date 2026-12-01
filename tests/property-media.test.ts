import {describe,expect,it,vi,beforeEach} from 'vitest';

const mock=vi.hoisted(()=>({createSignedUrl:vi.fn()}));
vi.mock('../src/supabase',()=>({requireSupabase:()=>({storage:{from:()=>({createSignedUrl:mock.createSignedUrl})}})}));
import {resolvePropertyImage,signedPropertyImageUrl} from '../src/services/property-media';

beforeEach(()=>vi.resetAllMocks());
describe('private property media',()=>{
  it('rejects unsafe paths',async()=>{await expect(signedPropertyImageUrl('../secret')).rejects.toThrow();});
  it('creates a short-lived signed URL',async()=>{
    mock.createSignedUrl.mockResolvedValue({data:{signedUrl:'https://signed.invalid/photo'},error:null});
    await expect(signedPropertyImageUrl('p/photo.jpg')).resolves.toBe('https://signed.invalid/photo');
  });
  it('preserves approved local assets',async()=>{await expect(resolvePropertyImage('/assets/brand/hilltop-logo.png')).resolves.toBe('/assets/brand/hilltop-logo.png');});
});
