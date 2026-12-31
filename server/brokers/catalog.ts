import type {
  AccountClassification,
  AdapterType,
  BrokerProviderRecord,
  BrokerServerRecord,
  TradingPlatform,
} from '../../db/schema.ts';

export interface SeedBrokerDef {
  id: string;
  code: string;
  name: string;
  company: string;
  adapterType: AdapterType;
  website: string;
  requiresApiCredentials: boolean;
}

export interface SeedServerSpec {
  id?: string;
  brokerCode: string;
  serverName: string;
  displayName?: string;
  classification: AccountClassification;
  platform: TradingPlatform;
  region: string;
  latencyMs: number;
}

function expandRange(
  brokerCode: string,
  prefix: string,
  start: number,
  end: number,
  opts: {
    classification: AccountClassification;
    platform: TradingPlatform;
    region: string;
    latencyMs: number;
    includeBase?: boolean;
    separator?: string;
  }
): SeedServerSpec[] {
  const list: SeedServerSpec[] = [];
  if (opts.includeBase) {
    list.push({
      brokerCode,
      serverName: prefix,
      displayName: prefix,
      classification: opts.classification,
      platform: opts.platform,
      region: opts.region,
      latencyMs: opts.latencyMs,
    });
  }
  const sep = opts.separator ?? '';
  for (let i = start; i <= end; i++) {
    const serverName = `${prefix}${sep}${i}`;
    list.push({
      brokerCode,
      serverName,
      displayName: serverName,
      classification: opts.classification,
      platform: opts.platform,
      region: opts.region,
      latencyMs: opts.latencyMs,
    });
  }
  return list;
}

function expandPaddedRange(
  brokerCode: string,
  prefix: string,
  start: number,
  end: number,
  opts: {
    classification: AccountClassification;
    platform: TradingPlatform;
    region: string;
    latencyMs: number;
    padWidth?: number;
  }
): SeedServerSpec[] {
  const list: SeedServerSpec[] = [];
  const width = opts.padWidth ?? 2;
  for (let i = start; i <= end; i++) {
    const serverName = `${prefix}${String(i).padStart(width, '0')}`;
    list.push({
      brokerCode,
      serverName,
      displayName: serverName,
      classification: opts.classification,
      platform: opts.platform,
      region: opts.region,
      latencyMs: opts.latencyMs,
    });
  }
  return list;
}

export const KNOWN_BROKERS: SeedBrokerDef[] = [
  // Existing core seeded providers (IDs preserved verbatim for FK compatibility)
  {
    id: '20000000-0000-0000-0000-000000000001',
    code: 'metaquotes',
    name: 'MetaQuotes Ltd.',
    company: 'MetaQuotes',
    adapterType: 'paper_clearing',
    website: 'https://www.metatrader5.com',
    requiresApiCredentials: false,
  },
  {
    id: '20000000-0000-0000-0000-000000000009',
    code: 'deriv_svg',
    name: 'DERIV SVG LLC',
    company: 'DERIV SVG LLC',
    adapterType: 'metaapi',
    website: 'https://deriv.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000010',
    code: 'deriv_mu',
    name: 'Deriv (Mauritius) Ltd',
    company: 'DerivMU',
    adapterType: 'metaapi',
    website: 'https://deriv.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000011',
    code: 'deriv_bvi',
    name: 'Deriv (BVI) Ltd.',
    company: 'DerivBVI',
    adapterType: 'metaapi',
    website: 'https://deriv.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000004',
    code: 'exness_sc',
    name: 'Exness (SC) Ltd',
    company: 'ExnessSCLtd, ExnessSC',
    adapterType: 'metaapi',
    website: 'https://www.exness.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000012',
    code: 'exness_bv',
    name: 'Exness B.V.',
    company: 'ExnessBV',
    adapterType: 'metaapi',
    website: 'https://www.exness.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000013',
    code: 'exness_tech',
    name: 'Exness Technologies Ltd',
    company: 'Exness',
    adapterType: 'metaapi',
    website: 'https://www.exness.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000014',
    code: 'hfm_sv',
    name: 'HF Markets (SV) Ltd.',
    company: 'HFMarketsGlobal',
    adapterType: 'metaapi',
    website: 'https://www.hfm.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000015',
    code: 'hfm_sa',
    name: 'HF Markets SA (Pty) Ltd',
    company: 'HFMarketsSA',
    adapterType: 'metaapi',
    website: 'https://www.hfm.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000016',
    code: 'vcg_markets',
    name: 'VCG Markets Ltd',
    company: 'VCGMarkets',
    adapterType: 'metaapi',
    website: 'https://vcgmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000002',
    code: 'icmarkets',
    name: 'IC Markets (SC)',
    company: 'Raw Trading Ltd',
    adapterType: 'metaapi',
    website: 'https://www.icmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000003',
    code: 'pepperstone',
    name: 'Pepperstone Group Limited',
    company: 'Pepperstone',
    adapterType: 'metaapi',
    website: 'https://www.pepperstone.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000005',
    code: 'xm',
    name: 'XM Global Limited',
    company: 'XMGlobal',
    adapterType: 'metaapi',
    website: 'https://www.xm.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000006',
    code: 'oanda',
    name: 'OANDA Corporation',
    company: 'OANDA v20',
    adapterType: 'oanda',
    website: 'https://www.oanda.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000007',
    code: 'alpaca',
    name: 'Alpaca Securities LLC',
    company: 'AlpacaMarkets',
    adapterType: 'alpaca',
    website: 'https://alpaca.markets',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000008',
    code: 'ftmo',
    name: 'FTMO Global Markets',
    company: 'FTMO',
    adapterType: 'metaapi',
    website: 'https://ftmo.com',
    requiresApiCredentials: true,
  },

  // Expanded Regional Entities & Global Brokers (20000000-...-0000000001XX)
  {
    id: '20000000-0000-0000-0000-000000000101',
    code: 'exness_ke',
    name: 'Exness (KE) Limited',
    company: 'Exness (KE) Ltd, ExnessKE',
    adapterType: 'metaapi',
    website: 'https://www.exness.ke',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000102',
    code: 'exness_vg',
    name: 'Exness (VG) Ltd',
    company: 'ExnessVG',
    adapterType: 'metaapi',
    website: 'https://www.exness.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000103',
    code: 'exness_za',
    name: 'Exness ZA (Pty) Ltd',
    company: 'ExnessZA',
    adapterType: 'metaapi',
    website: 'https://www.exness.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000104',
    code: 'deriv_v',
    name: 'Deriv (V) Ltd',
    company: 'DerivV (Vanuatu)',
    adapterType: 'metaapi',
    website: 'https://deriv.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000105',
    code: 'deriv_fx',
    name: 'Deriv (FX) Ltd',
    company: 'DerivFX (Labuan)',
    adapterType: 'metaapi',
    website: 'https://deriv.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000106',
    code: 'icmarkets_eu',
    name: 'IC Markets (EU) Ltd',
    company: 'IC Markets EU',
    adapterType: 'metaapi',
    website: 'https://www.icmarkets.eu',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000107',
    code: 'icmarkets_au',
    name: 'IC Markets (AU)',
    company: 'International Capital Markets Pty Ltd',
    adapterType: 'metaapi',
    website: 'https://www.icmarkets.com/au',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000108',
    code: 'pepperstone_ke',
    name: 'Pepperstone Markets Kenya Limited',
    company: 'PepperstoneKE',
    adapterType: 'metaapi',
    website: 'https://pepperstone.com/en-ke',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000109',
    code: 'pepperstone_uk',
    name: 'Pepperstone Limited (UK)',
    company: 'PepperstoneUK',
    adapterType: 'metaapi',
    website: 'https://pepperstone.com/en-gb',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000110',
    code: 'hfm_ke',
    name: 'HFM Investments Ltd (Kenya)',
    company: 'HFMarketsKE',
    adapterType: 'metaapi',
    website: 'https://www.hfm.com/ke',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000111',
    code: 'hfm_uk',
    name: 'HF Markets (UK) Ltd',
    company: 'HFMarketsUK',
    adapterType: 'metaapi',
    website: 'https://www.hfm.com/uk',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000112',
    code: 'fbs',
    name: 'FBS Markets Inc.',
    company: 'FBS',
    adapterType: 'metaapi',
    website: 'https://fbs.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000113',
    code: 'octafx',
    name: 'Octa Markets Incorporated',
    company: 'OctaFX, Octa',
    adapterType: 'metaapi',
    website: 'https://www.octafx.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000114',
    code: 'tickmill',
    name: 'Tickmill Ltd',
    company: 'Tickmill Group',
    adapterType: 'metaapi',
    website: 'https://www.tickmill.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000115',
    code: 'roboforex',
    name: 'RoboForex Ltd',
    company: 'RoboForex',
    adapterType: 'metaapi',
    website: 'https://www.roboforex.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000116',
    code: 'vantage',
    name: 'Vantage Global Limited',
    company: 'Vantage International',
    adapterType: 'metaapi',
    website: 'https://www.vantagemarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000117',
    code: 'fpmarkets',
    name: 'FP Markets LLC',
    company: 'First Prudential Markets',
    adapterType: 'metaapi',
    website: 'https://www.fpmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000118',
    code: 'justmarkets',
    name: 'JustMarkets Ltd',
    company: 'Just Global Markets',
    adapterType: 'metaapi',
    website: 'https://justmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000119',
    code: 'fxpro',
    name: 'FxPro Financial Services Ltd',
    company: 'FxPro',
    adapterType: 'metaapi',
    website: 'https://www.fxpro.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000120',
    code: 'avatrade',
    name: 'AVA Trade Ltd',
    company: 'AvaTrade',
    adapterType: 'metaapi',
    website: 'https://www.avatrade.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000121',
    code: 'admirals',
    name: 'Admirals SC Ltd',
    company: 'Admiral Markets',
    adapterType: 'metaapi',
    website: 'https://admirals.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000122',
    code: 'eightcap',
    name: 'Eightcap Global Ltd',
    company: 'Eightcap',
    adapterType: 'metaapi',
    website: 'https://www.eightcap.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000123',
    code: 'axi',
    name: 'AxiCorp Financial Services',
    company: 'Axi, AxiTrader',
    adapterType: 'metaapi',
    website: 'https://www.axi.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000124',
    code: 'thinkmarkets',
    name: 'ThinkMarkets',
    company: 'TF Global Markets Ltd',
    adapterType: 'metaapi',
    website: 'https://www.thinkmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000125',
    code: 'blackbull',
    name: 'BlackBull Markets',
    company: 'Black Bull Group Limited',
    adapterType: 'metaapi',
    website: 'https://blackbull.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000126',
    code: 'fusion',
    name: 'Fusion Markets',
    company: 'Gleneagle Asset Management',
    adapterType: 'metaapi',
    website: 'https://fusionmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000127',
    code: 'moneta',
    name: 'Moneta Markets Ltd',
    company: 'Moneta Markets',
    adapterType: 'metaapi',
    website: 'https://www.monetamarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000128',
    code: 'puprime',
    name: 'PU Prime Ltd',
    company: 'Pacific Union',
    adapterType: 'metaapi',
    website: 'https://www.puprime.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000129',
    code: 'vtmarkets',
    name: 'VT Markets LLC',
    company: 'VT Markets',
    adapterType: 'metaapi',
    website: 'https://www.vtmarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000130',
    code: 'startrader',
    name: 'STARTRADER Financial Markets',
    company: 'STARTRADER',
    adapterType: 'metaapi',
    website: 'https://www.startrader.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000131',
    code: 'litefinance',
    name: 'LiteFinance Global LLC',
    company: 'LiteFinance, LiteForex',
    adapterType: 'metaapi',
    website: 'https://www.litefinance.org',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000132',
    code: 'weltrade',
    name: 'Weltrade (Systemgates Ltd)',
    company: 'Weltrade',
    adapterType: 'metaapi',
    website: 'https://www.weltrade.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000133',
    code: 'fxtm',
    name: 'FXTM (ForexTime Ltd)',
    company: 'Exinity Limited',
    adapterType: 'metaapi',
    website: 'https://www.forextime.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000134',
    code: 'fxcm',
    name: 'FXCM Markets',
    company: 'Forex Capital Markets',
    adapterType: 'metaapi',
    website: 'https://www.fxcm.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000135',
    code: 'swissquote',
    name: 'Swissquote Bank Ltd',
    company: 'Swissquote',
    adapterType: 'metaapi',
    website: 'https://www.swissquote.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000136',
    code: 'bdswiss',
    name: 'BDSwiss Global Ltd',
    company: 'BDSwiss',
    adapterType: 'metaapi',
    website: 'https://global.bdswiss.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000137',
    code: 'blueberry',
    name: 'Blueberry Markets',
    company: 'Blueberry Markets Pty Ltd',
    adapterType: 'metaapi',
    website: 'https://blueberrymarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000138',
    code: 'gomarkets',
    name: 'GO Markets Pty Ltd',
    company: 'GO Markets',
    adapterType: 'metaapi',
    website: 'https://www.gomarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000139',
    code: 'scopemarkets',
    name: 'Scope Markets',
    company: 'Scope Markets Kenya / Global',
    adapterType: 'metaapi',
    website: 'https://www.scopemarkets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000140',
    code: 'infinox',
    name: 'INFINOX Capital Ltd',
    company: 'INFINOX',
    adapterType: 'metaapi',
    website: 'https://www.infinox.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000141',
    code: 'windsor',
    name: 'Windsor Brokers Ltd',
    company: 'Windsor Brokers',
    adapterType: 'metaapi',
    website: 'https://www.windsorbrokers.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000142',
    code: 'alpari',
    name: 'Alpari International',
    company: 'Alpari Limited',
    adapterType: 'metaapi',
    website: 'https://www.alpari.org',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000143',
    code: 'ig_markets',
    name: 'IG Markets Limited',
    company: 'IG Group',
    adapterType: 'metaapi',
    website: 'https://www.ig.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000144',
    code: 'oanda_mt',
    name: 'OANDA (MetaTrader 4/5)',
    company: 'OANDA Corporation MT4/MT5',
    adapterType: 'metaapi',
    website: 'https://www.oanda.com',
    requiresApiCredentials: true,
  },

  // Major Prop Trading Firms (MetaTrader 4/5 via MetaApi)
  {
    id: '20000000-0000-0000-0000-000000000145',
    code: 'fundednext',
    name: 'FundedNext',
    company: 'GrowthNext F.Z.C',
    adapterType: 'metaapi',
    website: 'https://fundednext.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000146',
    code: 'the5ers',
    name: 'The5ers Funding Traders',
    company: 'Five Percent Online Ltd',
    adapterType: 'metaapi',
    website: 'https://the5ers.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000147',
    code: 'fundingpips',
    name: 'Funding Pips',
    company: 'Funding Pips FZCO',
    adapterType: 'metaapi',
    website: 'https://www.fundingpips.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000148',
    code: 'e8markets',
    name: 'E8 Markets',
    company: 'E8 Funding LLC',
    adapterType: 'metaapi',
    website: 'https://e8markets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000149',
    code: 'alphacapital',
    name: 'Alpha Capital Group',
    company: 'Alpha Capital Group Limited',
    adapterType: 'metaapi',
    website: 'https://alphacapitalgroup.uk',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000150',
    code: 'maven',
    name: 'Maven Trading',
    company: 'Maven Trading Ltd',
    adapterType: 'metaapi',
    website: 'https://maventrading.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000151',
    code: 'tmgm',
    name: 'TMGM (Trademax Global Markets)',
    company: 'Trademax Global Limited',
    adapterType: 'metaapi',
    website: 'https://www.tmgm.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000152',
    code: 'dooprime',
    name: 'Doo Prime',
    company: 'Doo Prime Vanuatu Limited',
    adapterType: 'metaapi',
    website: 'https://www.dooprime.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000153',
    code: 'multibank',
    name: 'MultiBank Group',
    company: 'MEX Atlantic Corporation',
    adapterType: 'metaapi',
    website: 'https://multibankfx.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000154',
    code: 'atfx',
    name: 'ATFX Global Markets',
    company: 'AT Global Markets Intl',
    adapterType: 'metaapi',
    website: 'https://www.atfx.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000155',
    code: 'tradenation',
    name: 'Trade Nation',
    company: 'Trade Nation Financial Markets',
    adapterType: 'metaapi',
    website: 'https://tradenation.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000156',
    code: 'hankotrade',
    name: 'Hankotrade',
    company: 'Hanko Trade LLC',
    adapterType: 'metaapi',
    website: 'https://hankotrade.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000157',
    code: 'm4markets',
    name: 'M4Markets',
    company: 'Trinota Markets (Global) Limited',
    adapterType: 'metaapi',
    website: 'https://www.m4markets.com',
    requiresApiCredentials: true,
  },
  {
    id: '20000000-0000-0000-0000-000000000158',
    code: 'toptier',
    name: 'TopTier Trader',
    company: 'TopTier Trader LLC',
    adapterType: 'metaapi',
    website: 'https://toptiertrader.com',
    requiresApiCredentials: true,
  },
];

// Existing baseline server specs (preserving exact UUIDs from 0002 & 0003 & store.ts)
const LEGACY_SERVERS: SeedServerSpec[] = [
  { id: '30000000-0000-0000-0000-000000000001', brokerCode: 'metaquotes', serverName: 'MetaQuotes-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 12 },
  { id: '30000000-0000-0000-0000-000000000014', brokerCode: 'deriv_svg', serverName: 'DerivSVG-Server', classification: 'real', platform: 'mt5', region: 'Access Server - Germany 02', latencyMs: 21 },
  { id: '30000000-0000-0000-0000-000000000015', brokerCode: 'deriv_svg', serverName: 'DerivSVG-Demo', classification: 'demo', platform: 'mt5', region: 'Access Server - Singapore', latencyMs: 28 },
  { id: '30000000-0000-0000-0000-000000000016', brokerCode: 'deriv_mu', serverName: 'DerivMU-Server', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 24 },
  { id: '30000000-0000-0000-0000-000000000017', brokerCode: 'deriv_bvi', serverName: 'DerivBVI-Server', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 25 },
  { id: '30000000-0000-0000-0000-000000000002', brokerCode: 'icmarkets', serverName: 'ICMarketsSC-Demo', classification: 'demo', platform: 'mt5', region: 'US-NewYork', latencyMs: 16 },
  { id: '30000000-0000-0000-0000-000000000003', brokerCode: 'icmarkets', serverName: 'ICMarketsSC-Live01', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { id: '30000000-0000-0000-0000-000000000004', brokerCode: 'pepperstone', serverName: 'Pepperstone-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { id: '30000000-0000-0000-0000-000000000005', brokerCode: 'pepperstone', serverName: 'Pepperstone-Edge01', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 11 },
  { id: '30000000-0000-0000-0000-000000000006', brokerCode: 'exness_sc', serverName: 'Exness-MT5Trial', classification: 'demo', platform: 'mt5', region: 'Singapore', latencyMs: 22 },
  { id: '30000000-0000-0000-0000-000000000007', brokerCode: 'exness_sc', serverName: 'Exness-MT5Real', classification: 'real', platform: 'mt5', region: 'Singapore', latencyMs: 19 },
  { id: '30000000-0000-0000-0000-000000000018', brokerCode: 'exness_bv', serverName: 'ExnessBV-MT5Real', classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 17 },
  { id: '30000000-0000-0000-0000-000000000019', brokerCode: 'exness_tech', serverName: 'Exness-MT5Real9', classification: 'real', platform: 'mt5', region: 'Singapore', latencyMs: 18 },
  { id: '30000000-0000-0000-0000-000000000020', brokerCode: 'hfm_sv', serverName: 'HFMarketsGlobal-Live3', classification: 'real', platform: 'mt5', region: 'London', latencyMs: 16 },
  { id: '30000000-0000-0000-0000-000000000021', brokerCode: 'hfm_sa', serverName: 'HFMarketsSA-Live', classification: 'real', platform: 'mt5', region: 'Johannesburg', latencyMs: 24 },
  { id: '30000000-0000-0000-0000-000000000022', brokerCode: 'vcg_markets', serverName: 'VCGMarkets-Live', classification: 'real', platform: 'mt5', region: 'London', latencyMs: 20 },
  { id: '30000000-0000-0000-0000-000000000008', brokerCode: 'xm', serverName: 'XMGlobal-MT5 2', classification: 'real', platform: 'mt5', region: 'Europe-London', latencyMs: 18 },
  { id: '30000000-0000-0000-0000-000000000009', brokerCode: 'oanda', serverName: 'OANDA-v20-Practice', displayName: 'OANDA v20 Practice', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 24 },
  { id: '30000000-0000-0000-0000-000000000010', brokerCode: 'oanda', serverName: 'OANDA-v20-Live', displayName: 'OANDA v20 Live', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 21 },
  { id: '30000000-0000-0000-0000-000000000011', brokerCode: 'alpaca', serverName: 'Alpaca-Paper-v2', displayName: 'Alpaca Paper v2', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 17 },
  { id: '30000000-0000-0000-0000-000000000012', brokerCode: 'alpaca', serverName: 'Alpaca-Live-v2', displayName: 'Alpaca Live v2', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 15 },
  { id: '30000000-0000-0000-0000-000000000013', brokerCode: 'ftmo', serverName: 'FTMO-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Prague', latencyMs: 16 },
  { id: '30000000-0000-0000-0000-000000000030', brokerCode: 'icmarkets', serverName: 'ICMarketsSC-Demo02', displayName: 'ICMarketsSC-Demo02 (MT4)', classification: 'demo', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },
  { id: '30000000-0000-0000-0000-000000000031', brokerCode: 'icmarkets', serverName: 'ICMarketsSC-Live02', displayName: 'ICMarketsSC-Live02 (MT4)', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 14 },
  { id: '30000000-0000-0000-0000-000000000032', brokerCode: 'pepperstone', serverName: 'Pepperstone-Demo01', displayName: 'Pepperstone-Demo01 (MT4)', classification: 'demo', platform: 'mt4', region: 'UK-London', latencyMs: 15 },
  { id: '30000000-0000-0000-0000-000000000033', brokerCode: 'exness_sc', serverName: 'Exness-Trial6', displayName: 'Exness-Trial6 (MT4)', classification: 'demo', platform: 'mt4', region: 'Singapore', latencyMs: 21 },
  { id: '30000000-0000-0000-0000-000000000034', brokerCode: 'exness_sc', serverName: 'Exness-Real12', displayName: 'Exness-Real12 (MT4)', classification: 'real', platform: 'mt4', region: 'Singapore', latencyMs: 19 },
  { id: '30000000-0000-0000-0000-000000000035', brokerCode: 'deriv_svg', serverName: 'DerivSVG-MT4-Demo', displayName: 'DerivSVG-MT4-Demo (MT4)', classification: 'demo', platform: 'mt4', region: 'Singapore', latencyMs: 26 },
  { id: '30000000-0000-0000-0000-000000000036', brokerCode: 'deriv_svg', serverName: 'DerivSVG-MT4-Server', displayName: 'DerivSVG-MT4-Server (MT4)', classification: 'real', platform: 'mt4', region: 'Germany', latencyMs: 22 },
  { id: '30000000-0000-0000-0000-000000000037', brokerCode: 'pepperstone', serverName: 'Pepperstone-Live01', displayName: 'Pepperstone-Live01 (MT4)', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 12 },
  { id: '30000000-0000-0000-0000-000000000038', brokerCode: 'xm', serverName: 'XMGlobal-Real 15', displayName: 'XMGlobal-Real 15 (MT4)', classification: 'real', platform: 'mt4', region: 'Europe-London', latencyMs: 18 },
];

const EXPANDED_SERVERS_RAW: SeedServerSpec[] = [
  // MetaQuotes
  { brokerCode: 'metaquotes', serverName: 'MetaQuotes-Demo02', classification: 'demo', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 14 },

  // Exness (SC) — numbered MT5 & MT4 Real/Trial server ranges
  ...expandRange('exness_sc', 'Exness-MT5Real', 2, 35, { classification: 'real', platform: 'mt5', region: 'Global-SG/EU', latencyMs: 18 }),
  ...expandRange('exness_sc', 'Exness-MT5Trial', 2, 15, { classification: 'demo', platform: 'mt5', region: 'Global-SG/EU', latencyMs: 21 }),
  ...expandRange('exness_sc', 'Exness-Real', 1, 25, { classification: 'real', platform: 'mt4', region: 'Global-SG/EU', latencyMs: 19, includeBase: true }),
  ...expandRange('exness_sc', 'Exness-Trial', 1, 15, { classification: 'demo', platform: 'mt4', region: 'Global-SG/EU', latencyMs: 22, includeBase: true }),

  // Exness (KE) Ltd — Kenya entity (including ExnessKE-MT5Real21)
  ...expandRange('exness_ke', 'ExnessKE-MT5Real', 2, 35, { classification: 'real', platform: 'mt5', region: 'Africa/Europe', latencyMs: 19, includeBase: true }),
  ...expandRange('exness_ke', 'ExnessKE-MT5Trial', 2, 12, { classification: 'demo', platform: 'mt5', region: 'Africa/Europe', latencyMs: 22, includeBase: true }),
  ...expandRange('exness_ke', 'ExnessKE-Real', 2, 20, { classification: 'real', platform: 'mt4', region: 'Africa/Europe', latencyMs: 20, includeBase: true }),
  ...expandRange('exness_ke', 'ExnessKE-Trial', 2, 10, { classification: 'demo', platform: 'mt4', region: 'Africa/Europe', latencyMs: 23, includeBase: true }),

  // Exness B.V., Technologies, VG, ZA
  ...expandRange('exness_bv', 'ExnessBV-MT5Real', 2, 15, { classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 17 }),
  { brokerCode: 'exness_bv', serverName: 'ExnessBV-MT5Trial', classification: 'demo', platform: 'mt5', region: 'Europe', latencyMs: 19 },
  ...expandRange('exness_bv', 'ExnessBV-Real', 1, 10, { classification: 'real', platform: 'mt4', region: 'Europe', latencyMs: 18, includeBase: true }),
  { brokerCode: 'exness_bv', serverName: 'ExnessBV-Trial', classification: 'demo', platform: 'mt4', region: 'Europe', latencyMs: 20 },
  { brokerCode: 'exness_tech', serverName: 'ExnessTechnologies-MT5Real', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 18 },
  { brokerCode: 'exness_tech', serverName: 'ExnessTechnologies-MT5Trial', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 20 },
  ...expandRange('exness_vg', 'ExnessVG-MT5Real', 2, 10, { classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 19, includeBase: true }),
  { brokerCode: 'exness_vg', serverName: 'ExnessVG-MT5Trial', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 21 },
  ...expandRange('exness_za', 'ExnessZA-MT5Real', 2, 10, { classification: 'real', platform: 'mt5', region: 'SouthAfrica', latencyMs: 22, includeBase: true }),
  { brokerCode: 'exness_za', serverName: 'ExnessZA-MT5Trial', classification: 'demo', platform: 'mt5', region: 'SouthAfrica', latencyMs: 24 },

  // Deriv entities
  { brokerCode: 'deriv_svg', serverName: 'DerivSVG-Server-02', classification: 'real', platform: 'mt5', region: 'Access Server - London', latencyMs: 20 },
  { brokerCode: 'deriv_svg', serverName: 'DerivSVG-Server-03', classification: 'real', platform: 'mt5', region: 'Access Server - Singapore', latencyMs: 24 },
  { brokerCode: 'deriv_mu', serverName: 'DerivMU-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 25 },
  { brokerCode: 'deriv_bvi', serverName: 'DerivBVI-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 26 },
  { brokerCode: 'deriv_v', serverName: 'DerivV-Server', classification: 'real', platform: 'mt5', region: 'Asia-Pacific', latencyMs: 23 },
  { brokerCode: 'deriv_v', serverName: 'DerivV-Demo', classification: 'demo', platform: 'mt5', region: 'Asia-Pacific', latencyMs: 25 },
  { brokerCode: 'deriv_fx', serverName: 'DerivFX-Server', classification: 'real', platform: 'mt5', region: 'Asia-Labuan', latencyMs: 24 },
  { brokerCode: 'deriv_fx', serverName: 'DerivFX-Demo', classification: 'demo', platform: 'mt5', region: 'Asia-Labuan', latencyMs: 26 },

  // IC Markets (SC, EU, AU)
  ...expandPaddedRange('icmarkets', 'ICMarketsSC-Live', 3, 12, { classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 14 }),
  ...expandPaddedRange('icmarkets', 'ICMarketsSC-Demo', 3, 6, { classification: 'demo', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 }),
  { brokerCode: 'icmarkets', serverName: 'ICMarketsSC-MT5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 13 },
  { brokerCode: 'icmarkets', serverName: 'ICMarketsSC-MT5-2', classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 15 },
  { brokerCode: 'icmarkets', serverName: 'ICMarketsSC-MT5-4', classification: 'real', platform: 'mt5', region: 'Asia-Singapore', latencyMs: 18 },
  { brokerCode: 'icmarkets', serverName: 'ICMarketsSC-MT5-5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'icmarkets_eu', serverName: 'ICMarketsEU-MT5', classification: 'real', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 12 },
  { brokerCode: 'icmarkets_eu', serverName: 'ICMarketsEU-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 14 },
  ...expandPaddedRange('icmarkets_eu', 'ICMarketsEU-Live', 1, 5, { classification: 'real', platform: 'mt4', region: 'Europe-Frankfurt', latencyMs: 13 }),
  { brokerCode: 'icmarkets_au', serverName: 'ICMarketsAU-MT5', classification: 'real', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 16 },
  { brokerCode: 'icmarkets_au', serverName: 'ICMarketsAU-Demo', classification: 'demo', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 17 },
  ...expandPaddedRange('icmarkets_au', 'ICMarketsAU-Live', 1, 5, { classification: 'real', platform: 'mt4', region: 'Asia-Sydney', latencyMs: 16 }),

  // Pepperstone (Global, KE, UK)
  ...expandPaddedRange('pepperstone', 'Pepperstone-Edge', 2, 10, { classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 12 }),
  ...expandPaddedRange('pepperstone', 'Pepperstone-MT5-Live', 1, 4, { classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 11 }),
  { brokerCode: 'pepperstone', serverName: 'Pepperstone-MT5-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'pepperstone_ke', serverName: 'PepperstoneKE-MT5-Live', classification: 'real', platform: 'mt5', region: 'Africa-Nairobi', latencyMs: 19 },
  { brokerCode: 'pepperstone_ke', serverName: 'PepperstoneKE-Live01', classification: 'real', platform: 'mt4', region: 'Africa-Nairobi', latencyMs: 20 },
  { brokerCode: 'pepperstone_ke', serverName: 'PepperstoneKE-Demo', classification: 'demo', platform: 'mt5', region: 'Africa-Nairobi', latencyMs: 21 },
  { brokerCode: 'pepperstone_uk', serverName: 'PepperstoneUK-MT5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 11 },
  { brokerCode: 'pepperstone_uk', serverName: 'PepperstoneUK-Live01', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 12 },
  { brokerCode: 'pepperstone_uk', serverName: 'PepperstoneUK-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 14 },

  // XM Global
  { brokerCode: 'xm', serverName: 'XMGlobal-MT5', classification: 'real', platform: 'mt5', region: 'Europe-London', latencyMs: 17 },
  ...expandRange('xm', 'XMGlobal-MT5', 3, 15, { classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 18, separator: ' ' }),
  ...expandRange('xm', 'XMGlobal-Demo', 2, 5, { classification: 'demo', platform: 'mt5', region: 'Europe-London', latencyMs: 19, includeBase: true, separator: ' ' }),
  ...expandRange('xm', 'XMGlobal-Real', 1, 14, { classification: 'real', platform: 'mt4', region: 'Europe-London', latencyMs: 18, separator: ' ' }),
  ...expandRange('xm', 'XMGlobal-Real', 16, 40, { classification: 'real', platform: 'mt4', region: 'Global', latencyMs: 19, separator: ' ' }),

  // HF Markets (Global, SA, KE, UK)
  ...expandRange('hfm_sv', 'HFMarketsGlobal-Live', 1, 2, { classification: 'real', platform: 'mt5', region: 'London', latencyMs: 16 }),
  ...expandRange('hfm_sv', 'HFMarketsGlobal-Live', 4, 5, { classification: 'real', platform: 'mt5', region: 'London', latencyMs: 17 }),
  { brokerCode: 'hfm_sv', serverName: 'HFMarketsGlobal-Demo', classification: 'demo', platform: 'mt5', region: 'London', latencyMs: 18 },
  { brokerCode: 'hfm_sv', serverName: 'HFMarketsGlobal-MT4Live', classification: 'real', platform: 'mt4', region: 'London', latencyMs: 17 },
  { brokerCode: 'hfm_sa', serverName: 'HFMarketsSA-Live2', classification: 'real', platform: 'mt5', region: 'Johannesburg', latencyMs: 23 },
  { brokerCode: 'hfm_sa', serverName: 'HFMarketsSA-Demo', classification: 'demo', platform: 'mt5', region: 'Johannesburg', latencyMs: 25 },
  { brokerCode: 'hfm_ke', serverName: 'HFMarketsKE-Live', classification: 'real', platform: 'mt5', region: 'Nairobi/London', latencyMs: 20 },
  { brokerCode: 'hfm_ke', serverName: 'HFMarketsKE-Demo', classification: 'demo', platform: 'mt5', region: 'Nairobi/London', latencyMs: 22 },
  { brokerCode: 'hfm_uk', serverName: 'HFMarketsUK-Live', classification: 'real', platform: 'mt5', region: 'London', latencyMs: 15 },
  { brokerCode: 'hfm_uk', serverName: 'HFMarketsUK-Demo', classification: 'demo', platform: 'mt5', region: 'London', latencyMs: 17 },

  // VCG Markets
  { brokerCode: 'vcg_markets', serverName: 'VCGMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'London', latencyMs: 21 },

  // FBS
  ...expandRange('fbs', 'FBS-Real', 2, 12, { classification: 'real', platform: 'mt5', region: 'Singapore/EU', latencyMs: 18, includeBase: true, separator: '-' }),
  { brokerCode: 'fbs', serverName: 'FBS-Demo', classification: 'demo', platform: 'mt5', region: 'Singapore/EU', latencyMs: 20 },
  { brokerCode: 'fbs', serverName: 'FBS-Real-MT4', classification: 'real', platform: 'mt4', region: 'Singapore/EU', latencyMs: 19 },

  // OctaFX
  ...expandRange('octafx', 'OctaFX-Real', 2, 10, { classification: 'real', platform: 'mt4', region: 'Europe-Amsterdam', latencyMs: 17, includeBase: true }),
  { brokerCode: 'octafx', serverName: 'OctaFX-Demo', classification: 'demo', platform: 'mt4', region: 'Europe-Amsterdam', latencyMs: 18 },
  { brokerCode: 'octafx', serverName: 'OctaMarkets-MT5', classification: 'real', platform: 'mt5', region: 'Europe-Amsterdam', latencyMs: 16 },
  { brokerCode: 'octafx', serverName: 'OctaMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Amsterdam', latencyMs: 18 },

  // Tickmill
  ...expandPaddedRange('tickmill', 'Tickmill-Live', 2, 10, { classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 13 }),
  { brokerCode: 'tickmill', serverName: 'Tickmill-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 12 },
  { brokerCode: 'tickmill', serverName: 'Tickmill-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'tickmill', serverName: 'TickmillUK-Live01', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 12 },
  { brokerCode: 'tickmill', serverName: 'TickmillSC-MT5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 13 },

  // RoboForex
  ...expandRange('roboforex', 'RoboForex-Pro', 2, 6, { classification: 'real', platform: 'mt4', region: 'Europe-Frankfurt', latencyMs: 15, includeBase: true, separator: '-' }),
  { brokerCode: 'roboforex', serverName: 'RoboForex-ECN', classification: 'real', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 14 },
  { brokerCode: 'roboforex', serverName: 'RoboForex-Prime', classification: 'real', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 14 },
  { brokerCode: 'roboforex', serverName: 'RoboForex-ProCent', classification: 'real', platform: 'mt4', region: 'Europe-Frankfurt', latencyMs: 16 },
  { brokerCode: 'roboforex', serverName: 'RoboForex-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Frankfurt', latencyMs: 16 },

  // Vantage
  ...expandRange('vantage', 'VantageInternational-Live', 2, 10, { classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15, includeBase: true, separator: ' ' }),
  { brokerCode: 'vantage', serverName: 'VantageInternational-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  { brokerCode: 'vantage', serverName: 'VantageGlobalPrime-Live', classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },

  // FP Markets
  ...expandRange('fpmarkets', 'FPMarketsLLC-Live', 2, 5, { classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 14, includeBase: true }),
  { brokerCode: 'fpmarkets', serverName: 'FPMarkets-Live', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'fpmarkets', serverName: 'FPMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 16 },

  // JustMarkets
  ...expandRange('justmarkets', 'JustMarkets-Live', 2, 6, { classification: 'real', platform: 'mt5', region: 'Singapore/EU', latencyMs: 17, includeBase: true }),
  { brokerCode: 'justmarkets', serverName: 'JustMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'Singapore/EU', latencyMs: 19 },
  { brokerCode: 'justmarkets', serverName: 'JustMarkets-Real', classification: 'real', platform: 'mt4', region: 'Singapore/EU', latencyMs: 18 },

  // FxPro
  ...expandPaddedRange('fxpro', 'FxPro.com-Real', 1, 8, { classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 13 }),
  ...expandPaddedRange('fxpro', 'FxPro.com-Demo', 1, 4, { classification: 'demo', platform: 'mt4', region: 'UK-London', latencyMs: 15 }),
  { brokerCode: 'fxpro', serverName: 'FxPro.com-MT5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 12 },
  { brokerCode: 'fxpro', serverName: 'FxPro-MT5', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 13 },

  // AvaTrade
  ...expandRange('avatrade', 'Ava-Real', 1, 5, { classification: 'real', platform: 'mt4', region: 'Europe-Dublin', latencyMs: 16, separator: ' ' }),
  { brokerCode: 'avatrade', serverName: 'Ava-Demo 1', classification: 'demo', platform: 'mt4', region: 'Europe-Dublin', latencyMs: 18 },
  { brokerCode: 'avatrade', serverName: 'AvaTrade-MT5', classification: 'real', platform: 'mt5', region: 'Europe-Dublin', latencyMs: 15 },
  { brokerCode: 'avatrade', serverName: 'AvaTrade-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Dublin', latencyMs: 17 },

  // Admirals
  { brokerCode: 'admirals', serverName: 'AdmiralsSC-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 13 },
  { brokerCode: 'admirals', serverName: 'AdmiralsSC-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'admirals', serverName: 'AdmiralMarkets-Live', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'admirals', serverName: 'AdmiralMarkets-Live2', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'admirals', serverName: 'AdmiralMarkets-Demo', classification: 'demo', platform: 'mt4', region: 'UK-London', latencyMs: 15 },

  // Eightcap
  ...expandRange('eightcap', 'Eightcap-Real', 2, 5, { classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14, includeBase: true, separator: '-' }),
  { brokerCode: 'eightcap', serverName: 'Eightcap-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'eightcap', serverName: 'Eightcap-MT4-Real', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 15 },

  // Axi
  ...expandPaddedRange('axi', 'Axi.Intl-Live', 1, 8, { classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 14 }),
  { brokerCode: 'axi', serverName: 'Axi.Intl-Demo01', classification: 'demo', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },
  { brokerCode: 'axi', serverName: 'AxiTrader-MT5', classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 14 },

  // ThinkMarkets, BlackBull, Fusion, Moneta, PU Prime, VT Markets, STARTRADER
  ...expandRange('thinkmarkets', 'ThinkMarkets-Live', 2, 5, { classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14, includeBase: true, separator: ' ' }),
  { brokerCode: 'thinkmarkets', serverName: 'ThinkMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'blackbull', serverName: 'BlackBullMarkets-Live', classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 14 },
  { brokerCode: 'blackbull', serverName: 'BlackBullMarkets-Live2', classification: 'real', platform: 'mt5', region: 'Asia-Tokyo', latencyMs: 17 },
  { brokerCode: 'blackbull', serverName: 'BlackBullMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'US-NewYork', latencyMs: 16 },
  { brokerCode: 'fusion', serverName: 'FusionMarkets-Live', classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 13 },
  { brokerCode: 'fusion', serverName: 'FusionMarkets-Live2', classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 14 },
  { brokerCode: 'fusion', serverName: 'FusionMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'US-NewYork', latencyMs: 15 },
  { brokerCode: 'moneta', serverName: 'MonetaMarkets-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'moneta', serverName: 'MonetaMarkets-Live2', classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },
  { brokerCode: 'moneta', serverName: 'MonetaMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  ...expandRange('puprime', 'PUPrime-Live', 2, 5, { classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16, includeBase: true }),
  { brokerCode: 'puprime', serverName: 'PUPrime-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  ...expandRange('vtmarkets', 'VTMarkets-Live', 2, 5, { classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16, includeBase: true }),
  { brokerCode: 'vtmarkets', serverName: 'VTMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  ...expandRange('startrader', 'STARTRADER-Live', 2, 5, { classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 17, includeBase: true }),
  { brokerCode: 'startrader', serverName: 'STARTRADER-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 19 },

  // LiteFinance, Weltrade, FXTM, FXCM, Swissquote, BDSwiss, Blueberry, GO, Scope, Infinox, Windsor, Alpari, IG, OANDA MT
  { brokerCode: 'litefinance', serverName: 'LiteFinance-MT5-Live', classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 17 },
  { brokerCode: 'litefinance', serverName: 'LiteFinance-MT5-Demo', classification: 'demo', platform: 'mt5', region: 'Europe', latencyMs: 19 },
  { brokerCode: 'litefinance', serverName: 'LiteFinance-ECN', classification: 'real', platform: 'mt4', region: 'Europe', latencyMs: 18 },
  { brokerCode: 'weltrade', serverName: 'Weltrade-Live', classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 18 },
  { brokerCode: 'weltrade', serverName: 'Weltrade-Demo', classification: 'demo', platform: 'mt5', region: 'Europe', latencyMs: 20 },
  { brokerCode: 'fxtm', serverName: 'ForexTimeFXTM-MT5', classification: 'real', platform: 'mt5', region: 'Europe-London', latencyMs: 16 },
  { brokerCode: 'fxtm', serverName: 'ForexTimeFXTM-ECN', classification: 'real', platform: 'mt4', region: 'Europe-London', latencyMs: 16 },
  { brokerCode: 'fxtm', serverName: 'ForexTimeFXTM-Standard', classification: 'real', platform: 'mt4', region: 'Europe-London', latencyMs: 17 },
  { brokerCode: 'fxtm', serverName: 'ForexTimeFXTM-Cent', classification: 'real', platform: 'mt4', region: 'Europe-London', latencyMs: 18 },
  { brokerCode: 'fxtm', serverName: 'ForexTimeFXTM-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-London', latencyMs: 18 },
  ...expandPaddedRange('fxcm', 'FXCM-USDReal', 1, 5, { classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 15 }),
  { brokerCode: 'fxcm', serverName: 'FXCM-USDDemo01', classification: 'demo', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },
  { brokerCode: 'swissquote', serverName: 'Swissquote-Server', classification: 'real', platform: 'mt5', region: 'Europe-Zurich', latencyMs: 12 },
  { brokerCode: 'swissquote', serverName: 'SwissquoteLtd-Server', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 13 },
  { brokerCode: 'swissquote', serverName: 'Swissquote-Demo', classification: 'demo', platform: 'mt5', region: 'Europe-Zurich', latencyMs: 14 },
  { brokerCode: 'bdswiss', serverName: 'BDSwissGlobal-Server', classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 16 },
  { brokerCode: 'bdswiss', serverName: 'BDSwiss-Demo', classification: 'demo', platform: 'mt5', region: 'Europe', latencyMs: 18 },
  { brokerCode: 'blueberry', serverName: 'BlueberryMarkets-Live', classification: 'real', platform: 'mt5', region: 'US-NewYork', latencyMs: 15 },
  { brokerCode: 'blueberry', serverName: 'BlueberryMarkets-Live02', classification: 'real', platform: 'mt4', region: 'US-NewYork', latencyMs: 16 },
  { brokerCode: 'blueberry', serverName: 'BlueberryMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'US-NewYork', latencyMs: 17 },
  { brokerCode: 'gomarkets', serverName: 'GOMarkets-Live', classification: 'real', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 15 },
  { brokerCode: 'gomarkets', serverName: 'GOMarkets-Live02', classification: 'real', platform: 'mt4', region: 'Asia-Sydney', latencyMs: 16 },
  { brokerCode: 'gomarkets', serverName: 'GOMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 17 },
  { brokerCode: 'scopemarkets', serverName: 'ScopeMarkets-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'scopemarkets', serverName: 'ScopeMarketsKE-Live', classification: 'real', platform: 'mt5', region: 'Africa-Nairobi', latencyMs: 21 },
  { brokerCode: 'scopemarkets', serverName: 'ScopeMarkets-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 18 },
  { brokerCode: 'infinox', serverName: 'INFINOX-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'infinox', serverName: 'INFINOX-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'windsor', serverName: 'WindsorBrokers-REAL', classification: 'real', platform: 'mt4', region: 'Europe', latencyMs: 17 },
  { brokerCode: 'windsor', serverName: 'WindsorBrokers-DEMO', classification: 'demo', platform: 'mt4', region: 'Europe', latencyMs: 19 },
  { brokerCode: 'alpari', serverName: 'Alpari-MT5', classification: 'real', platform: 'mt5', region: 'Europe', latencyMs: 16 },
  { brokerCode: 'alpari', serverName: 'Alpari-Pro.ECN', classification: 'real', platform: 'mt4', region: 'Europe', latencyMs: 16 },
  { brokerCode: 'alpari', serverName: 'Alpari-Demo', classification: 'demo', platform: 'mt5', region: 'Europe', latencyMs: 18 },
  { brokerCode: 'ig_markets', serverName: 'IG-LIVE', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 13 },
  { brokerCode: 'ig_markets', serverName: 'IG-DEMO', classification: 'demo', platform: 'mt4', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'oanda_mt', serverName: 'OANDA-MT5', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 15 },
  { brokerCode: 'oanda_mt', serverName: 'OANDA-MT5-Demo', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 17 },
  { brokerCode: 'oanda_mt', serverName: 'OANDA-MT4-Live', classification: 'real', platform: 'mt4', region: 'US-East', latencyMs: 16 },
  { brokerCode: 'oanda_mt', serverName: 'OANDA-MT4-Demo', classification: 'demo', platform: 'mt4', region: 'US-East', latencyMs: 18 },

  // Prop Firms
  { brokerCode: 'ftmo', serverName: 'FTMO-Demo2', classification: 'demo', platform: 'mt5', region: 'Europe-Prague', latencyMs: 16 },
  ...expandRange('ftmo', 'FTMO-Server', 2, 4, { classification: 'real', platform: 'mt5', region: 'Europe-Prague', latencyMs: 14, includeBase: true }),
  { brokerCode: 'fundednext', serverName: 'FundedNext-Server', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16 },
  { brokerCode: 'fundednext', serverName: 'FundedNext-Server 2', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 17 },
  { brokerCode: 'fundednext', serverName: 'FundedNext-Server 3', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 17 },
  { brokerCode: 'fundednext', serverName: 'FundedNext-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  { brokerCode: 'the5ers', serverName: 'The5ers-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'the5ers', serverName: 'FivePercentOnline-Real', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'the5ers', serverName: 'The5ers-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  { brokerCode: 'fundingpips', serverName: 'FundingPips-Live', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16 },
  { brokerCode: 'fundingpips', serverName: 'FundingPips-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  { brokerCode: 'e8markets', serverName: 'E8Markets-Live', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 15 },
  { brokerCode: 'e8markets', serverName: 'E8Markets-Demo', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 17 },
  { brokerCode: 'alphacapital', serverName: 'AlphaCapital-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'alphacapital', serverName: 'AlphaCapital-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'maven', serverName: 'Maven-Live', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16 },
  { brokerCode: 'maven', serverName: 'Maven-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  { brokerCode: 'xm', serverName: 'XMTrading-MT5', classification: 'real', platform: 'mt5', region: 'Asia-Tokyo', latencyMs: 18 },
  ...expandRange('xm', 'XMTrading-Real', 1, 10, { classification: 'real', platform: 'mt4', region: 'Asia-Tokyo', latencyMs: 19, separator: ' ' }),
  { brokerCode: 'tmgm', serverName: 'TMGM-Live', classification: 'real', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 15 },
  { brokerCode: 'tmgm', serverName: 'TMGM-Live02', classification: 'real', platform: 'mt4', region: 'Asia-Sydney', latencyMs: 16 },
  { brokerCode: 'tmgm', serverName: 'TMGM-Demo', classification: 'demo', platform: 'mt5', region: 'Asia-Sydney', latencyMs: 17 },
  { brokerCode: 'dooprime', serverName: 'DooPrime-Live', classification: 'real', platform: 'mt5', region: 'Global', latencyMs: 16 },
  { brokerCode: 'dooprime', serverName: 'DooPrime-Live2', classification: 'real', platform: 'mt4', region: 'Global', latencyMs: 17 },
  { brokerCode: 'dooprime', serverName: 'DooPrime-Demo', classification: 'demo', platform: 'mt5', region: 'Global', latencyMs: 18 },
  { brokerCode: 'multibank', serverName: 'MultiBank-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'multibank', serverName: 'MultiBank-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  { brokerCode: 'atfx', serverName: 'ATFX-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'atfx', serverName: 'ATFX-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  { brokerCode: 'tradenation', serverName: 'TradeNation-Live', classification: 'real', platform: 'mt4', region: 'UK-London', latencyMs: 14 },
  { brokerCode: 'tradenation', serverName: 'TradeNation-Demo', classification: 'demo', platform: 'mt4', region: 'UK-London', latencyMs: 16 },
  { brokerCode: 'hankotrade', serverName: 'Hankotrade-Live', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 16 },
  { brokerCode: 'hankotrade', serverName: 'Hankotrade-Demo', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 18 },
  { brokerCode: 'm4markets', serverName: 'M4Markets-Live', classification: 'real', platform: 'mt5', region: 'UK-London', latencyMs: 15 },
  { brokerCode: 'm4markets', serverName: 'M4Markets-Demo', classification: 'demo', platform: 'mt5', region: 'UK-London', latencyMs: 17 },
  { brokerCode: 'toptier', serverName: 'TopTierTrader-Live', classification: 'real', platform: 'mt5', region: 'US-East', latencyMs: 15 },
  { brokerCode: 'toptier', serverName: 'TopTierTrader-Demo', classification: 'demo', platform: 'mt5', region: 'US-East', latencyMs: 17 },
];

const BROKER_BY_CODE = new Map<string, SeedBrokerDef>(KNOWN_BROKERS.map((b) => [b.code, b]));

export function getKnownBrokers(createdAt = new Date().toISOString()): BrokerProviderRecord[] {
  return KNOWN_BROKERS.map((b) => ({
    ...b,
    isActive: true,
    createdAt,
  }));
}

export function getKnownServers(): BrokerServerRecord[] {
  const seenNames = new Set<string>();
  const servers: BrokerServerRecord[] = [];
  let seq = 1001;

  for (const spec of [...LEGACY_SERVERS, ...EXPANDED_SERVERS_RAW]) {
    if (seenNames.has(spec.serverName)) continue;
    const broker = BROKER_BY_CODE.get(spec.brokerCode);
    if (!broker) continue;
    seenNames.add(spec.serverName);

    const id = spec.id ?? `30000000-0000-0000-0000-${String(seq++).padStart(12, '0')}`;
    servers.push({
      id,
      brokerId: broker.id,
      serverName: spec.serverName,
      displayName: spec.displayName ?? spec.serverName,
      classification: spec.classification,
      platform: spec.platform,
      region: spec.region,
      latencyMs: spec.latencyMs,
      isActive: true,
    });
  }

  return servers;
}

export function getExpandedMigrationEntries(): {
  brokers: SeedBrokerDef[];
  servers: Array<BrokerServerRecord & { brokerCode: string }>;
} {
  const brokers = KNOWN_BROKERS.filter(
    (b) => parseInt(b.id.slice(-3), 10) >= 100
  );
  const servers = getKnownServers()
    .filter((s) => !LEGACY_SERVERS.some((l) => l.serverName === s.serverName))
    .map((s) => {
      const broker = KNOWN_BROKERS.find((b) => b.id === s.brokerId)!;
      return { ...s, brokerCode: broker.code };
    });
  return { brokers, servers };
}
