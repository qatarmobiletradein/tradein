do $$
declare burl text:='https://ytniownkhjolgfplegsv.supabase.co/storage/v1/object/public/catalog-media/products/expanded-d23423cad31a48c0a79054ed031b8a2e/'; r record; v text; c text; i int; price numeric; vid text; nv int:=0; nc int:=0; np int:=0;
begin
for r in select * from (values
('00147',null,'sony-wh-1000xm6',2025,'Standard','Black|Platinum Silver|Midnight Blue|Sand Pink|Olive Gray|Sandstone','sony-wh-1000xm6--black|sony-wh-1000xm6--platinum-silver|sony-wh-1000xm6--midnight-blue|sony-wh-1000xm6--sand-pink|sony-wh-1000xm6--olive-gray|sony-wh-1000xm6--sandstone'),
('00149',null,'sony-linkbuds-fit',2024,'Standard','White|Olive Green|Black','sony-linkbuds-fit--white|sony-linkbuds-fit--olive-green|sony-linkbuds-fit--black'),
('00150',null,'sony-linkbuds-open',2024,'Standard','White|Black','sony-linkbuds-open--white|sony-linkbuds-open--black'),
('00151',null,'sony-ult-wear',2024,'Standard','Black','sony-ult-wear--black'),
('00152',null,'jbl-tour-one-m3',2025,'Standard','Black|Blue|Green|Mocha','jbl-tour-one-m3--black|jbl-tour-one-m3--blue|jbl-tour-one-m3--green|jbl-tour-one-m3--mocha'),
('00153',null,'jbl-tour-pro-3',2025,'Standard','Black|Latte','jbl-tour-pro-3--black|jbl-tour-pro-3--latte'),
('00154',null,'jbl-live-beam-3',2024,'Standard','Black|Silver|Purple|Blue','jbl-live-beam-3--black|jbl-live-beam-3--silver|jbl-live-beam-3--purple|jbl-live-beam-3--blue'),
('00155',null,'jbl-live-buds-3',2024,'Standard','Black|Silver|Purple|Blue','jbl-live-buds-3--black|jbl-live-buds-3--silver|jbl-live-buds-3--purple|jbl-live-buds-3--blue'),
('00156',null,'jbl-tune-770nc',2023,'Standard','Black|Blue','jbl-tune-770nc--black|jbl-tune-770nc--blue'),
('00157',null,'bose-qc-ultra-headphones-2',2025,'Standard','Black|White Smoke|Cherry Chocolate|Desert Gold|Midnight Violet|Driftwood Sand|Olive Green','bose-qc-ultra-headphones-2--black|bose-qc-ultra-headphones-2--white|bose-qc-ultra-headphones-2--cherry-chocolate|bose-qc-ultra-headphones-2--desert-gold|bose-qc-ultra-headphones-2--midnight-violet|bose-qc-ultra-headphones-2--driftwood-sand|bose-qc-ultra-headphones-2--olive-green'),
('00158',null,'bose-qc-ultra-earbuds-2',2025,'Standard','Black|Desert Gold|Midnight Violet|White Smoke|Deep Plum','bose-qc-ultra-earbuds-2--black|bose-qc-ultra-earbuds-2--desert-gold|bose-qc-ultra-earbuds-2--midnight-violet|-|-'),
('00159',null,'bose-qc-headphones',2023,'Standard','Black|White Smoke|Moonlight Grey|Cypress Green|Twilight Blue|Ice Blue|Sandstone|Petal Pink','-|-|-|-|bose-qc-headphones|-|-|-'),
('00160',null,'bose-qc-earbuds',2024,'Standard','Black|White Smoke|Ice Blue|Rosewood Mauve|Dewdrop Mint|Petal Pink|Chilled Lilac','bose-qc-earbuds--black-b|bose-qc-earbuds--white-smoke-b|bose-qc-earbuds--ice-blue-b|bose-qc-earbuds--rosewood-mauve|bose-qc-earbuds--dewdrop-mint|bose-qc-earbuds--petal-pink|bose-qc-earbuds--chilled-lilac-b'),
('00161','Ultra Open Earbuds (2nd Gen)','bose-ultra-open-earbuds-2',2025,'Standard','Black|White Smoke|Sky Pink|Olive Green|Cherry Chocolate','-|bose-ultra-open-earbuds-2--white|bose-ultra-open-earbuds-2|-|-')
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
