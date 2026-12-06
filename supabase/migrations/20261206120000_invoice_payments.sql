-- Split tender: a sale can be paid with more than one method.
-- Additive and idempotent so it can be re-run safely.
alter table if exists public.zra_invoices
  add column if not exists payments jsonb not null default '[]'::jsonb;

comment on column public.zra_invoices.payments is
  'Tender breakdown, e.g. [{"method":"cash","amount":4.00},{"method":"card","amount":6.00}]';
