do $$
declare burl text:='https://ytniownkhjolgfplegsv.supabase.co/storage/v1/object/public/catalog-media/products/expanded-d23423cad31a48c0a79054ed031b8a2e/'; r record; v text; c text; i int; price numeric; vid text; nv int:=0; nc int:=0; np int:=0;
begin
for r in select * from (values
('00067',null,'ipad-pro-13-m5',2025,'256GB|512GB|1TB|2TB','Space Black|Silver','ipad-pro-13-m5|ipad-pro-13-m5'),
('00068',null,'ipad-pro-11-m5',2025,'256GB|512GB|1TB|2TB','Space Black|Silver','ipad-pro-11-m5|ipad-pro-11-m5'),
('00069',null,'ipad-air-13-m4',2026,'128GB|256GB|512GB|1TB','Space Gray|Blue|Purple|Starlight','ipad-air-13-m4|ipad-air-13-m4|ipad-air-13-m4|ipad-air-13-m4'),
('00070',null,'ipad-air-11-m4',2026,'128GB|256GB|512GB|1TB','Space Gray|Blue|Purple|Starlight','ipad-air-11-m4|ipad-air-11-m4|ipad-air-11-m4|ipad-air-11-m4'),
('00071',null,'ipad-mini-a20-pro',2026,'128GB|256GB|512GB','Midnight|Starlight','ipad-mini-a20-pro|ipad-mini-a20-pro'),
('00092',null,'macbook-pro-14-m6',2026,'1TB|2TB|4TB','Space Black|Silver','macbook-pro-14-m6|macbook-pro-14-m6'),
('00093',null,'macbook-pro-16-m5-pro',2026,'1TB|2TB|4TB','Space Black|Silver','macbook-pro-16-m5-pro|macbook-pro-16-m5-pro'),
('00094',null,'macbook-air-13-m5',2026,'512GB|1TB|2TB|4TB','Sky Blue|Silver|Starlight|Midnight','macbook-air-13-m5|macbook-air-13-m5|macbook-air-13-m5|macbook-air-13-m5'),
('00095',null,'macbook-air-15-m5',2026,'512GB|1TB|2TB|4TB','Sky Blue|Silver|Starlight|Midnight','macbook-air-15-m5|macbook-air-15-m5|macbook-air-15-m5|macbook-air-15-m5'),
('00096',null,'macbook-neo-a18-pro',2026,'256GB|512GB','Silver|Blush|Citrus|Indigo','macbook-neo-a18-pro|macbook-neo-a18-pro|macbook-neo-a18-pro|macbook-neo-a18-pro'),
('00117',null,'apple-watch-ultra-4',2026,'49mm','Natural Titanium|Black Titanium','apple-watch-ultra-4|apple-watch-ultra-4'),
('00118',null,'apple-watch-series-12',2026,'42mm|46mm','Black|Space Gray|Light Gold|Dark Bronze|Natural Titanium|Radiant Gold Titanium|Pearl White Ceramic|Night Blue Ceramic','apple-watch-series-12|apple-watch-series-12|apple-watch-series-12|apple-watch-series-12|apple-watch-series-12|apple-watch-series-12|apple-watch-series-12|apple-watch-series-12'),
('00119',null,'apple-watch-ultra-3',2025,'49mm','Natural Titanium|Black Titanium','apple-watch-ultra-3|apple-watch-ultra-3'),
('00120',null,'apple-watch-series-11',2025,'42mm|46mm','Jet Black|Silver|Rose Gold|Space Gray|Natural Titanium|Gold Titanium|Slate Titanium','apple-watch-series-11|apple-watch-series-11|apple-watch-series-11|apple-watch-series-11|apple-watch-series-11|apple-watch-series-11|apple-watch-series-11'),
('00121',null,'apple-watch-se-3',2025,'40mm|44mm','Midnight|Starlight','apple-watch-se-3|apple-watch-se-3'),
('00137',null,'airpods-5',2026,'Standard','White','airpods-5'),
('00138',null,'airpods-pro-3',2025,'Standard','White','airpods-pro-3'),
('00139','AirPods Max 2','airpods-max-2',2026,'Standard','Midnight|Starlight|Blue|Purple|Orange','airpods-max-2|airpods-max-2|airpods-max-2|airpods-max-2|airpods-max-2'),
('00140',null,'airpods-4-anc',2024,'Standard','White','airpods-4-anc'),
('00141',null,'airpods-4',2024,'Standard','White','airpods-4'),
('00051',null,'galaxy-z-fold8-ultra-hd',2026,'256GB|512GB|1TB','Violet Shadow|Graphite|Cream|Green Shadow','galaxy-z-fold8-ultra-hd--violet-shadow|galaxy-z-fold8-ultra-hd--graphite|galaxy-z-fold8-ultra-hd--cream|galaxy-z-fold8-ultra-hd'),
('00072',null,'galaxy-tab-s12-ultra',2026,'256GB|512GB|1TB','Gray|Silver','galaxy-tab-s12-ultra--gray|galaxy-tab-s12-ultra--silver'),
('00073',null,'galaxy-tab-s12-plus',2026,'256GB|512GB','Gray|Silver','galaxy-tab-s12-plus--gray|galaxy-tab-s12-plus--silver'),
('00074',null,'galaxy-tab-s11',2025,'128GB|256GB|512GB','Gray|Silver','galaxy-tab-s11--gray|galaxy-tab-s11--silver'),
('00075',null,'galaxy-tab-a11-plus',2025,'128GB|256GB','Gray|Silver','galaxy-tab-a11-plus--gray|galaxy-tab-a11-plus--silver'),
('00076',null,'galaxy-tab-a11',2025,'64GB|128GB','Gray|Silver','galaxy-tab-a11--gray|galaxy-tab-a11--silver'),
('00122',null,'galaxy-watch-ultra2',2026,'47mm','Titanium Silver|Titanium Gray','galaxy-watch-ultra2--titanium-silver|galaxy-watch-ultra2--titanium-gray'),
('00123',null,'galaxy-watch9',2026,'40mm|44mm','Graphite|Silver|Cream','galaxy-watch9--graphite|galaxy-watch9--silver|galaxy-watch9'),
('00124',null,'galaxy-watch8-classic',2025,'46mm','Black|White','galaxy-watch8-classic--black|galaxy-watch8-classic--white'),
('00125',null,'galaxy-watch8',2025,'40mm|44mm','Graphite|Silver','galaxy-watch8--graphite|galaxy-watch8--silver'),
('00126',null,'galaxy-watch-ultra',2024,'47mm','Titanium Gray|Titanium Silver|Titanium White','galaxy-watch-ultra--titanium-gray|galaxy-watch-ultra--titanium-silver|galaxy-watch-ultra--titanium-white'),
('00142',null,'galaxy-buds4-pro',2026,'Standard','White|Black','galaxy-buds4-pro--white|galaxy-buds4-pro--black'),
('00143',null,'galaxy-buds4',2026,'Standard','White|Black','galaxy-buds4--white|galaxy-buds4--black'),
('00144',null,'galaxy-buds3-pro',2024,'Standard','Silver|White','galaxy-buds3-pro--silver|galaxy-buds3-pro--blue-white'),
('00145',null,'galaxy-buds3',2024,'Standard','Silver|White','galaxy-buds3--silver|galaxy-buds3--blue-white'),
('00146',null,'galaxy-buds3-fe',2025,'Standard','Black|Gray','galaxy-buds3-fe--black|galaxy-buds3-fe--gray')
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
      insert into public.product_colors(id,product_id,color,image_url,active,display_order) values('CLR-'||lpad(app.next_counter('CLR',0)::text,6,'0'),r.pid,c,burl||(string_to_array(r.cimgs,'|'))[i]||'.webp',true,i); nc:=nc+1; end if;
  end loop;
  update public.products set active=true where id=r.pid;
end loop;
raise notice 'variants %, prices %, colours %', nv, np, nc;
end $$;
