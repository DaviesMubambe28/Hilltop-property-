begin;
select plan(4);
select is(public.valid_listing_transition('editor','submitted','changes_requested'),true,'editor requests changes');
select is(public.valid_listing_transition('editor','under_review','approved'),false,'editor cannot approve');
select is(public.valid_listing_transition('admin','draft','submitted'),true,'admin submits draft');
select is(public.valid_listing_transition('admin','approved','published'),true,'admin publishes approved');
select * from finish();
rollback;
