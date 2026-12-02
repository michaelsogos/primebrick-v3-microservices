-- TIC-26 (arch-reason-field-binding): the L1 graph table pluralizes —
-- `customers_deleted_at_reason_graph` → `customers_deleted_at_reason_graphs`.
-- PG tables are plural collections of rows by doctrine; the singular name
-- also broke the R1 nav-route registration check. The API entityName stays
-- singular (`customer_deleted_at_reason_graph`) — exactly the
-- customer_type/customer_types precedent.
ALTER TABLE crm.customers_deleted_at_reason_graph RENAME TO customers_deleted_at_reason_graphs;
ALTER TABLE crm.customers_deleted_at_reason_graph_audit RENAME TO customers_deleted_at_reason_graphs_audit;
