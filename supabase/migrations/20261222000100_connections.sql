-- One-screen connections: InstaWorld is available (built from InstaWorld's official OpenAPI spec, docs/couriers/instaworld),
-- and a brand has at most one Klaviyo connection.
update track.courier_providers
   set integration_status = 'available',
       capabilities = '{verify_connection,fetch_tracking,event_history,status_mapping,polling}',
       notes = 'Merchant API v2, read-only. Built from the official OpenAPI spec (docs/couriers/instaworld/openapi.yaml).'
 where code = 'instaworld';

create unique index if not exists integration_connections_klaviyo_uq on core.integration_connections (brand_id) where provider = 'klaviyo';
