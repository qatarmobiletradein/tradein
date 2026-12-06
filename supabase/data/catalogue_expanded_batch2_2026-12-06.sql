do $$
declare burl text:='https://ytniownkhjolgfplegsv.supabase.co/storage/v1/object/public/catalog-media/products/expanded-d23423cad31a48c0a79054ed031b8a2e/'; r record; v text; c text; i int; price numeric; vid text; nv int:=0; nc int:=0; np int:=0;
begin
for r in select * from (values
('00162',null,'playstation-5-pro-v3',2024,'2TB','White','playstation-5-pro-v3'),
('00163',null,'playstation-5-slim-v3',2023,'1TB','White','playstation-5-slim-v3'),
('00164',null,'playstation-5-digital-slim-v3',2023,'825GB|1TB','White','playstation-5-digital-slim-v3'),
('00165',null,'playstation-5-original-v2',2020,'825GB','White','playstation-5-original-v2'),
('00166',null,'playstation-5-digital-original-v2',2020,'825GB','White','playstation-5-digital-original-v2'),
('00167',null,'xbox-series-x',2020,'1TB|2TB','Carbon Black|Galaxy Black','xbox-series-x|xbox-series-x--galaxy-black'),
('00168',null,'xbox-series-x-digital',2024,'1TB','Robot White','xbox-series-x-digital'),
('00169',null,'xbox-series-s',2020,'512GB|1TB','Robot White|Carbon Black','xbox-series-s|xbox-series-s'),
('00170',null,'xbox-one-x-v2',2017,'1TB','Black','xbox-one-x-v2'),
('00172',null,'nintendo-switch-2',2025,'256GB','Black','nintendo-switch-2'),
('00173',null,'nintendo-switch-oled',2021,'64GB','White|Neon Red / Neon Blue','nintendo-switch-oled--white|nintendo-switch-oled'),
('00175',null,'nintendo-switch-lite',2019,'32GB','Blue|Coral|Yellow|Turquoise|Gray','nintendo-switch-lite--blue|nintendo-switch-lite--coral|nintendo-switch-lite--yellow|nintendo-switch-lite--turquoise|nintendo-switch-lite--gray'),
('00148',null,'sony-wf-1000xm5',2023,'Standard','Black|Silver','sony-wf-1000xm5--black|sony-wf-1000xm5--silver'),
('00131',null,'huawei-watch-fit-5',2026,'Standard','Black|Purple|White|Silver','huawei-watch-fit-5--black|huawei-watch-fit-5--purple-f|huawei-watch-fit-5--white-f|huawei-watch-fit-5--silver'),
('00130',null,'huawei-watch-fit-5-pro-f',2026,'Standard','Black|White','huawei-watch-fit-5-pro--black-f|huawei-watch-fit-5-pro--white-f')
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
