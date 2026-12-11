-- Brand kit: the look a business saves once (brand colour, caption style, colour look, ending card).
-- Every new video in the editor starts with it. Safe to run more than once.
alter table public.business_profiles add column if not exists brand_kit jsonb;
