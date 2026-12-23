alter table public.discord_redeem_jobs
    add column if not exists retry_round integer not null default 0;
