-- Seed Roles, Permissions, Default Settings, and Supported Broker Providers/Servers

INSERT INTO roles (id, name, description, is_system) VALUES
  ('10000000-0000-0000-0000-000000000001', 'trader', 'Standard trading terminal user', TRUE),
  ('10000000-0000-0000-0000-000000000002', 'support_admin', 'Read-only monitoring and support operator', TRUE),
  ('10000000-0000-0000-0000-000000000003', 'super_admin', 'Full platform administrator with CRUD and visibility control', TRUE)
ON CONFLICT (name) DO NOTHING;

INSERT INTO permissions (code, description) VALUES
  ('trade:execute', 'Place and modify orders and positions'),
  ('account:connect', 'Connect and switch trading accounts'),
  ('admin:users:read', 'View all platform users and sessions'),
  ('admin:users:write', 'Create, edit, suspend, and delete users'),
  ('admin:accounts:read', 'Inspect all connected trading accounts and true classifications'),
  ('admin:accounts:write', 'Manage and override trading accounts'),
  ('admin:trading:manage', 'Monitor and intervene in orders and positions'),
  ('admin:settings:write', 'Configure global application and visibility settings'),
  ('admin:audit:read', 'Read and export audit logs')
ON CONFLICT (code) DO NOTHING;

INSERT INTO admin_settings (id, account_classification_visibility)
VALUES (1, 'hide_classification')
ON CONFLICT (id) DO NOTHING;

INSERT INTO application_settings (key, value, description) VALUES
  ('default_leverage', '100', 'Default leverage for new trading accounts'),
  ('default_lot_size', '0.10', 'Default trading volume in lots'),
  ('max_order_volume', '100.00', 'Maximum single-order lot size'),
  ('market_feed_provider', '"public_multi_exchange"', 'Primary real-time market data source')
ON CONFLICT (key) DO NOTHING;

-- Real Broker Providers
INSERT INTO broker_providers (id, code, name, company, adapter_type, website, requires_api_credentials) VALUES
  ('20000000-0000-0000-0000-000000000001', 'metaquotes', 'MetaQuotes Ltd.', 'MetaQuotes', 'paper_clearing', 'https://www.metatrader5.com', FALSE),
  ('20000000-0000-0000-0000-000000000009', 'deriv_svg', 'Deriv (SVG) LLC', 'DerivSVG', 'metaapi', 'https://deriv.com', TRUE),
  ('20000000-0000-0000-0000-000000000010', 'deriv_mu', 'Deriv (Mauritius) Ltd', 'DerivMU', 'metaapi', 'https://deriv.com', TRUE),
  ('20000000-0000-0000-0000-000000000011', 'deriv_bvi', 'Deriv (BVI) Ltd.', 'DerivBVI', 'metaapi', 'https://deriv.com', TRUE),
  ('20000000-0000-0000-0000-000000000004', 'exness_sc', 'Exness (SC) Ltd', 'ExnessSCLtd, ExnessSC', 'metaapi', 'https://www.exness.com', TRUE),
  ('20000000-0000-0000-0000-000000000012', 'exness_bv', 'Exness B.V.', 'ExnessBV', 'metaapi', 'https://www.exness.com', TRUE),
  ('20000000-0000-0000-0000-000000000013', 'exness_tech', 'Exness Technologies Ltd', 'Exness', 'metaapi', 'https://www.exness.com', TRUE),
  ('20000000-0000-0000-0000-000000000014', 'hfm_sv', 'HF Markets (SV) Ltd.', 'HFMarketsGlobal', 'metaapi', 'https://www.hfm.com', TRUE),
  ('20000000-0000-0000-0000-000000000015', 'hfm_sa', 'HF Markets SA (Pty) Ltd', 'HFMarketsSA', 'metaapi', 'https://www.hfm.com', TRUE),
  ('20000000-0000-0000-0000-000000000016', 'vcg_markets', 'VCG Markets Ltd', 'VCGMarkets', 'metaapi', 'https://vcgmarkets.com', TRUE),
  ('20000000-0000-0000-0000-000000000002', 'icmarkets', 'IC Markets (SC)', 'Raw Trading Ltd', 'metaapi', 'https://www.icmarkets.com', TRUE),
  ('20000000-0000-0000-0000-000000000003', 'pepperstone', 'Pepperstone Group Limited', 'Pepperstone', 'metaapi', 'https://www.pepperstone.com', TRUE),
  ('20000000-0000-0000-0000-000000000005', 'xm', 'XM Global Limited', 'XMGlobal', 'metaapi', 'https://www.xm.com', TRUE),
  ('20000000-0000-0000-0000-000000000006', 'oanda', 'OANDA Corporation', 'OANDA v20', 'oanda', 'https://www.oanda.com', TRUE),
  ('20000000-0000-0000-0000-000000000007', 'alpaca', 'Alpaca Securities LLC', 'AlpacaMarkets', 'alpaca', 'https://alpaca.markets', TRUE),
  ('20000000-0000-0000-0000-000000000008', 'ftmo', 'FTMO Global Markets', 'FTMO', 'metaapi', 'https://ftmo.com', TRUE)
ON CONFLICT (code) DO NOTHING;

-- Broker Servers
INSERT INTO broker_servers (broker_id, server_name, display_name, classification, region, latency_ms) VALUES
  ('20000000-0000-0000-0000-000000000001', 'MetaQuotes-Demo', 'MetaQuotes-Demo', 'demo', 'Europe-Frankfurt', 12),
  ('20000000-0000-0000-0000-000000000009', 'DerivSVG-Server', 'DerivSVG-Server', 'real', 'Access Server - Germany 02', 21),
  ('20000000-0000-0000-0000-000000000009', 'DerivSVG-Demo', 'DerivSVG-Demo', 'demo', 'Access Server - Singapore', 28),
  ('20000000-0000-0000-0000-000000000010', 'DerivMU-Server', 'DerivMU-Server', 'real', 'Global', 24),
  ('20000000-0000-0000-0000-000000000011', 'DerivBVI-Server', 'DerivBVI-Server', 'real', 'Global', 25),
  ('20000000-0000-0000-0000-000000000002', 'ICMarketsSC-Demo', 'ICMarketsSC-Demo', 'demo', 'US-NewYork', 16),
  ('20000000-0000-0000-0000-000000000002', 'ICMarketsSC-Live01', 'ICMarketsSC-Live01', 'real', 'UK-London', 14),
  ('20000000-0000-0000-0000-000000000003', 'Pepperstone-Demo', 'Pepperstone-Demo', 'demo', 'UK-London', 15),
  ('20000000-0000-0000-0000-000000000003', 'Pepperstone-Edge01', 'Pepperstone-Edge01', 'real', 'UK-London', 11),
  ('20000000-0000-0000-0000-000000000004', 'Exness-MT5Trial', 'Exness-MT5Trial', 'demo', 'Singapore', 22),
  ('20000000-0000-0000-0000-000000000004', 'Exness-MT5Real', 'Exness-MT5Real', 'real', 'Singapore', 19),
  ('20000000-0000-0000-0000-000000000012', 'ExnessBV-MT5Real', 'ExnessBV-MT5Real', 'real', 'Europe', 17),
  ('20000000-0000-0000-0000-000000000013', 'Exness-MT5Real9', 'Exness-MT5Real9', 'real', 'Singapore', 18),
  ('20000000-0000-0000-0000-000000000014', 'HFMarketsGlobal-Live3', 'HFMarketsGlobal-Live3', 'real', 'London', 16),
  ('20000000-0000-0000-0000-000000000015', 'HFMarketsSA-Live', 'HFMarketsSA-Live', 'real', 'Johannesburg', 24),
  ('20000000-0000-0000-0000-000000000016', 'VCGMarkets-Live', 'VCGMarkets-Live', 'real', 'London', 20),
  ('20000000-0000-0000-0000-000000000005', 'XMGlobal-MT5 2', 'XMGlobal-MT5 2 (Real)', 'real', 'Europe-London', 18),
  ('20000000-0000-0000-0000-000000000006', 'OANDA-v20-Practice', 'OANDA v20 Practice API', 'demo', 'US-East', 24),
  ('20000000-0000-0000-0000-000000000006', 'OANDA-v20-Live', 'OANDA v20 Live API', 'real', 'US-East', 21),
  ('20000000-0000-0000-0000-000000000007', 'Alpaca-Paper-v2', 'Alpaca Paper API v2', 'demo', 'US-East', 17),
  ('20000000-0000-0000-0000-000000000007', 'Alpaca-Live-v2', 'Alpaca Live API v2', 'real', 'US-East', 15),
  ('20000000-0000-0000-0000-000000000008', 'FTMO-Demo', 'FTMO-Demo', 'demo', 'Europe-Prague', 16)
ON CONFLICT (server_name) DO NOTHING;
