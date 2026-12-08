-- Madvert Profit: financial ledger and bookkeeping for Madvert Ecom Stack brands.
--
-- Builds on core (organizations, brands, members, audit, jobs). Owns everything in schema `profit`.
-- See docs/profit/DATA_OWNERSHIP.md and docs/profit/ACCOUNTING_POLICIES.md.
--
-- Money: every authoritative amount is a bigint in minor units of the brand's reporting currency
-- (PKR: paisa). Original foreign-currency amounts are kept beside them with the exact decimal rate used.
--
-- Access: staff read through RLS (owner, admin, finance roles of the brand). There are no write policies for
-- `authenticated`: every write goes through server code (staffAction checks core.can_brand(brand, 'finance') with
-- the user's own claims first), so ledger rules (balanced entries, period locks, immutability) can't be bypassed
-- from a client. The ledger rules are also enforced here by triggers, so no code path can break them.

create schema if not exists profit;
grant usage on schema profit to authenticated, service_role;
revoke all on schema profit from anon;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
create table profit.brand_settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  reporting_currency char(3) not null default 'PKR',
  fiscal_year_start_month int not null default 7 check (fiscal_year_start_month between 1 and 12), -- Pakistan: July
  revenue_recognition text not null default 'on_sale' check (revenue_recognition in ('on_sale', 'on_delivery')),
  costing_method text not null default 'effective_dated' check (costing_method in ('effective_dated')),
  books_locked_through date,                -- period close: nothing may be posted on or before this date
  advanced_mode boolean not null default false,
  ai_enabled boolean not null default false,
  ai_monthly_budget_minor bigint,           -- in USD cents; null = no AI spend allowed
  margin_target_bp int,                     -- target gross margin, basis points
  initialized_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Chart of accounts
-- ---------------------------------------------------------------------------
create table profit.accounts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null check (code ~ '^[0-9]{3,6}$'),
  name text not null check (length(name) between 1 and 120),
  type text not null check (type in ('asset', 'liability', 'equity', 'income', 'expense')),
  -- How the account appears in founder reports (see docs/profit/FINANCIAL_CALCULATIONS.md).
  report_group text not null check (report_group in (
    'money', 'receivable', 'inventory', 'other_current_asset', 'fixed_asset',
    'payable', 'tax_liability', 'other_liability', 'loan',
    'capital', 'drawings', 'opening_equity', 'retained_earnings',
    'revenue', 'contra_revenue', 'other_income',
    'cogs', 'variable_cost', 'operating_expense', 'income_tax')),
  system_key text,                          -- stable handle used by posting templates (e.g. 'ar', 'inventory')
  money_kind text check (money_kind in ('bank', 'cash', 'wallet', 'card')),
  is_archived boolean not null default false,
  description text,
  created_at timestamptz not null default now(),
  unique (brand_id, code),
  unique (brand_id, system_key),
  check ((report_group = 'money') = (money_kind is not null))
);
create index on profit.accounts (brand_id, type);

-- Plain-language categories ("Meta Ads", "Raw materials") mapped to accounts and a treatment.
create table profit.categories (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  parent_id uuid references profit.categories(id) on delete set null,
  key text not null check (key ~ '^[a-z0-9_]{2,60}$'),
  name text not null,
  section text not null,                    -- 'Product and manufacturing', 'Marketing', ...
  treatment text not null check (treatment in ('expense', 'inventory', 'asset')),
  account_id uuid not null references profit.accounts(id),
  is_archived boolean not null default false,
  unique (brand_id, key)
);
create index on profit.categories (account_id);

-- ---------------------------------------------------------------------------
-- Parties (vendors and customers), products and effective-dated product costs
-- ---------------------------------------------------------------------------
create table profit.parties (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null check (kind in ('vendor', 'customer')),
  vendor_type text check (vendor_type in ('raw_material', 'finished_goods', 'packaging', 'manufacturing', 'transport',
    'courier', 'influencer', 'creator', 'employee', 'freelancer', 'agency', 'software', 'advertising', 'other')),
  name text not null check (length(name) between 1 and 160),
  contact_name text,
  phone text,
  email text,
  address text,
  payment_terms_days int check (payment_terms_days between 0 and 365),
  notes text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index parties_name_uq on profit.parties (brand_id, kind, lower(name));

create table profit.products (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  sku text not null check (length(sku) between 1 and 80),
  name text not null,
  kind text not null default 'physical' check (kind in ('physical', 'digital', 'custom')),
  default_price_minor bigint check (default_price_minor >= 0),
  shopify_variant_id text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (brand_id, sku)
);
create unique index products_variant_uq on profit.products (brand_id, shopify_variant_id) where shopify_variant_id is not null;

-- Unit cost valid from a date. Sales snapshot the cost in force on the sale date, so later changes never rewrite
-- past profit. A product with no row in force has a MISSING cost (never treated as zero).
create table profit.product_costs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  product_id uuid not null references profit.products(id) on delete cascade,
  effective_from date not null,
  unit_cost_minor bigint not null check (unit_cost_minor >= 0),
  components jsonb not null default '{}'::jsonb,   -- {raw_material: 52000, packaging: 8000, ...} minor units; sums to unit cost
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (product_id, effective_from)
);

-- ---------------------------------------------------------------------------
-- Business transactions (what the founder records) and the journal (how it is accounted for)
-- ---------------------------------------------------------------------------
create table profit.transactions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,                     -- human number per brand: S-0001, E-0001, P-0001 ...
  kind text not null check (kind in ('sale', 'expense', 'purchase', 'asset_purchase', 'supplier_payment', 'customer_payment',
    'capital', 'withdrawal', 'transfer', 'opening_balance', 'return', 'stock_loss', 'cost_adjustment', 'manual_journal')),
  txn_date date not null,
  party_id uuid references profit.parties(id),
  category_id uuid references profit.categories(id),
  money_account_id uuid references profit.accounts(id),    -- account money moved through (paid from / received into)
  to_account_id uuid references profit.accounts(id),       -- transfers only
  related_transaction_id uuid references profit.transactions(id), -- return -> sale
  channel text,                             -- sales channel: shopify, whatsapp, instagram, phone, walk_in, wholesale, ...
  payment_method text,
  reference text,                           -- invoice number / receipt number
  payment_reference text,
  external_order_ref text,                  -- Shopify order name/number for manual sales, used to prevent duplicates
  currency char(3) not null,
  fx_rate numeric(20, 10) not null default 1 check (fx_rate > 0), -- 1 unit of `currency` in reporting currency
  original_total_minor bigint,              -- in `currency`
  total_minor bigint not null default 0,    -- in reporting currency
  tax_minor bigint not null default 0,
  paid_now_minor bigint not null default 0 check (paid_now_minor >= 0),
  due_date date,
  status text not null default 'posted' check (status in ('draft', 'pending_approval', 'posted', 'void')),
  approval_status text not null default 'approved' check (approval_status in ('approved', 'pending', 'rejected')),
  source_system text not null default 'manual' check (source_system in ('manual', 'shopify', 'track', 'meta', 'ai', 'csv', 'sheets', 'opening')),
  source_ref text,
  idempotency_key text,
  cost_status text not null default 'not_applicable' check (cost_status in ('not_applicable', 'complete', 'missing')),
  details jsonb not null default '{}'::jsonb,
  notes text,
  voided_at timestamptz,
  void_reason text,
  created_by uuid,
  approved_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number),
  unique (brand_id, idempotency_key)
);
create index on profit.transactions (brand_id, txn_date desc);
create index on profit.transactions (brand_id, kind, txn_date desc);
create index on profit.transactions (party_id);
create index on profit.transactions (related_transaction_id);
create unique index transactions_source_uq on profit.transactions (brand_id, source_system, source_ref)
  where source_ref is not null and status <> 'void';
-- A manual sale tagged with a Shopify order number blocks a second live sale for that order (import matches it).
create unique index transactions_order_ref_uq on profit.transactions (brand_id, lower(external_order_ref))
  where kind = 'sale' and external_order_ref is not null and status <> 'void';

create table profit.transaction_lines (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references profit.transactions(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  line_no int not null,
  product_id uuid references profit.products(id),
  category_id uuid references profit.categories(id),
  description text,
  quantity numeric(14, 3) not null default 1 check (quantity > 0),
  unit_amount_minor bigint not null default 0,       -- selling price or unit cost, reporting currency
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  amount_minor bigint not null,                      -- net of discount, excluding tax
  unit_cost_minor bigint,                            -- sales/returns: cost snapshot; null = missing
  condition text check (condition in ('resalable', 'damaged', 'expired', 'lost')),  -- returns / stock losses
  source_line_id uuid references profit.transaction_lines(id),  -- return line -> the sale line it returns
  unique (transaction_id, line_no)
);
create index on profit.transaction_lines (brand_id, product_id);
create index on profit.transaction_lines (source_line_id) where source_line_id is not null;

-- Payments applied to bills (supplier) or sales (customer). Several payments per bill and bills per payment.
create table profit.allocations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  payment_id uuid not null references profit.transactions(id) on delete cascade,
  document_id uuid not null references profit.transactions(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, document_id)
);
create index on profit.allocations (document_id);

create table profit.journal_entries (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  entry_number bigint not null,
  entry_date date not null,
  description text not null,
  transaction_id uuid references profit.transactions(id),
  reverses_entry_id uuid references profit.journal_entries(id),
  reversed_by_entry_id uuid references profit.journal_entries(id),
  is_estimate boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, entry_number)
);
create index on profit.journal_entries (brand_id, entry_date);
create index on profit.journal_entries (transaction_id);
create unique index journal_one_reversal on profit.journal_entries (reverses_entry_id) where reverses_entry_id is not null;

create table profit.journal_lines (
  id bigint generated always as identity primary key,
  entry_id uuid not null references profit.journal_entries(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  account_id uuid not null references profit.accounts(id),
  debit_minor bigint not null default 0 check (debit_minor >= 0),
  credit_minor bigint not null default 0 check (credit_minor >= 0),
  party_id uuid references profit.parties(id),
  product_id uuid references profit.products(id),
  category_id uuid references profit.categories(id),
  memo text,
  original_currency char(3),
  original_amount_minor bigint,
  check ((debit_minor = 0) <> (credit_minor = 0))
);
create index on profit.journal_lines (entry_id);
create index on profit.journal_lines (brand_id, account_id);
create index on profit.journal_lines (party_id) where party_id is not null;

create table profit.counters (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,
  next_value bigint not null default 1,
  primary key (brand_id, key)
);

create or replace function profit.next_number(p_brand uuid, p_key text) returns bigint
language sql
as $$
  insert into profit.counters (brand_id, key, next_value) values (p_brand, p_key, 2)
  on conflict (brand_id, key) do update set next_value = profit.counters.next_value + 1
  returning next_value - 1
$$;

-- ---------------------------------------------------------------------------
-- Ledger integrity (enforced in the database, whatever the caller)
-- ---------------------------------------------------------------------------
-- 1. Every entry balances and has at least two lines; all lines belong to the entry's brand. Checked at commit.
create or replace function profit.check_entry_balanced() returns trigger
language plpgsql
as $$
declare
  v_entry uuid;
  d bigint; c bigint; n int; bad int;
begin
  if tg_table_name = 'journal_entries' then v_entry := new.id; else v_entry := new.entry_id; end if;
  select coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0), count(*)
    into d, c, n from profit.journal_lines where entry_id = v_entry;
  if n < 2 then raise exception 'Journal entry % needs at least two lines', v_entry using errcode = '23514'; end if;
  if d <> c then raise exception 'Journal entry % is not balanced (debits %, credits %)', v_entry, d, c using errcode = '23514'; end if;
  select count(*) into bad from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id
   join profit.accounts a on a.id = l.account_id
   where l.entry_id = v_entry and (l.brand_id <> e.brand_id or a.brand_id <> e.brand_id);
  if bad > 0 then raise exception 'Journal entry % mixes brands', v_entry using errcode = '23514'; end if;
  return null;
end $$;

create constraint trigger t_lines_balanced after insert on profit.journal_lines
  deferrable initially deferred for each row execute function profit.check_entry_balanced();
create constraint trigger t_entry_balanced after insert on profit.journal_entries
  deferrable initially deferred for each row execute function profit.check_entry_balanced();

-- 2. Posted entries are immutable. Only the reversal link may be set (once). Corrections are reversals.
--    Deleting is only possible while purging a whole brand (profit.allow_purge = on, server only).
create or replace function profit.protect_entries() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('profit.allow_purge', true) = 'on' then return old; end if;
    raise exception 'Posted journal entries cannot be deleted; post a reversal instead' using errcode = '42501';
  end if;
  if tg_table_name = 'journal_lines' then
    raise exception 'Posted journal lines cannot be edited; post a reversal instead' using errcode = '42501';
  end if;
  if (new.brand_id, new.entry_number, new.entry_date, new.description, new.transaction_id, new.reverses_entry_id, new.is_estimate)
     is distinct from (old.brand_id, old.entry_number, old.entry_date, old.description, old.transaction_id, old.reverses_entry_id, old.is_estimate)
     or old.reversed_by_entry_id is not null then
    raise exception 'Posted journal entries cannot be edited; post a reversal instead' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger t_protect_entries before update or delete on profit.journal_entries for each row execute function profit.protect_entries();
create trigger t_protect_lines before update or delete on profit.journal_lines for each row execute function profit.protect_entries();

-- 3. Nothing may be posted into a closed period.
create or replace function profit.check_period_open() returns trigger
language plpgsql
as $$
declare locked date;
begin
  select books_locked_through into locked from profit.brand_settings where brand_id = new.brand_id;
  if locked is not null and new.entry_date <= locked then
    raise exception 'The books are closed through %. Reopen the period or date the entry later.', locked using errcode = '23514';
  end if;
  return new;
end $$;
create trigger t_period_open before insert on profit.journal_entries for each row execute function profit.check_period_open();

-- ---------------------------------------------------------------------------
-- Receipts and documents (originals in Supabase Storage bucket `finance-documents`, private)
-- ---------------------------------------------------------------------------
create table profit.documents (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  storage_path text,                        -- "<brand_id>/<sha256>-<name>"; null when storage is not configured
  file_name text not null,
  mime_type text not null,
  size_bytes int not null check (size_bytes > 0),
  sha256 text not null,
  status text not null default 'uploaded' check (status in ('uploaded', 'processing', 'needs_review', 'confirmed', 'posted', 'duplicate', 'failed')),
  duplicate_of uuid references profit.documents(id),
  extraction jsonb,                         -- validated AI output (untrusted; never executed)
  extraction_model text,
  extraction_error text,
  transaction_id uuid references profit.transactions(id),
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index documents_hash_uq on profit.documents (brand_id, sha256) where status <> 'duplicate';
create index on profit.documents (brand_id, created_at desc);
create index on profit.documents (transaction_id);

create table profit.ai_usage (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  feature text not null,
  provider text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd_micros bigint not null default 0,
  document_id uuid references profit.documents(id) on delete set null,
  user_id uuid,
  created_at timestamptz not null default now()
);
create index on profit.ai_usage (brand_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Google Sheets mirror: an outbox of approved records. Sheets never write back into the ledger directly.
-- ---------------------------------------------------------------------------
create table profit.sheet_connections (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  spreadsheet_id text,
  spreadsheet_title text,
  status text not null default 'awaiting_credentials'
    check (status in ('awaiting_credentials', 'pending_verification', 'verified', 'error', 'disabled')),
  last_synced_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

create table profit.sheet_outbox (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  tab text not null,
  record_id text not null,                  -- stable id: the row key in the sheet
  version int not null default 1,
  row_data jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'synced', 'failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  synced_at timestamptz,
  unique (brand_id, tab, record_id, version)
);
create index on profit.sheet_outbox (brand_id, status);

-- ---------------------------------------------------------------------------
-- Row Level Security: finance data is visible to owner, admin and finance roles of the brand only.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['brand_settings','accounts','categories','parties','products','product_costs','transactions',
    'transaction_lines','allocations','journal_entries','journal_lines','documents','ai_usage','sheet_connections','sheet_outbox','counters']
  loop
    execute format('alter table profit.%I enable row level security', t);
    if t <> 'counters' then
      execute format('create policy finance_read on profit.%I for select to authenticated using (core.can_brand(brand_id, ''finance''))', t);
    end if;
  end loop;
end $$;

grant select on all tables in schema profit to authenticated;
revoke all on profit.counters from authenticated;
grant all on all tables in schema profit to service_role;
grant usage, select on all sequences in schema profit to service_role;
grant execute on all functions in schema profit to service_role;
revoke execute on function profit.next_number(uuid, text) from authenticated, public;

create trigger t_settings_touch before update on profit.brand_settings for each row execute function core.touch_updated_at();
create trigger t_docs_touch before update on profit.documents for each row execute function core.touch_updated_at();

-- Private bucket for receipts and invoices. Objects live under "<brand_id>/...". Uploads and reads are done by the
-- server after a permission check and served through short-lived signed URLs; finance staff may also read directly.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('finance-documents', 'finance-documents', false) on conflict (id) do nothing;
    execute $p$create policy "finance documents read" on storage.objects for select to authenticated
      using (bucket_id = 'finance-documents' and core.can_brand(((storage.foldername(name))[1])::uuid, 'finance'))$p$;
    execute $p$create policy "finance documents upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'finance-documents' and core.can_brand(((storage.foldername(name))[1])::uuid, 'finance'))$p$;
  end if;
end $$;
