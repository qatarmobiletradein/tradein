do $$
declare burl text:='https://ytniownkhjolgfplegsv.supabase.co/storage/v1/object/public/catalog-media/products/expanded-d23423cad31a48c0a79054ed031b8a2e/'; r record; v text; c text; i int; price numeric; vid text; nv int:=0; nc int:=0; np int:=0;
begin
for r in select * from (values
('00132',null,'garmin-fenix-9-pro--titanium',2026,'43mm|47mm|51mm','Titanium|Carbon Gray DLC Titanium|Autumn Gold Titanium','garmin-fenix-9-pro--titanium|garmin-fenix-9-pro--carbon-gray-dlc-titanium|garmin-fenix-9-pro--autumn-gold-titanium'),
('00133',null,'garmin-fenix-9--titanium',2026,'43mm|47mm|51mm','Titanium|Carbon Gray DLC Titanium','garmin-fenix-9--titanium|garmin-fenix-9--carbon-gray-dlc-titanium'),
('00134',null,'garmin-forerunner-970--carbon-gray-dlc-titanium',2025,'47mm','Carbon Gray DLC Titanium|Soft Gold Titanium|Titanium','garmin-forerunner-970--carbon-gray-dlc-titanium|garmin-forerunner-970--soft-gold-titanium|garmin-forerunner-970--titanium'),
('00135',null,'garmin-venu-4--slate',2025,'41mm|45mm','Slate|Silver|Lunar Gold','garmin-venu-4--slate|garmin-venu-4--silver|garmin-venu-4--lunar-gold'),
('00136',null,'garmin-forerunner-570--slate-gray',2025,'42mm|47mm','Slate Gray|Indigo|Amp Yellow|Raspberry|Cloud Blue','garmin-forerunner-570--slate-gray|garmin-forerunner-570--indigo|garmin-forerunner-570--amp-yellow|garmin-forerunner-570--raspberry|garmin-forerunner-570--cloud-blue')
) t(pid,model,img,yr,vars,cols,cimgs) loop
  r.pid:='PRD-'||r.pid; r.img:=burl||r.img||'.webp';
  select substring(notes from 'Provisional trade-in ([0-9.]+) QAR')::numeric into price from public.products where id=r.pid;
  if price is null then raise exception 'no pilot price for %', r.pid; end if;
  update public.products set main_image_url=r.img, release_year=r.yr, model=coalesce(r.model, model),
    search_keywords=lower((select b.name from public.brands b where b.id=brand_id)||' '||coalesce(r.model, model)),
    notes=replace(notes,'PILOT_UNAPPROVED candidate','PILOT (verified 2026-12-06, official image+variants+colours added) candidate'), updated_at=now()
  where id=r.pid;
  i:=0; foreach v in array string_to_array(r.vars,'|') loop i:=i+1;
    select id into vid from public.product_variants where product_id=r.pid and storage=v;
    if vid is null then vid:='VAR-'||lpad(app.next_counter('VAR',0)::text,6,'0');
      insert into public.product_variants(id,product_id,storage,active,display_order) values(vid,r.pid,v,true,i); nv:=nv+1; end if;
    if not exists(select 1 from public.master_prices where variant_id=vid and active) then
      insert into public.master_prices(id,product_id,variant_id,base_price,effective_from,active,created_by,notes)
      values('MPR-'||lpad(app.next_counter('MPR',0)::text,6,'0'),r.pid,vid,price,now(),true,'SYSTEM','PILOT provisional low trade-in value from QM_TradeIn_Catalogue_Expanded.xlsx (2026-12-06) - NOT an approved price; owner to review in Admin > Pricing.'); np:=np+1; end if;
  end loop;
  i:=0; foreach c in array string_to_array(r.cols,'|') loop i:=i+1;
    if not exists(select 1 from public.product_colors where product_id=r.pid and lower(color)=lower(c)) then
      insert into public.product_colors(id,product_id,color,image_url,active,display_order) values('CLR-'||lpad(app.next_counter('CLR',0)::text,6,'0'),r.pid,c,nullif(burl||(string_to_array(r.cimgs,'|'))[i]||'.webp',burl||'-.webp'),true,i); nc:=nc+1; end if;
  end loop;
  update public.products set active=true where id=r.pid;
end loop;
raise notice 'variants %, prices %, colours %', nv, np, nc;
end $$;
