begin;
drop function if exists public.land_area_sqm(numeric,text);
create or replace function public.land_area_sqm(value numeric, unit text)
returns numeric language sql immutable set search_path='' as $$
  select case
    when value is null or value<0 then null
    when lower(trim(unit)) in ('sqm','m²') then value
    when lower(trim(unit)) in ('ha','hectares') then value*10000
    when lower(trim(unit)) in ('acre','acres') then value*4046.8564224
    else null
  end
$$;
revoke all on function public.land_area_sqm(numeric,text) from public,anon,authenticated;
grant execute on function public.land_area_sqm(numeric,text) to anon,authenticated;

drop function if exists public.search_property_ids_v2(text,uuid,text,uuid,uuid,uuid,public.listing_type,char(3),numeric,numeric,integer,integer,numeric,numeric,text,text,text,text[],text,integer,integer);
create or replace function public.search_property_ids_v2(
  p_query text default null,p_location_id uuid default null,p_province text default null,
  p_city_id uuid default null,p_neighborhood_id uuid default null,p_property_type_id uuid default null,
  p_listing_type public.listing_type default null,p_currency char(3) default null,
  p_min_price numeric default null,p_max_price numeric default null,p_bedrooms integer default null,
  p_bathrooms integer default null,p_min_land_size_sqm numeric default null,p_min_floor_size numeric default null,
  p_furnished_status text default null,p_condition text default null,p_verification_status text default null,
  p_amenities text[] default '{}',p_sort text default 'newest',p_limit integer default 8,p_offset integer default 0
) returns table(property_id uuid,total_count bigint)
language sql stable set search_path='' as $$
  select p.id,count(*) over()
  from public.properties p
  left join public.locations location on location.id=p.location_id
  where p.status='published' and p.is_available
    and (p_currency is null or p.currency=p_currency)
    and (p_min_price is null or p.price>=p_min_price)
    and (p_max_price is null or p.price<=p_max_price)
    and (p_min_land_size_sqm is null or public.land_area_sqm(p.land_size,p.land_unit)>=p_min_land_size_sqm)
    and (p_min_floor_size is null or p.floor_size>=p_min_floor_size)
    and (p_location_id is null or p.location_id=p_location_id)
    and (p_property_type_id is null or p.property_type_id=p_property_type_id)
    and (p_listing_type is null or p.listing_type=p_listing_type)
    and (p_province is null or lower(location.province)=lower(p_province))
    and (p_city_id is null or coalesce(location.parent_id,location.id)=p_city_id)
    and (p_neighborhood_id is null or location.id=p_neighborhood_id)
    and (p_bedrooms is null or p.bedrooms>=p_bedrooms)
    and (p_bathrooms is null or p.bathrooms>=p_bathrooms)
    and (p_furnished_status is null or p.furnished_status=p_furnished_status)
    and (p_condition is null or p.condition=p_condition)
    and (p_verification_status is null or p.verification_status=p_verification_status)
    and (p_query is null or btrim(p_query)='' or lower(p.reference)=lower(btrim(p_query)) or p.search_document@@websearch_to_tsquery('english',p_query))
  order by
    case when p_sort='priceAsc' then p.price end asc nulls last,
    case when p_sort='priceDesc' then p.price end desc nulls last,
    case when p_sort='sizeDesc' then public.land_area_sqm(p.land_size,p.land_unit) end desc nulls last,
    case when p_sort='newest' or p_sort not in ('priceAsc','priceDesc','sizeDesc') then p.published_at end desc nulls last,p.id
  limit least(greatest(p_limit,1),50) offset greatest(p_offset,0)
$$;
revoke all on function public.search_property_ids_v2(text,uuid,text,uuid,uuid,uuid,public.listing_type,char(3),numeric,numeric,integer,integer,numeric,numeric,text,text,text,text[],text,integer,integer) from public;
grant execute on function public.search_property_ids_v2(text,uuid,text,uuid,uuid,uuid,public.listing_type,char(3),numeric,numeric,integer,integer,numeric,numeric,text,text,text,text[],text,integer,integer) to anon,authenticated;
commit;
