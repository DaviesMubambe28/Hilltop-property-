import {beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn()}));
vi.mock('../src/supabase',()=>({requireSupabase:()=>({rpc:mock.rpc,from:mock.from})}));
import {listProperties} from '../src/services/properties';

beforeEach(()=>vi.resetAllMocks());
describe('property search currency contract',()=>{
  it('passes all active filters and currency to the versioned RPC',async()=>{
    mock.rpc.mockResolvedValue({data:[],error:null});
    const locationId=crypto.randomUUID();
    const typeId=crypto.randomUUID();
    await listProperties({
      listingType:'sale',currency:'USD',minPrice:100,maxPrice:200,locationId,propertyTypeId:typeId,
      bedrooms:3,bathrooms:2,minLandSize:400,minFloorSize:120,amenities:['solar','borehole'],
      sort:'priceAsc',page:1,pageSize:8,
    });
    expect(mock.rpc).toHaveBeenCalledWith('search_property_ids_v2',expect.objectContaining({
      p_currency:'USD',p_min_price:100,p_max_price:200,p_location_id:locationId,p_property_type_id:typeId,
      p_bedrooms:3,p_bathrooms:2,p_min_land_size_sqm:400,p_min_floor_size:120,
      p_amenities:['solar','borehole'],p_sort:'priceAsc',
    }));
  });
});
