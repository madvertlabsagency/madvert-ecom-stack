-- Madvert Supply posts finance requests into Profit (contract supply.finance.v1): allow source_system 'supply'.
alter table profit.transactions drop constraint if exists transactions_source_system_check;
alter table profit.transactions add constraint transactions_source_system_check
  check (source_system in ('manual', 'shopify', 'track', 'meta', 'ai', 'csv', 'sheets', 'opening', 'supply'));
