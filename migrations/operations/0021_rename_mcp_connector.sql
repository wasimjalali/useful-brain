-- Operations D1: the synthetic MCP connector is now `mcp-tickets` (it was
-- `mcp-northwind`, named after the old sample company). Additive: the new row
-- copies the old row's live state, so a connector an admin revoked stays
-- revoked. The old row is left in place and nothing reads it any more.
INSERT INTO connector_states (connector_id, status, revoked_at, revoked_by, updated_at)
SELECT 'mcp-tickets', status, revoked_at, revoked_by, updated_at
FROM connector_states
WHERE connector_id = 'mcp-northwind';
