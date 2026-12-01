import {describe,it,expect,vi} from 'vitest';

vi.mock('../src/services/auth',()=>({currentProfile:vi.fn()}));
vi.mock('../src/config',()=>({config:{VITE_SUPABASE_URL:'https://hilltop-test.invalid',VITE_SUPABASE_ANON_KEY:'01234567890123456789'}}));
vi.mock('../src/supabase',()=>({requireSupabase:()=>({auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe:vi.fn()}}})}})}));
import {requireWorkspaceRole} from '../src/workspace-access';
import {currentProfile} from '../src/services/auth';
import {AccountAccessError} from '../src/account-access';

describe('workspace access',()=>{
  it('rejects unknown role',async()=>{
    vi.mocked(currentProfile).mockResolvedValue({user:{id:'u'},profile:{id:'u',role:'superuser',is_active:true}} as never);
    await expect(requireWorkspaceRole('admin')).resolves.toMatchObject({state:'forbidden'});
  });
  it('distinguishes a profile API failure from missing authentication',async()=>{
    vi.mocked(currentProfile).mockRejectedValue(new AccountAccessError('profile-read',{code:'permission_denied'},401));
    await expect(requireWorkspaceRole('admin')).resolves.toMatchObject({state:'unavailable',stage:'profile-read'});
  });
  it('reports an authentication verification failure separately',async()=>{
    vi.mocked(currentProfile).mockRejectedValue(new AccountAccessError('auth-user',{code:'session_invalid'},401));
    await expect(requireWorkspaceRole('admin')).resolves.toMatchObject({state:'unavailable',stage:'auth-user'});
  });
  it('rejects inactive staff and does not treat them as logged out',async()=>{
    vi.mocked(currentProfile).mockResolvedValue({user:{id:'u'},profile:{id:'u',role:'admin',is_active:false}} as never);
    await expect(requireWorkspaceRole('admin')).resolves.toMatchObject({state:'inactive'});
  });
});
