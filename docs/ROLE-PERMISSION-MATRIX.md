# Role Permission Matrix

| Capability | Customer | Agent | Editor | Admin |
|---|---:|---:|---:|---:|
| Own profile name/phone | Yes | Yes | Yes | Yes |
| Change role/active/branch | No | No | No | RPC only |
| Create listing draft | No | Own | No | Yes |
| Submit listing | No | Own | No | Yes |
| Editorial correction | No | Own draft | Draft/review states | Yes |
| Approve/publish | No | No | No | Yes |
| Read assigned CRM | No | Own assigned | No unless delegated | Yes |
| Private owner documents | Own authorized draft | No | No | Authorized |

Frontend route checks are convenience only; Supabase RLS and RPC functions remain authoritative.
