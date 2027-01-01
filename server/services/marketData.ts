import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { runtimeMetrics } from './metrics.ts';

export interface SymbolSpec {
  symbol: string;
  description: string;
  category: 'Forex' | 'Metals' | 'Crypto' | 'Indices' | 'Stocks';
  digits: number;
  contractSize: number;
  pipSize: number;
  spreadPoints: number;
  tickSize: number;
  marginRate: number;
  swapLong: number;
  swapShort: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
  baseCurrency: string;
  quoteCurrency: string;
  derivSymbol?: string;
}

export interface LiveQuote {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  high: number;
  low: number;
  open: number;
  changePct: number;
  timestamp: string;
  direction: 'up' | 'down' | 'flat';
  feedSource: string;
  isLive?: boolean;
  marketClosed?: boolean;
}

export interface CandleBar {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const SYMBOL_SPECS: Record<string, SymbolSpec> = {
  'Step Index': {
    symbol: 'Step Index',
    description: 'Step Index',
    category: 'Indices',
    digits: 1,
    contractSize: 10,
    pipSize: 0.1,
    spreadPoints: 20,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.1,
    maxVolume: 50,
    volumeStep: 0.1,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'stpRNG',
  },
  'Boom 1000 Index': {
    symbol: 'Boom 1000 Index',
    description: 'Boom 1000 Index',
    category: 'Indices',
    digits: 4,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 865,
    tickSize: 0.0001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'BOOM1000',
  },
  'Crash 1000 Index': {
    symbol: 'Crash 1000 Index',
    description: 'Crash 1000 Index',
    category: 'Indices',
    digits: 4,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 295,
    tickSize: 0.0001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'CRASH1000',
  },
  'Boom 500 Index': {
    symbol: 'Boom 500 Index',
    description: 'Boom 500 Index',
    category: 'Indices',
    digits: 4,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 185,
    tickSize: 0.0001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'BOOM500',
  },
  'Crash 500 Index': {
    symbol: 'Crash 500 Index',
    description: 'Crash 500 Index',
    category: 'Indices',
    digits: 4,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 237,
    tickSize: 0.0001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'CRASH500',
  },
  'Volatility 10 Index': {
    symbol: 'Volatility 10 Index',
    description: 'Volatility 10 Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 263,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.5,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'R_10',
  },
  'Volatility 25 Index': {
    symbol: 'Volatility 25 Index',
    description: 'Volatility 25 Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 499,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.5,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'R_25',
  },
  'Volatility 50 Index': {
    symbol: 'Volatility 50 Index',
    description: 'Volatility 50 Index',
    category: 'Indices',
    digits: 4,
    contractSize: 1,
    pipSize: 0.001,
    spreadPoints: 162,
    tickSize: 0.0001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 4.0,
    maxVolume: 200,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'R_50',
  },
  'Volatility 75 Index': {
    symbol: 'Volatility 75 Index',
    description: 'Volatility 75 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.1,
    spreadPoints: 1473,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.001,
    maxVolume: 50,
    volumeStep: 0.001,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'R_75',
  },
  'Volatility 100 Index': {
    symbol: 'Volatility 100 Index',
    description: 'Volatility 100 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.1,
    spreadPoints: 193,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.5,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'R_100',
  },
  'Volatility 10 (1s) Index': {
    symbol: 'Volatility 10 (1s) Index',
    description: 'Volatility 10 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 25,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.5,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ10V',
  },
  'Volatility 15 (1s) Index': {
    symbol: 'Volatility 15 (1s) Index',
    description: 'Volatility 15 (1s) Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 30,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ15V',
  },
  'Volatility 25 (1s) Index': {
    symbol: 'Volatility 25 (1s) Index',
    description: 'Volatility 25 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 50,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.005,
    maxVolume: 100,
    volumeStep: 0.005,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ25V',
  },
  'Volatility 30 (1s) Index': {
    symbol: 'Volatility 30 (1s) Index',
    description: 'Volatility 30 (1s) Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 60,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ30V',
  },
  'Volatility 50 (1s) Index': {
    symbol: 'Volatility 50 (1s) Index',
    description: 'Volatility 50 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 80,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.005,
    maxVolume: 100,
    volumeStep: 0.005,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ50V',
  },
  'Volatility 75 (1s) Index': {
    symbol: 'Volatility 75 (1s) Index',
    description: 'Volatility 75 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 120,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.05,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ75V',
  },
  'Volatility 90 (1s) Index': {
    symbol: 'Volatility 90 (1s) Index',
    description: 'Volatility 90 (1s) Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 140,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.2,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ90V',
  },
  'Volatility 100 (1s) Index': {
    symbol: 'Volatility 100 (1s) Index',
    description: 'Volatility 100 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 150,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.5,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ100V',
  },
  'Volatility 150 (1s) Index': {
    symbol: 'Volatility 150 (1s) Index',
    description: 'Volatility 150 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 180,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.05,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ150V',
  },
  'Volatility 200 (1s) Index': {
    symbol: 'Volatility 200 (1s) Index',
    description: 'Volatility 200 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 220,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.05,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ200V',
  },
  'Volatility 250 (1s) Index': {
    symbol: 'Volatility 250 (1s) Index',
    description: 'Volatility 250 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 260,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.05,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ250V',
  },
  'Volatility 300 (1s) Index': {
    symbol: 'Volatility 300 (1s) Index',
    description: 'Volatility 300 (1s) Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 300,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.05,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: '1HZ300V',
  },
  'Boom 300 Index': {
    symbol: 'Boom 300 Index',
    description: 'Boom 300 Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 220,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.1,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'BOOM300N',
  },
  'Crash 300 Index': {
    symbol: 'Crash 300 Index',
    description: 'Crash 300 Index',
    category: 'Indices',
    digits: 3,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 220,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.1,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'CRASH300N',
  },
  'Jump 10 Index': {
    symbol: 'Jump 10 Index',
    description: 'Jump 10 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 90,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'JD10',
  },
  'Jump 25 Index': {
    symbol: 'Jump 25 Index',
    description: 'Jump 25 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 110,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'JD25',
  },
  'Jump 50 Index': {
    symbol: 'Jump 50 Index',
    description: 'Jump 50 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 140,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'JD50',
  },
  'Jump 75 Index': {
    symbol: 'Jump 75 Index',
    description: 'Jump 75 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 180,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'JD75',
  },
  'Jump 100 Index': {
    symbol: 'Jump 100 Index',
    description: 'Jump 100 Index',
    category: 'Indices',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 200,
    tickSize: 0.01,
    marginRate: 0.01,
    swapLong: 0,
    swapShort: 0,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'JD100',
  },
  EURUSD: {
    symbol: 'EURUSD',
    description: 'Euro vs US Dollar',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 12,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: -3.45,
    swapShort: 0.85,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'EUR',
    quoteCurrency: 'USD',
    derivSymbol: 'frxEURUSD',
  },
  GBPUSD: {
    symbol: 'GBPUSD',
    description: 'Great Britain Pound vs US Dollar',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 15,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: -2.1,
    swapShort: 0.4,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'GBP',
    quoteCurrency: 'USD',
    derivSymbol: 'frxGBPUSD',
  },
  USDJPY: {
    symbol: 'USDJPY',
    description: 'US Dollar vs Japanese Yen',
    category: 'Forex',
    digits: 3,
    contractSize: 100000,
    pipSize: 0.01,
    spreadPoints: 14,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 4.15,
    swapShort: -7.8,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'JPY',
    derivSymbol: 'frxUSDJPY',
  },
  AUDUSD: {
    symbol: 'AUDUSD',
    description: 'Australian Dollar vs US Dollar',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 14,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: -1.9,
    swapShort: 0.25,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'AUD',
    quoteCurrency: 'USD',
    derivSymbol: 'frxAUDUSD',
  },
  USDCAD: {
    symbol: 'USDCAD',
    description: 'US Dollar vs Canadian Dollar',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 16,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: 1.2,
    swapShort: -3.1,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'CAD',
    derivSymbol: 'frxUSDCAD',
  },
  USDCHF: {
    symbol: 'USDCHF',
    description: 'US Dollar vs Swiss Franc',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 16,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: 2.35,
    swapShort: -4.9,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'USD',
    quoteCurrency: 'CHF',
    derivSymbol: 'frxUSDCHF',
  },
  EURGBP: {
    symbol: 'EURGBP',
    description: 'Euro vs Great Britain Pound',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 18,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: -2.4,
    swapShort: 0.5,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'EUR',
    quoteCurrency: 'GBP',
    derivSymbol: 'frxEURGBP',
  },
  EURJPY: {
    symbol: 'EURJPY',
    description: 'Euro vs Japanese Yen',
    category: 'Forex',
    digits: 3,
    contractSize: 100000,
    pipSize: 0.01,
    spreadPoints: 20,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 2.8,
    swapShort: -5.4,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'EUR',
    quoteCurrency: 'JPY',
    derivSymbol: 'frxEURJPY',
  },
  XAUUSD: {
    symbol: 'XAUUSD',
    description: 'Gold vs US Dollar',
    category: 'Metals',
    digits: 2,
    contractSize: 100,
    pipSize: 0.01,
    spreadPoints: 28,
    tickSize: 0.01,
    marginRate: 0.02,
    swapLong: -8.5,
    swapShort: 2.1,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'XAU',
    quoteCurrency: 'USD',
    derivSymbol: 'frxXAUUSD',
  },
  BTCUSD: {
    symbol: 'BTCUSD',
    description: 'Bitcoin vs US Dollar',
    category: 'Crypto',
    digits: 2,
    contractSize: 1,
    pipSize: 1,
    spreadPoints: 1800,
    tickSize: 0.01,
    marginRate: 0.1,
    swapLong: -12.0,
    swapShort: -12.0,
    minVolume: 0.01,
    maxVolume: 20,
    volumeStep: 0.01,
    baseCurrency: 'BTC',
    quoteCurrency: 'USD',
    derivSymbol: 'cryBTCUSD',
  },
  ETHUSD: {
    symbol: 'ETHUSD',
    description: 'Ethereum vs US Dollar',
    category: 'Crypto',
    digits: 2,
    contractSize: 1,
    pipSize: 0.1,
    spreadPoints: 220,
    tickSize: 0.01,
    marginRate: 0.1,
    swapLong: -8.0,
    swapShort: -8.0,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'ETH',
    quoteCurrency: 'USD',
    derivSymbol: 'cryETHUSD',
  },
  SOLUSD: {
    symbol: 'SOLUSD',
    description: 'Solana vs US Dollar',
    category: 'Crypto',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 25,
    tickSize: 0.01,
    marginRate: 0.1,
    swapLong: -5.0,
    swapShort: -5.0,
    minVolume: 0.1,
    maxVolume: 500,
    volumeStep: 0.1,
    baseCurrency: 'SOL',
    quoteCurrency: 'USD',
  },
  GBPJPY: {
    symbol: 'GBPJPY',
    description: 'Great Britain Pound vs Japanese Yen',
    category: 'Forex',
    digits: 3,
    contractSize: 100000,
    pipSize: 0.01,
    spreadPoints: 22,
    tickSize: 0.001,
    marginRate: 0.01,
    swapLong: 3.1,
    swapShort: -6.2,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'GBP',
    quoteCurrency: 'JPY',
    derivSymbol: 'frxGBPJPY',
  },
  NZDUSD: {
    symbol: 'NZDUSD',
    description: 'New Zealand Dollar vs US Dollar',
    category: 'Forex',
    digits: 5,
    contractSize: 100000,
    pipSize: 0.0001,
    spreadPoints: 16,
    tickSize: 0.00001,
    marginRate: 0.01,
    swapLong: -1.4,
    swapShort: 0.2,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    baseCurrency: 'NZD',
    quoteCurrency: 'USD',
    derivSymbol: 'frxNZDUSD',
  },
  XAGUSD: {
    symbol: 'XAGUSD',
    description: 'Silver vs US Dollar',
    category: 'Metals',
    digits: 3,
    contractSize: 5000,
    pipSize: 0.01,
    spreadPoints: 28,
    tickSize: 0.001,
    marginRate: 0.02,
    swapLong: -3.2,
    swapShort: 0.8,
    minVolume: 0.01,
    maxVolume: 50,
    volumeStep: 0.01,
    baseCurrency: 'XAG',
    quoteCurrency: 'USD',
    derivSymbol: 'frxXAGUSD',
  },
  US30: {
    symbol: 'US30',
    description: 'Dow Jones Industrial Average 30',
    category: 'Indices',
    digits: 1,
    contractSize: 1,
    pipSize: 1,
    spreadPoints: 25,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: -4.5,
    swapShort: 1.2,
    minVolume: 0.1,
    maxVolume: 100,
    volumeStep: 0.1,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'OTC_DJI',
  },
  US100: {
    symbol: 'US100',
    description: 'Nasdaq 100 Index',
    category: 'Indices',
    digits: 1,
    contractSize: 1,
    pipSize: 1,
    spreadPoints: 18,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: -4.1,
    swapShort: 1.1,
    minVolume: 0.1,
    maxVolume: 100,
    volumeStep: 0.1,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'OTC_NDX',
  },
  SPX500: {
    symbol: 'SPX500',
    description: 'S&P 500 Index',
    category: 'Indices',
    digits: 1,
    contractSize: 1,
    pipSize: 0.1,
    spreadPoints: 8,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: -2.8,
    swapShort: 0.7,
    minVolume: 0.1,
    maxVolume: 100,
    volumeStep: 0.1,
    baseCurrency: 'USD',
    quoteCurrency: 'USD',
    derivSymbol: 'OTC_SPC',
  },
  GER40: {
    symbol: 'GER40',
    description: 'DAX 40 Germany Index',
    category: 'Indices',
    digits: 1,
    contractSize: 1,
    pipSize: 1,
    spreadPoints: 16,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: -3.5,
    swapShort: 0.9,
    minVolume: 0.1,
    maxVolume: 100,
    volumeStep: 0.1,
    baseCurrency: 'EUR',
    quoteCurrency: 'EUR',
    derivSymbol: 'OTC_GDAXI',
  },
  UK100: {
    symbol: 'UK100',
    description: 'FTSE 100 UK Index',
    category: 'Indices',
    digits: 1,
    contractSize: 1,
    pipSize: 1,
    spreadPoints: 15,
    tickSize: 0.1,
    marginRate: 0.01,
    swapLong: -2.9,
    swapShort: 0.8,
    minVolume: 0.1,
    maxVolume: 100,
    volumeStep: 0.1,
    baseCurrency: 'GBP',
    quoteCurrency: 'GBP',
    derivSymbol: 'OTC_FTSE',
  },
  XRPUSD: {
    symbol: 'XRPUSD',
    description: 'Ripple vs US Dollar',
    category: 'Crypto',
    digits: 4,
    contractSize: 1,
    pipSize: 0.001,
    spreadPoints: 25,
    tickSize: 0.0001,
    marginRate: 0.1,
    swapLong: -3.0,
    swapShort: -3.0,
    minVolume: 1,
    maxVolume: 10000,
    volumeStep: 1,
    baseCurrency: 'XRP',
    quoteCurrency: 'USD',
  },
  LTCUSD: {
    symbol: 'LTCUSD',
    description: 'Litecoin vs US Dollar',
    category: 'Crypto',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 35,
    tickSize: 0.01,
    marginRate: 0.1,
    swapLong: -4.0,
    swapShort: -4.0,
    minVolume: 0.1,
    maxVolume: 500,
    volumeStep: 0.1,
    baseCurrency: 'LTC',
    quoteCurrency: 'USD',
  },
  AAPL: {
    symbol: 'AAPL',
    description: 'Apple Inc. (NASDAQ)',
    category: 'Stocks',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 6,
    tickSize: 0.01,
    marginRate: 0.2,
    swapLong: -2.0,
    swapShort: -2.0,
    minVolume: 1,
    maxVolume: 1000,
    volumeStep: 0.1,
    baseCurrency: 'AAPL',
    quoteCurrency: 'USD',
  },
  NVDA: {
    symbol: 'NVDA',
    description: 'NVIDIA Corp. (NASDAQ)',
    category: 'Stocks',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 8,
    tickSize: 0.01,
    marginRate: 0.2,
    swapLong: -2.0,
    swapShort: -2.0,
    minVolume: 1,
    maxVolume: 1000,
    volumeStep: 0.1,
    baseCurrency: 'NVDA',
    quoteCurrency: 'USD',
  },
  TSLA: {
    symbol: 'TSLA',
    description: 'Tesla Inc. (NASDAQ)',
    category: 'Stocks',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 12,
    tickSize: 0.01,
    marginRate: 0.2,
    swapLong: -2.5,
    swapShort: -2.5,
    minVolume: 1,
    maxVolume: 1000,
    volumeStep: 0.1,
    baseCurrency: 'TSLA',
    quoteCurrency: 'USD',
  },
  SPY: {
    symbol: 'SPY',
    description: 'SPDR S&P 500 ETF Trust',
    category: 'Stocks',
    digits: 2,
    contractSize: 1,
    pipSize: 0.01,
    spreadPoints: 5,
    tickSize: 0.01,
    marginRate: 0.2,
    swapLong: -1.5,
    swapShort: -1.5,
    minVolume: 1,
    maxVolume: 1000,
    volumeStep: 0.1,
    baseCurrency: 'SPY',
    quoteCurrency: 'USD',
  },
};

const REFERENCE_BASELINES: Record<string, number> = {
  'Step Index': 8808.9,
  'Boom 1000 Index': 16141.6169,
  'Crash 1000 Index': 4920.9963,
  'Boom 500 Index': 3781.9999,
  'Crash 500 Index': 3732.1645,
  'Volatility 10 Index': 6164.084,
  'Volatility 25 Index': 2246.469,
  'Volatility 50 Index': 171.6305,
  'Volatility 75 Index': 69482.57,
  'Volatility 100 Index': 1235.12,
  'Volatility 15 (1s) Index': 8450.25,
  'Volatility 30 (1s) Index': 6320.5,
  'Volatility 90 (1s) Index': 4180.75,
  'Volatility 150 (1s) Index': 265.4,
  'Volatility 200 (1s) Index': 1980.15,
  'Volatility 250 (1s) Index': 745.8,
  'Volatility 300 (1s) Index': 1420.6,
  EURUSD: 1.0842,
  GBPUSD: 1.2695,
  USDJPY: 151.62,
  AUDUSD: 0.6548,
  USDCAD: 1.3895,
  USDCHF: 0.8812,
  EURGBP: 0.8541,
  EURJPY: 164.38,
  GBPJPY: 192.48,
  NZDUSD: 0.5985,
  XAUUSD: 2684.5,
  XAGUSD: 31.25,
  US30: 43850.0,
  US100: 20920.0,
  SPX500: 5960.0,
  GER40: 19450.0,
  UK100: 8240.0,
  BTCUSD: 94250.0,
  ETHUSD: 3340.0,
  SOLUSD: 198.4,
  XRPUSD: 2.35,
  LTCUSD: 104.5,
  AAPL: 229.5,
  NVDA: 138.2,
  TSLA: 342.8,
  SPY: 595.4,
};

export const TIMEFRAME_SECONDS: Record<string, number> = {
  M1: 60,
  M2: 120,
  M3: 180,
  M4: 240,
  M5: 300,
  M6: 360,
  M10: 600,
  M12: 720,
  M15: 900,
  M20: 1200,
  M30: 1800,
  H1: 3600,
  H2: 7200,
  H3: 10800,
  H4: 14400,
  H6: 21600,
  H8: 28800,
  H12: 43200,
  D1: 86400,
  W1: 604800,
  MN: 2592000,
  MN1: 2592000,
};

export function aggregateCandles(
  bars: CandleBar[],
  targetTimeframeSec: number,
  digits: number
): CandleBar[] {
  if (!bars.length || targetTimeframeSec <= 0) return bars;
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const buckets = new Map<number, CandleBar>();

  for (const bar of sorted) {
    const bucketTime =
      targetTimeframeSec >= 2592000
        ? (() => {
            const d = new Date(bar.time * 1000);
            return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
          })()
        : targetTimeframeSec === 604800
          ? (() => {
              // Align weekly bars to Monday 00:00 UTC
              const dayAligned = bar.time - (bar.time % 86400);
              const dow = (new Date(dayAligned * 1000).getUTCDay() + 6) % 7;
              return dayAligned - dow * 86400;
            })()
          : bar.time - (bar.time % targetTimeframeSec);

    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: Number(bar.open.toFixed(digits)),
        high: Number(bar.high.toFixed(digits)),
        low: Number(bar.low.toFixed(digits)),
        close: Number(bar.close.toFixed(digits)),
        volume: Number(bar.volume) || 1,
      });
    } else {
      existing.high = Number(Math.max(existing.high, bar.high).toFixed(digits));
      existing.low = Number(Math.min(existing.low, bar.low).toFixed(digits));
      existing.close = Number(bar.close.toFixed(digits));
      existing.volume = Math.round((existing.volume + (Number(bar.volume) || 0)) * 100) / 100;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

const YAHOO_SYMBOL_MAP: Record<string, string[]> = {
  EURUSD: ['EURUSD=X'],
  GBPUSD: ['GBPUSD=X'],
  USDJPY: ['USDJPY=X'],
  AUDUSD: ['AUDUSD=X'],
  USDCAD: ['USDCAD=X'],
  USDCHF: ['USDCHF=X'],
  EURGBP: ['EURGBP=X'],
  EURJPY: ['EURJPY=X'],
  GBPJPY: ['GBPJPY=X'],
  NZDUSD: ['NZDUSD=X'],
  XAUUSD: ['GC=F', 'XAUUSD=X'],
  XAGUSD: ['SI=F', 'XAGUSD=X'],
  US30: ['^DJI', 'YM=F'],
  US100: ['^NDX', 'NQ=F'],
  SPX500: ['^GSPC', 'ES=F'],
  GER40: ['^GDAXI'],
  UK100: ['^FTSE'],
  BTCUSD: ['BTC-USD'],
  ETHUSD: ['ETH-USD'],
  SOLUSD: ['SOL-USD'],
  XRPUSD: ['XRP-USD'],
  LTCUSD: ['LTC-USD'],
  AAPL: ['AAPL'],
  NVDA: ['NVDA'],
  TSLA: ['TSLA'],
  SPY: ['SPY'],
};

const LOWERCASE_SYMBOL_MAP = new Map<string, string>(
  Object.keys(SYMBOL_SPECS).map((k) => [k.toLowerCase(), k])
);

const DERIV_TO_CANONICAL = new Map<string, string>(
  Object.values(SYMBOL_SPECS)
    .filter((s) => Boolean(s.derivSymbol))
    .map((s) => [s.derivSymbol!, s.symbol])
);

const LOWERCASE_DERIV_MAP = new Map<string, string>(
  Array.from(DERIV_TO_CANONICAL.entries()).map(([derivCode, canon]) => [
    derivCode.toLowerCase(),
    canon,
  ])
);

export function isSynthetic24x7DerivSymbol(derivSymbol: string): boolean {
  return /^(?:R_\d+|1HZ\d+V|BOOM\d+N?|CRASH\d+N?|JD\d+|stpRNG\d*|RB\d+|WLDAUD|WLDEUR|WLDGBP|WLDUSD|WLDXAU|cry[A-Z]+)$/i.test(
    derivSymbol.trim()
  );
}

const DEFAULT_DERIV_PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const DERIV_SUB_PACE_MS = 65;
const DERIV_PING_INTERVAL_MS = 25_000;
const DERIV_PONG_TIMEOUT_MS = 60_000;
const MAX_CANDLE_CACHE_ENTRIES = 120;
const IDLE_MARKET_GRACE_MS = 30_000;

let loggedLegacyDerivOverride = false;

function getDerivWsEndpoint(): string {
  const base = process.env.DERIV_WS_URL?.trim();
  if (base && /^wss:\/\//i.test(base)) {
    // Deprecated red.derivws.com returns HTTP 530 globally; always enforce the v1 public endpoint.
    if (/red\.derivws\.com/i.test(base)) {
      if (!loggedLegacyDerivOverride) {
        loggedLegacyDerivOverride = true;
        console.warn(
          '[MarketData] DERIV_WS_URL points to deprecated red.derivws.com (HTTP 530). Overriding to wss://api.derivws.com/trading/v1/options/ws/public.'
        );
      }
      return DEFAULT_DERIV_PUBLIC_WS_URL;
    }
    if (/ws\.derivws\.com\/websockets\/v3/i.test(base) && !/[?&]app_id=/i.test(base)) {
      const appId = process.env.DERIV_APP_ID?.trim() || '1089';
      return `${base}${base.includes('?') ? '&' : '?'}app_id=${encodeURIComponent(appId)}`;
    }
    return base;
  }
  return DEFAULT_DERIV_PUBLIC_WS_URL;
}

function isLegacyDerivUrlOverridden(): boolean {
  const base = process.env.DERIV_WS_URL?.trim() || '';
  return /red\.derivws\.com/i.test(base);
}

export interface DerivActiveSymbol {
  symbol: string;
  displayName: string;
  market: string;
  submarket: string;
  exchangeIsOpen: boolean;
  isTradingSuspended: boolean;
  pip: number;
}

class MarketDataService extends EventEmitter {
  private quotes = new Map<string, LiveQuote>();
  private lastDerivTickAt = new Map<string, number>();
  private candleCache = new Map<string, { candles: CandleBar[]; source: string; fetchedAt: number }>();
  private inflightCandles = new Map<string, Promise<{ candles: CandleBar[]; source: string }>>();
  private pollTimer: NodeJS.Timeout | null = null;
  private derivWs: WebSocket | null = null;
  private derivConnected = false;
  private derivReconnectTimer: NodeJS.Timeout | null = null;
  private derivPingTimer: NodeJS.Timeout | null = null;
  private derivQueueTimer: NodeJS.Timeout | null = null;
  private derivSubQueue: string[] = [];
  private derivSubscribed = new Set<string>();
  private derivUnsupportedSymbols = new Set<string>(['cryLTCUSD']);
  private derivMarketClosedSymbols = new Set<string>();
  private derivReqToSymbol = new Map<number, string>();
  private derivRateLimitUntil = 0;
  private derivRateLimitCount = 0;
  private derivRateLimitBackoffStep = 0;
  private derivReconnectAttempt = 0;
  private derivLastMessageAt = 0;
  private derivLastPongAt = 0;
  private derivLastError: string | null = null;
  private derivReqSeq = 1;
  private derivPendingRequests = new Map<
    number,
    { resolve: (msg: any) => void; timer: NodeJS.Timeout }
  >();
  private derivActiveSymbols = new Map<string, DerivActiveSymbol>();
  private yahooBlockedUntil = 0;
  private isFetchingCrypto = false;
  private isFetchingFx = false;
  private isFetchingYahoo = false;
  private lastOnDemandFetchAt = 0;
  private pendingRefreshPromise: Promise<void> | null = null;
  private stopped = false;
  private idleAware = false;
  private idleShutdownTimer: NodeJS.Timeout | null = null;
  private consumers = new Map<string, Set<string>>(); // consumerId -> subscribed canonical symbols (empty = all)

  constructor() {
    super();
    this.initializeQuotes();
  }

  public resolveSymbol(symbol: string): string | undefined {
    const trimmed = symbol.trim();
    if (!trimmed) return undefined;
    if (SYMBOL_SPECS[trimmed]) return trimmed;
    const exactDeriv = DERIV_TO_CANONICAL.get(trimmed);
    if (exactDeriv) return exactDeriv;
    const lower = trimmed.toLowerCase();
    return LOWERCASE_SYMBOL_MAP.get(lower) ?? LOWERCASE_DERIV_MAP.get(lower);
  }

  private initializeQuotes(): void {
    const now = new Date().toISOString();
    for (const [symbol, spec] of Object.entries(SYMBOL_SPECS)) {
      const mid = REFERENCE_BASELINES[symbol] ?? 0;
      const spreadVal = mid > 0 ? spec.spreadPoints * spec.tickSize : 0;
      const bid = mid > 0 ? Number((mid - spreadVal / 2).toFixed(spec.digits)) : 0;
      const ask = mid > 0 ? Number((mid + spreadVal / 2).toFixed(spec.digits)) : 0;
      this.quotes.set(symbol, {
        symbol,
        bid,
        ask,
        spread: spec.spreadPoints,
        high: bid > 0 ? Number(ask.toFixed(spec.digits)) : 0,
        low: bid > 0 ? Number(bid.toFixed(spec.digits)) : 0,
        open: bid,
        changePct: 0,
        timestamp: now,
        direction: 'flat',
        feedSource: 'Initializing Live Feed',
        isLive: false,
      });
    }
  }

  public start(options?: { idleAware?: boolean }): void {
    this.stopped = false;
    this.idleAware = Boolean(options?.idleAware);
    if (this.idleAware && this.consumers.size === 0) {
      // Allow Render Free & Neon Free to remain idle until an active terminal consumer connects.
      return;
    }
    this.ensureActiveStreaming();
  }

  private ensureActiveStreaming(): void {
    if (this.idleShutdownTimer) {
      clearTimeout(this.idleShutdownTimer);
      this.idleShutdownTimer = null;
    }
    if (this.stopped) return;
    if (!this.pollTimer) {
      void this.fetchCryptoQuotes();
      void this.fetchFxQuotes();
      void this.fetchYahooQuotes();

      let tickCount = 0;
      this.pollTimer = setInterval(() => {
        if (this.idleAware && this.consumers.size === 0) return;
        tickCount += 1;
        void this.fetchCryptoQuotes();
        if (tickCount % 3 === 0) {
          void this.fetchYahooQuotes();
        }
        if (tickCount % 5 === 0) {
          void this.fetchFxQuotes();
        }
      }, 4000);
    }

    this.connectDerivWs();
  }

  private pauseForIdle(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.derivReconnectTimer) {
      clearTimeout(this.derivReconnectTimer);
      this.derivReconnectTimer = null;
    }
    if (this.derivPingTimer) {
      clearInterval(this.derivPingTimer);
      this.derivPingTimer = null;
    }
    if (this.derivQueueTimer) {
      clearTimeout(this.derivQueueTimer);
      this.derivQueueTimer = null;
    }
    this.derivSubQueue = [];
    this.derivSubscribed.clear();
    if (this.derivWs) {
      const ws = this.derivWs;
      this.derivWs = null;
      this.derivConnected = false;
      try {
        ws.close(1000, 'idle_pause');
      } catch {
        // ignore
      }
    }
  }

  public registerConsumer(consumerId: string, symbols?: string[]): void {
    const cleanSet = new Set<string>();
    if (Array.isArray(symbols)) {
      for (const s of symbols) {
        const canon = this.resolveSymbol(s);
        if (canon) cleanSet.add(canon);
      }
    }
    this.consumers.set(consumerId, cleanSet);
    if (this.idleShutdownTimer) {
      clearTimeout(this.idleShutdownTimer);
      this.idleShutdownTimer = null;
    }
    if (!this.stopped) {
      this.ensureActiveStreaming();
      if (this.derivConnected && cleanSet.size > 0) {
        this.queueMissingConsumerDerivSymbols(cleanSet);
      }
    }
  }

  public updateConsumerSymbols(consumerId: string, symbols: string[]): void {
    const cleanSet = new Set<string>();
    for (const s of symbols) {
      const canon = this.resolveSymbol(s);
      if (canon) cleanSet.add(canon);
    }
    this.consumers.set(consumerId, cleanSet);
    if (this.derivConnected && cleanSet.size > 0) {
      this.queueMissingConsumerDerivSymbols(cleanSet);
    }
  }

  public unregisterConsumer(consumerId: string): void {
    this.consumers.delete(consumerId);
    if (this.idleAware && this.consumers.size === 0 && !this.idleShutdownTimer) {
      this.idleShutdownTimer = setTimeout(() => {
        this.idleShutdownTimer = null;
        if (this.consumers.size === 0) {
          this.pauseForIdle();
        }
      }, IDLE_MARKET_GRACE_MS);
    }
  }

  public getActiveConsumerCount(): number {
    return this.consumers.size;
  }

  public getActiveSubscribedSymbols(): string[] {
    if (this.consumers.size === 0) return [];
    let hasWildcard = false;
    const union = new Set<string>();
    for (const symSet of this.consumers.values()) {
      if (symSet.size === 0) {
        hasWildcard = true;
        break;
      }
      for (const s of symSet) union.add(s);
    }
    if (hasWildcard) return Array.from(this.derivSubscribed.values());
    return Array.from(union.values());
  }

  private queueMissingConsumerDerivSymbols(canonSymbols: Set<string>): void {
    for (const canon of canonSymbols) {
      const derivSym = SYMBOL_SPECS[canon]?.derivSymbol;
      if (!derivSym) continue;
      if (
        !this.derivUnsupportedSymbols.has(derivSym) &&
        !this.derivSubscribed.has(derivSym) &&
        !this.derivSubQueue.includes(derivSym)
      ) {
        this.derivSubQueue.push(derivSym);
      }
    }
    if (this.derivSubQueue.length > 0) {
      this.scheduleDerivQueuePump(25);
    }
  }

  public async ensureFreshQuotes(maxAgeMs = 3500): Promise<void> {
    if (this.pollTimer) return;
    if (Date.now() - this.lastOnDemandFetchAt < maxAgeMs) return;
    if (this.pendingRefreshPromise) {
      await this.pendingRefreshPromise;
      return;
    }

    this.lastOnDemandFetchAt = Date.now();
    this.pendingRefreshPromise = Promise.race([
      Promise.allSettled([
        this.fetchCryptoQuotes(),
        this.fetchFxQuotes(),
        this.fetchYahooQuotes(),
      ]).then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 3200)),
    ]).finally(() => {
      this.pendingRefreshPromise = null;
    });

    await this.pendingRefreshPromise;
  }

  public stop(): void {
    this.stopped = true;
    this.derivConnected = false;
    if (this.idleShutdownTimer) {
      clearTimeout(this.idleShutdownTimer);
      this.idleShutdownTimer = null;
    }
    this.consumers.clear();
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.derivReconnectTimer) {
      clearTimeout(this.derivReconnectTimer);
      this.derivReconnectTimer = null;
    }
    if (this.derivPingTimer) {
      clearInterval(this.derivPingTimer);
      this.derivPingTimer = null;
    }
    if (this.derivQueueTimer) {
      clearTimeout(this.derivQueueTimer);
      this.derivQueueTimer = null;
    }
    this.derivSubQueue = [];
    this.derivSubscribed.clear();
    this.derivReqToSymbol.clear();
    for (const [reqId, pending] of this.derivPendingRequests.entries()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
      this.derivPendingRequests.delete(reqId);
    }
    if (this.derivWs) {
      this.derivWs.close();
      this.derivWs = null;
    }
  }

  public getDerivStatus() {
    const endpointUrl = getDerivWsEndpoint();
    let endpointHost = 'api.derivws.com';
    try {
      endpointHost = new URL(endpointUrl).host;
    } catch {
      // ignore
    }
    return {
      connected: this.derivConnected,
      appId: null,
      requiresAppId: false,
      endpointVersion: 'v1_public',
      endpointHost,
      endpointUrl,
      legacyOverrideApplied: isLegacyDerivUrlOverridden(),
      idleAware: this.idleAware,
      activeConsumers: this.consumers.size,
      streamingActive: Boolean(this.pollTimer || this.derivConnected),
      mappedSymbolsCount: DERIV_TO_CANONICAL.size,
      activeSymbolsCount: this.derivActiveSymbols.size,
      subscribedSymbolsCount: this.derivSubscribed.size,
      pendingQueueSize: this.derivSubQueue.length,
      unsupportedSymbolsCount: this.derivUnsupportedSymbols.size,
      candleCacheEntries: this.candleCache.size,
      liveDerivQuotesCount: this.lastDerivTickAt.size,
      rateLimitEvents: this.derivRateLimitCount,
      rateLimitedUntil:
        this.derivRateLimitUntil > Date.now() ? new Date(this.derivRateLimitUntil).toISOString() : null,
      reconnectAttempts: this.derivReconnectAttempt,
      lastMessageAt: this.derivLastMessageAt > 0 ? new Date(this.derivLastMessageAt).toISOString() : null,
      lastPongAt: this.derivLastPongAt > 0 ? new Date(this.derivLastPongAt).toISOString() : null,
      lastError: this.derivLastError,
    };
  }

  public getDerivActiveSymbols(): DerivActiveSymbol[] {
    return Array.from(this.derivActiveSymbols.values());
  }

  public isDerivSymbolUnsupported(derivSymbol: string): boolean {
    return this.derivUnsupportedSymbols.has(derivSymbol);
  }

  public markDerivSymbolUnsupported(derivSymbol: string): void {
    this.derivUnsupportedSymbols.add(derivSymbol);
    this.derivSubscribed.delete(derivSymbol);
  }

  private scheduleDerivQueuePump(delayMs = DERIV_SUB_PACE_MS): void {
    if (this.stopped || this.derivQueueTimer) return;
    this.derivQueueTimer = setTimeout(() => {
      this.derivQueueTimer = null;
      this.pumpDerivSubscriptionQueue();
    }, delayMs);
  }

  private pumpDerivSubscriptionQueue(): void {
    const ws = this.derivWs;
    if (this.stopped || !ws || ws.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    if (now < this.derivRateLimitUntil) {
      this.scheduleDerivQueuePump(Math.max(250, this.derivRateLimitUntil - now));
      return;
    }

    while (this.derivSubQueue.length > 0) {
      const nextSym = this.derivSubQueue.shift()!;
      if (this.derivUnsupportedSymbols.has(nextSym) || this.derivSubscribed.has(nextSym)) {
        continue;
      }
      const reqId = this.derivReqSeq++;
      this.derivReqToSymbol.set(reqId, nextSym);
      if (this.derivReqToSymbol.size > 200) {
        const oldestKey = this.derivReqToSymbol.keys().next().value;
        if (oldestKey !== undefined) this.derivReqToSymbol.delete(oldestKey);
      }
      try {
        ws.send(JSON.stringify({ ticks: nextSym, subscribe: 1, req_id: reqId }));
        this.derivSubscribed.add(nextSym);
      } catch {
        this.derivSubQueue.unshift(nextSym);
        this.scheduleDerivQueuePump(500);
        return;
      }
      if (this.derivSubQueue.length > 0) {
        this.scheduleDerivQueuePump(DERIV_SUB_PACE_MS);
      }
      return;
    }
  }

  private sendDerivRequest(payload: Record<string, unknown>, timeoutMs = 4500): Promise<any | null> {
    const ws = this.derivWs;
    if (!ws || ws.readyState !== WebSocket.OPEN || Date.now() < this.derivRateLimitUntil) {
      return Promise.resolve(null);
    }
    const reqId = this.derivReqSeq++;
    return new Promise<any | null>((resolve) => {
      const timer = setTimeout(() => {
        this.derivPendingRequests.delete(reqId);
        resolve(null);
      }, timeoutMs);
      this.derivPendingRequests.set(reqId, { resolve, timer });
      try {
        ws.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch {
        clearTimeout(timer);
        this.derivPendingRequests.delete(reqId);
        resolve(null);
      }
    });
  }

  public handleDerivMessage(rawStr: string): void {
    try {
      this.derivLastMessageAt = Date.now();
      const msg = JSON.parse(rawStr) as {
        req_id?: number;
        msg_type?: string;
        ping?: string;
        error?: { code?: string; message?: string };
        echo_req?: { ticks?: string };
        active_symbols?: Array<{
          symbol?: string;
          underlying_symbol?: string;
          display_name?: string;
          underlying_symbol_name?: string;
          market?: string;
          submarket?: string;
          exchange_is_open?: number | boolean;
          is_trading_suspended?: number | boolean;
          pip?: number;
          pip_size?: number;
        }>;
        tick?: { symbol?: string; quote?: number; bid?: number; ask?: number };
      };

      if (msg.msg_type === 'ping' || msg.ping === 'pong') {
        this.derivLastPongAt = Date.now();
        this.derivRateLimitBackoffStep = 0;
        return;
      }

      if (msg.error) {
        const code = msg.error.code || 'UnknownDerivError';
        const message = msg.error.message || 'Deriv WS error';
        this.derivLastError = `${code}: ${message}`.slice(0, 160);

        if (code === 'RateLimit' || code === 'TooManyRequests') {
          this.derivRateLimitCount += 1;
          const backoffMs = Math.min(60_000, 5_000 * 2 ** Math.min(4, this.derivRateLimitBackoffStep));
          this.derivRateLimitBackoffStep += 1;
          this.derivRateLimitUntil = Date.now() + backoffMs;
          const failedSym =
            (typeof msg.req_id === 'number' ? this.derivReqToSymbol.get(msg.req_id) : undefined) ??
            msg.echo_req?.ticks;
          if (failedSym) {
            this.derivSubscribed.delete(failedSym);
            if (!this.derivSubQueue.includes(failedSym)) {
              this.derivSubQueue.unshift(failedSym);
            }
          }
          this.scheduleDerivQueuePump(backoffMs);
        } else if (code === 'InvalidSymbol' || code === 'MarketIsClosed') {
          const failedSym =
            (typeof msg.req_id === 'number' ? this.derivReqToSymbol.get(msg.req_id) : undefined) ??
            msg.echo_req?.ticks;
          if (failedSym) {
            this.derivSubscribed.delete(failedSym);
            if (code === 'InvalidSymbol') {
              this.derivUnsupportedSymbols.add(failedSym);
            } else if (code === 'MarketIsClosed') {
              if (!isSynthetic24x7DerivSymbol(failedSym)) {
                this.derivMarketClosedSymbols.add(failedSym);
                const canonical = DERIV_TO_CANONICAL.get(failedSym);
                if (canonical) {
                  const existing = this.quotes.get(canonical);
                  if (existing && !existing.marketClosed) {
                    const closedQuote: LiveQuote = { ...existing, marketClosed: true };
                    this.quotes.set(canonical, closedQuote);
                    this.emit('tick', closedQuote);
                  }
                }
              }
            }
          }
        }

        if (typeof msg.req_id === 'number') {
          const pending = this.derivPendingRequests.get(msg.req_id);
          if (pending) {
            clearTimeout(pending.timer);
            this.derivPendingRequests.delete(msg.req_id);
            pending.resolve(msg);
          }
        }
        return;
      }

      if (typeof msg.req_id === 'number') {
        const pending = this.derivPendingRequests.get(msg.req_id);
        if (pending) {
          clearTimeout(pending.timer);
          this.derivPendingRequests.delete(msg.req_id);
          pending.resolve(msg);
          if (msg.msg_type !== 'tick' && msg.msg_type !== 'active_symbols') {
            return;
          }
        }
      }

      if (msg.msg_type === 'active_symbols' && Array.isArray(msg.active_symbols)) {
        this.derivActiveSymbols.clear();
        for (const item of msg.active_symbols) {
          // Support both Deriv v1 (underlying_symbol/underlying_symbol_name/pip_size) and legacy v3 field names
          const symbolCode = (item?.underlying_symbol || item?.symbol || '').trim();
          if (!symbolCode) continue;
          const displayName = (item.underlying_symbol_name || item.display_name || symbolCode).trim();
          const pipVal = Number(item.pip_size ?? item.pip);
          const exchangeIsOpen = Boolean(item.exchange_is_open);
          const isTradingSuspended = Boolean(item.is_trading_suspended);
          this.derivActiveSymbols.set(symbolCode, {
            symbol: symbolCode,
            displayName,
            market: item.market || 'unknown',
            submarket: item.submarket || 'unknown',
            exchangeIsOpen,
            isTradingSuspended,
            pip: Number.isFinite(pipVal) && pipVal > 0 ? pipVal : 0.0001,
          });
          if (!isSynthetic24x7DerivSymbol(symbolCode)) {
            const canonical = DERIV_TO_CANONICAL.get(symbolCode);
            const closed = !exchangeIsOpen || isTradingSuspended;
            if (closed) {
              this.derivMarketClosedSymbols.add(symbolCode);
            } else {
              this.derivMarketClosedSymbols.delete(symbolCode);
            }
            if (canonical) {
              const existing = this.quotes.get(canonical);
              if (existing && Boolean(existing.marketClosed) !== closed) {
                const updatedQuote: LiveQuote = { ...existing, marketClosed: closed };
                this.quotes.set(canonical, updatedQuote);
                this.emit('tick', updatedQuote);
              }
            }
          }
        }
        return;
      }

      if (msg.msg_type === 'tick' && msg.tick?.symbol) {
        this.derivRateLimitBackoffStep = 0;
        const canonical = DERIV_TO_CANONICAL.get(msg.tick.symbol);
        if (!canonical) return;
        const quotePrice = Number(msg.tick.quote ?? msg.tick.bid);
        const askPrice = msg.tick.ask ? Number(msg.tick.ask) : null;
        if (Number.isFinite(quotePrice) && quotePrice > 0) {
          this.derivMarketClosedSymbols.delete(msg.tick.symbol);
          this.lastDerivTickAt.set(canonical, Date.now());
          this.updateQuotePrice(canonical, quotePrice, askPrice, 'Deriv WS Live');
        }
      }
    } catch {
      // ignore malformed tick frames
    }
  }

  private queueAllMappedDerivSymbols(): void {
    this.derivSubQueue = [];
    // When idleAware with consumers specifying explicit symbol subsets, only subscribe to requested symbols.
    let targetDerivSymbols: Iterable<string> = DERIV_TO_CANONICAL.keys();
    if (this.idleAware && this.consumers.size > 0) {
      let hasWildcard = false;
      const requestedDeriv = new Set<string>();
      for (const symSet of this.consumers.values()) {
        if (symSet.size === 0) {
          hasWildcard = true;
          break;
        }
        for (const canon of symSet) {
          const d = SYMBOL_SPECS[canon]?.derivSymbol;
          if (d) requestedDeriv.add(d);
        }
      }
      if (!hasWildcard && requestedDeriv.size > 0) {
        targetDerivSymbols = requestedDeriv;
      }
    }
    for (const derivSym of targetDerivSymbols) {
      if (!this.derivUnsupportedSymbols.has(derivSym) && !this.derivSubscribed.has(derivSym)) {
        this.derivSubQueue.push(derivSym);
      }
    }
    this.scheduleDerivQueuePump(20);
  }

  private setCandleCache(cacheKey: string, value: { candles: CandleBar[]; source: string; fetchedAt: number }): void {
    if (this.candleCache.has(cacheKey)) {
      this.candleCache.delete(cacheKey);
    } else if (this.candleCache.size >= MAX_CANDLE_CACHE_ENTRIES) {
      const oldestKey = this.candleCache.keys().next().value;
      if (oldestKey !== undefined) this.candleCache.delete(oldestKey);
    }
    this.candleCache.set(cacheKey, value);
  }

  private connectDerivWs(): void {
    if (this.stopped || this.derivWs) return;
    try {
      const ws = new WebSocket(getDerivWsEndpoint());
      this.derivWs = ws;

      ws.on('open', () => {
        this.derivConnected = true;
        this.derivReconnectAttempt = 0;
        this.derivLastError = null;
        this.derivLastMessageAt = Date.now();
        this.derivLastPongAt = Date.now();
        this.derivSubscribed.clear();
        this.derivReqToSymbol.clear();

        // Deriv v1 public options WS does NOT accept product_type: 'basic'
        try {
          ws.send(JSON.stringify({ active_symbols: 'brief', req_id: this.derivReqSeq++ }));
        } catch {
          // ignore
        }

        // Queue subscriptions with pacing to respect Deriv public rate limits
        this.queueAllMappedDerivSymbols();

        if (this.derivPingTimer) clearInterval(this.derivPingTimer);
        this.derivPingTimer = setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (Date.now() - this.derivLastPongAt > DERIV_PONG_TIMEOUT_MS) {
            this.derivLastError = 'Ping/pong liveness timeout; reconnecting.';
            try {
              ws.terminate();
            } catch {
              ws.close();
            }
            return;
          }
          try {
            ws.send(JSON.stringify({ ping: 1 }));
          } catch {
            // ignore
          }
        }, DERIV_PING_INTERVAL_MS);
      });

      ws.on('message', (raw) => {
        this.handleDerivMessage(raw.toString());
      });

      ws.on('close', (code) => {
        this.derivConnected = false;
        this.derivWs = null;
        this.derivSubscribed.clear();
        if (this.derivQueueTimer) {
          clearTimeout(this.derivQueueTimer);
          this.derivQueueTimer = null;
        }
        if (this.derivPingTimer) {
          clearInterval(this.derivPingTimer);
          this.derivPingTimer = null;
        }
        for (const [reqId, pending] of this.derivPendingRequests.entries()) {
          clearTimeout(pending.timer);
          pending.resolve(null);
          this.derivPendingRequests.delete(reqId);
        }
        if (code && code !== 1000 && !this.derivLastError) {
          this.derivLastError = `WS closed with code ${code}`;
        }
        if (!this.stopped && !(this.idleAware && this.consumers.size === 0) && !this.derivReconnectTimer) {
          const baseDelay = Math.min(30_000, 3000 * 2 ** Math.min(4, this.derivReconnectAttempt));
          const jitter = Math.floor(Math.random() * Math.max(200, Math.round(baseDelay * 0.25)));
          const delay = Math.min(35_000, baseDelay + jitter);
          this.derivReconnectAttempt += 1;
          runtimeMetrics.recordDerivWsReconnect();
          this.derivReconnectTimer = setTimeout(() => {
            this.derivReconnectTimer = null;
            this.connectDerivWs();
          }, delay);
        }
      });

      ws.on('error', (err) => {
        this.derivLastError = err?.message ? String(err.message).slice(0, 160) : 'Deriv WS error';
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
    } catch (err: any) {
      this.derivConnected = false;
      this.derivWs = null;
      this.derivLastError = err?.message ? String(err.message).slice(0, 160) : 'Deriv WS init error';
    }
  }

  public getAllSpecs(): SymbolSpec[] {
    return Object.values(SYMBOL_SPECS);
  }

  public getSpec(symbol: string): SymbolSpec | undefined {
    const canonical = this.resolveSymbol(symbol);
    return canonical ? SYMBOL_SPECS[canonical] : undefined;
  }

  public getQuote(symbol: string): LiveQuote | undefined {
    const canonical = this.resolveSymbol(symbol);
    return canonical ? this.quotes.get(canonical) : undefined;
  }

  public isDerivMarketClosed(symbol: string): boolean {
    const canonical = this.resolveSymbol(symbol);
    const derivSym = canonical ? SYMBOL_SPECS[canonical]?.derivSymbol : undefined;
    if (!derivSym || isSynthetic24x7DerivSymbol(derivSym)) return false;
    return this.derivMarketClosedSymbols.has(derivSym);
  }

  public getQuotes(symbols?: string[]): LiveQuote[] {
    if (!symbols || symbols.length === 0) {
      return Array.from(this.quotes.values());
    }
    return symbols
      .map((s) => this.getQuote(s))
      .filter((q): q is LiveQuote => Boolean(q));
  }

  public updateExternalQuote(
    symbol: string,
    rawBid: number,
    rawAsk: number | null,
    source: string,
    stats?: { open?: number; high?: number; low?: number; prevClose?: number }
  ): void {
    const canonical = this.resolveSymbol(symbol);
    if (!canonical) return;
    this.updateQuotePrice(canonical, rawBid, rawAsk, source, stats);
  }

  private updateQuotePrice(
    symbol: string,
    rawBid: number,
    rawAsk: number | null,
    source: string,
    stats?: { open?: number; high?: number; low?: number; prevClose?: number }
  ): void {
    const spec = SYMBOL_SPECS[symbol];
    const prev = this.quotes.get(symbol);
    if (!spec || !prev || !Number.isFinite(rawBid) || rawBid <= 0) return;

    // Keep live Deriv WS quotes authoritative; don't overwrite fresh Deriv ticks with slower HTTP polling
    if (source !== 'Deriv WS Live' && source !== 'UnitTest Broker Feed') {
      const lastDeriv = this.lastDerivTickAt.get(symbol) ?? 0;
      if (lastDeriv > 0 && Date.now() - lastDeriv < 10_000) {
        return;
      }
    }

    const spreadVal =
      rawAsk && rawAsk > rawBid ? rawAsk - rawBid : spec.spreadPoints * spec.tickSize;
    const bid = Number(rawBid.toFixed(spec.digits));
    const ask = Number((rawAsk && rawAsk > rawBid ? rawAsk : bid + spreadVal).toFixed(spec.digits));
    const spreadPoints = Math.max(1, Math.round((ask - bid) / spec.tickSize));
    const wasUninitialized = !prev.isLive || prev.feedSource === 'Initializing Live Feed';
    const direction: 'up' | 'down' | 'flat' =
      wasUninitialized ? 'flat' : bid > prev.bid ? 'up' : bid < prev.bid ? 'down' : 'flat';

    const open =
      stats?.prevClose && stats.prevClose > 0
        ? stats.prevClose
        : stats?.open && stats.open > 0
          ? stats.open
          : wasUninitialized
            ? bid
            : prev.open;
    const high =
      stats?.high && stats.high > 0
        ? Math.max(stats.high, ask)
        : wasUninitialized
          ? ask
          : Math.max(prev.high, ask);
    const low =
      stats?.low && stats.low > 0
        ? Math.min(stats.low, bid)
        : wasUninitialized
          ? bid
          : Math.min(prev.low, bid);
    const changePct = open > 0 ? Number((((bid - open) / open) * 100).toFixed(2)) : 0;

    const changed =
      wasUninitialized ||
      bid !== prev.bid ||
      ask !== prev.ask ||
      source !== prev.feedSource ||
      Number(high.toFixed(spec.digits)) !== prev.high ||
      Number(low.toFixed(spec.digits)) !== prev.low;

    const updated: LiveQuote = {
      symbol,
      bid,
      ask,
      spread: spreadPoints,
      high: Number(high.toFixed(spec.digits)),
      low: Number(low.toFixed(spec.digits)),
      open: Number(open.toFixed(spec.digits)),
      changePct,
      timestamp: changed ? new Date().toISOString() : prev.timestamp,
      direction: changed ? direction : prev.direction,
      feedSource: source,
      isLive: true,
      marketClosed: false,
    };

    this.quotes.set(symbol, updated);
    if (changed) {
      this.emit('tick', updated);
    }
  }

  private async fetchCryptoQuotes(): Promise<void> {
    if (this.isFetchingCrypto) return;
    this.isFetchingCrypto = true;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        'https://api.kraken.com/0/public/Ticker?pair=XXBTZUSD,XETHZUSD,SOLUSD,XXRPZUSD,XLTCZUSD,PAXGUSD,EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD,USDCHF,EURGBP,EURJPY',
        { signal: controller.signal }
      );
      clearTimeout(timeout);
      if (res.ok) {
        const json = (await res.json()) as { result?: Record<string, any> };
        const result = json.result;
        if (result) {
          const map: Record<string, string> = {
            XXBTZUSD: 'BTCUSD',
            XETHZUSD: 'ETHUSD',
            SOLUSD: 'SOLUSD',
            XXRPZUSD: 'XRPUSD',
            XLTCZUSD: 'LTCUSD',
            PAXGUSD: 'XAUUSD',
            EURUSD: 'EURUSD',
            ZEURZUSD: 'EURUSD',
            GBPUSD: 'GBPUSD',
            ZGBPZUSD: 'GBPUSD',
            USDJPY: 'USDJPY',
            ZUSDZJPY: 'USDJPY',
            AUDUSD: 'AUDUSD',
            USDCAD: 'USDCAD',
            USDCHF: 'USDCHF',
            EURGBP: 'EURGBP',
            EURJPY: 'EURJPY',
          };
          let gbpBid: number | null = null;
          let gbpAsk: number | null = null;
          let jpyBid: number | null = null;
          let jpyAsk: number | null = null;

          for (const [kPair, ticker] of Object.entries(result)) {
            const sym = map[kPair];
            if (!sym || !ticker?.b || !ticker?.a) continue;
            const bid = parseFloat(ticker.b[0]);
            const ask = parseFloat(ticker.a[0]);
            if (!Number.isFinite(bid) || bid <= 0) continue;
            if (sym === 'GBPUSD') {
              gbpBid = bid;
              gbpAsk = ask;
            }
            if (sym === 'USDJPY') {
              jpyBid = bid;
              jpyAsk = ask;
            }
            const open = ticker.o ? parseFloat(ticker.o) : undefined;
            const high = ticker.h?.[1] ? parseFloat(ticker.h[1]) : undefined;
            const low = ticker.l?.[1] ? parseFloat(ticker.l[1]) : undefined;
            const isFx = SYMBOL_SPECS[sym]?.category === 'Forex';
            this.updateQuotePrice(
              sym,
              bid,
              ask,
              sym === 'XAUUSD' ? 'Gold Spot Live' : isFx ? 'Kraken FX Live' : 'Kraken Live Spot',
              { open, high, low }
            );
          }
          if (gbpBid && jpyBid) {
            this.updateQuotePrice(
              'GBPJPY',
              gbpBid * jpyBid,
              gbpAsk && jpyAsk ? gbpAsk * jpyAsk : null,
              'Kraken FX Cross'
            );
          }
          return;
        }
      }
      throw new Error(`Kraken HTTP ${res.status}`);
    } catch {
      try {
        await Promise.allSettled(
          (
            [
              ['BTC-USD', 'BTCUSD'],
              ['ETH-USD', 'ETHUSD'],
              ['SOL-USD', 'SOLUSD'],
              ['XRP-USD', 'XRPUSD'],
              ['LTC-USD', 'LTCUSD'],
            ] as const
          ).map(async ([cbPair, sym]) => {
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), 2500);
            try {
              const res = await fetch(`https://api.coinbase.com/v2/prices/${cbPair}/spot`, {
                signal: controller.signal,
              });
              clearTimeout(t);
              if (res.ok) {
                const json = (await res.json()) as { data?: { amount?: string } };
                const spot = parseFloat(json.data?.amount ?? '');
                if (Number.isFinite(spot)) {
                  this.updateQuotePrice(sym, spot, null, 'Coinbase Live Spot');
                }
              }
            } catch {
              clearTimeout(t);
            }
          })
        );
      } catch {
        // Preserve last valid quote
      }
    } finally {
      this.isFetchingCrypto = false;
    }
  }

  private async fetchFxQuotes(): Promise<void> {
    if (this.isFetchingFx) return;
    this.isFetchingFx = true;
    try {
      const applyRates = (rates: Record<string, number>, src: string) => {
        if (rates.EUR) this.updateQuotePrice('EURUSD', 1 / rates.EUR, null, src);
        if (rates.GBP) this.updateQuotePrice('GBPUSD', 1 / rates.GBP, null, src);
        if (rates.JPY) this.updateQuotePrice('USDJPY', rates.JPY, null, src);
        if (rates.AUD) this.updateQuotePrice('AUDUSD', 1 / rates.AUD, null, src);
        if (rates.CAD) this.updateQuotePrice('USDCAD', rates.CAD, null, src);
        if (rates.CHF) this.updateQuotePrice('USDCHF', rates.CHF, null, src);
        if (rates.EUR && rates.GBP) {
          this.updateQuotePrice('EURGBP', rates.GBP / rates.EUR, null, src);
        }
        if (rates.EUR && rates.JPY) {
          this.updateQuotePrice('EURJPY', rates.JPY / rates.EUR, null, src);
        }
        if (rates.GBP && rates.JPY) {
          this.updateQuotePrice('GBPJPY', rates.JPY / rates.GBP, null, src);
        }
        if (rates.NZD) {
          this.updateQuotePrice('NZDUSD', 1 / rates.NZD, null, src);
        }
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('https://open.er-api.com/v6/latest/USD', {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const json = (await res.json()) as { rates?: Record<string, number> };
        if (json.rates) {
          applyRates(json.rates, 'FX Live Spot');
          return;
        }
      }

      // Secondary FX spot fallback (ECB / Frankfurter)
      const c2 = new AbortController();
      const t2 = setTimeout(() => c2.abort(), 3500);
      const res2 = await fetch('https://api.frankfurter.app/latest?from=USD', { signal: c2.signal });
      clearTimeout(t2);
      if (res2.ok) {
        const j2 = (await res2.json()) as { rates?: Record<string, number> };
        if (j2.rates) {
          applyRates(j2.rates, 'ECB FX Spot');
        }
      }
    } catch {
      // Preserve last valid quotes if outbound network unavailable
    } finally {
      this.isFetchingFx = false;
    }
  }

  /**
   * Fetches real live quotes for Indices, Metals, US Stocks, and FX pairs via Yahoo Finance.
   */
  private async fetchYahooQuotes(): Promise<void> {
    if (this.isFetchingYahoo || Date.now() < this.yahooBlockedUntil) return;
    this.isFetchingYahoo = true;
    try {
      const targetPairs: Array<[string, string]> = [
        ['US30', '^DJI'],
        ['US100', '^NDX'],
        ['SPX500', '^GSPC'],
        ['GER40', '^GDAXI'],
        ['UK100', '^FTSE'],
        ['XAUUSD', 'GC=F'],
        ['XAGUSD', 'SI=F'],
        ['AAPL', 'AAPL'],
        ['NVDA', 'NVDA'],
        ['TSLA', 'TSLA'],
        ['SPY', 'SPY'],
        ['EURUSD', 'EURUSD=X'],
        ['GBPUSD', 'GBPUSD=X'],
        ['USDJPY', 'USDJPY=X'],
        ['AUDUSD', 'AUDUSD=X'],
        ['USDCAD', 'USDCAD=X'],
        ['USDCHF', 'USDCHF=X'],
        ['EURGBP', 'EURGBP=X'],
        ['EURJPY', 'EURJPY=X'],
        ['GBPJPY', 'GBPJPY=X'],
        ['NZDUSD', 'NZDUSD=X'],
      ];

      // Try batch v7 quote endpoint first
      const yahooList = targetPairs.map(([, y]) => y).join(',');
      let batchWorked = false;
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 3200);
        const res = await fetch(
          `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(yahooList)}`,
          {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; MetaT5Terminal/1.0)',
              Accept: 'application/json',
            },
          }
        );
        clearTimeout(t);
        if (res.status === 429 || res.status === 403) {
          this.yahooBlockedUntil = Date.now() + 90_000;
          return;
        }
        if (res.ok) {
          const json = (await res.json()) as { quoteResponse?: { result?: any[] } };
          const rows = json.quoteResponse?.result ?? [];
          if (rows.length > 0) {
            const byYahoo = new Map<string, any>(rows.map((r) => [String(r.symbol), r]));
            for (const [canon, ySym] of targetPairs) {
              const row = byYahoo.get(ySym);
              const price = Number(row?.regularMarketPrice);
              if (!Number.isFinite(price) || price <= 0) continue;
              const bid = Number(row?.bid) > 0 ? Number(row.bid) : price;
              const ask = Number(row?.ask) > bid ? Number(row.ask) : null;
              this.updateQuotePrice(canon, bid, ask, 'Yahoo Finance Live', {
                open: Number(row?.regularMarketOpen) || undefined,
                high: Number(row?.regularMarketDayHigh) || undefined,
                low: Number(row?.regularMarketDayLow) || undefined,
                prevClose: Number(row?.regularMarketPreviousClose) || undefined,
              });
            }
            batchWorked = true;
          }
        }
      } catch {
        // Fallback to chart meta for key instruments
      }

      if (!batchWorked && Date.now() >= this.yahooBlockedUntil) {
        // Concurrent v8 chart meta queries for Indices, Metals & Stocks
        const priorityPairs = targetPairs.slice(0, 11);
        await Promise.allSettled(
          priorityPairs.map(async ([canon, ySym]) => {
            if (Date.now() < this.yahooBlockedUntil) return;
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), 2800);
            try {
              const res = await fetch(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
                  ySym
                )}?interval=5m&range=1d`,
                {
                  signal: controller.signal,
                  headers: {
                    'User-Agent': 'Mozilla/5.0 (compatible; MetaT5Terminal/1.0)',
                    Accept: 'application/json',
                  },
                }
              );
              clearTimeout(t);
              if (res.status === 429 || res.status === 403) {
                this.yahooBlockedUntil = Date.now() + 90_000;
                return;
              }
              if (!res.ok) return;
              const json = (await res.json()) as { chart?: { result?: any[] } };
              const meta = json.chart?.result?.[0]?.meta;
              const price = Number(meta?.regularMarketPrice);
              if (Number.isFinite(price) && price > 0) {
                this.updateQuotePrice(canon, price, null, 'Yahoo Finance Live', {
                  high: Number(meta?.regularMarketDayHigh) || undefined,
                  low: Number(meta?.regularMarketDayLow) || undefined,
                  prevClose: Number(meta?.chartPreviousClose ?? meta?.previousClose) || undefined,
                });
              }
            } catch {
              clearTimeout(t);
            }
          })
        );
      }
    } finally {
      this.isFetchingYahoo = false;
    }
  }

  private async fetchYahooCandles(
    symbol: string,
    tf: string,
    count: number,
    digits: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    if (Date.now() < this.yahooBlockedUntil) return null;
    const candidates = YAHOO_SYMBOL_MAP[symbol];
    if (!candidates || candidates.length === 0) return null;

    const targetSec = TIMEFRAME_SECONDS[tf] ?? 3600;
    let interval = '60m';
    let range = '3mo';

    if (targetSec < 300) {
      interval = '1m';
      range = '5d';
    } else if (targetSec < 900) {
      interval = '5m';
      range = '1mo';
    } else if (targetSec < 1800) {
      interval = '15m';
      range = '1mo';
    } else if (targetSec === 1800) {
      interval = '30m';
      range = '1mo';
    } else if (targetSec < 86400) {
      interval = '60m';
      range = targetSec >= 14400 ? '6mo' : '3mo';
    } else if (targetSec === 86400) {
      interval = '1d';
      range = '2y';
    } else if (targetSec === 604800) {
      interval = '1wk';
      range = '5y';
    } else {
      interval = '1mo';
      range = 'max';
    }

    for (const ySym of candidates) {
      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3800);
        try {
          const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
            ySym
          )}?interval=${interval}&range=${range}&includePrePost=false`;
          const res = await fetch(url, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; MetaT5Terminal/1.0)',
              Accept: 'application/json',
            },
          });
          clearTimeout(timer);
          if (res.status === 429 || res.status === 403) {
            this.yahooBlockedUntil = Date.now() + 90_000;
            return null;
          }
          if (!res.ok) continue;

          const json = (await res.json()) as { chart?: { result?: any[] } };
          const result = json.chart?.result?.[0];
          const timestamps = result?.timestamp as number[] | undefined;
          const quote = result?.indicators?.quote?.[0];
          if (!Array.isArray(timestamps) || !quote) continue;

          const rawBars: CandleBar[] = [];
          for (let i = 0; i < timestamps.length; i++) {
            const t = Number(timestamps[i]);
            const o = Number(quote.open?.[i]);
            const h = Number(quote.high?.[i]);
            const l = Number(quote.low?.[i]);
            const c = Number(quote.close?.[i]);
            const v = Number(quote.volume?.[i]) || 1;
            if (
              Number.isFinite(t) &&
              Number.isFinite(o) &&
              Number.isFinite(h) &&
              Number.isFinite(l) &&
              Number.isFinite(c) &&
              o > 0 &&
              c > 0
            ) {
              rawBars.push({
                time: t,
                open: Number(o.toFixed(digits)),
                high: Number(Math.max(h, o, c).toFixed(digits)),
                low: Number(Math.min(l, o, c).toFixed(digits)),
                close: Number(c.toFixed(digits)),
                volume: Math.max(1, Math.round(v)),
              });
            }
          }

          if (rawBars.length === 0) continue;

          const meta = result?.meta;
          const livePrice = Number(meta?.regularMarketPrice);
          if (Number.isFinite(livePrice) && livePrice > 0) {
            this.updateQuotePrice(symbol, livePrice, null, `Yahoo Finance (${ySym})`, {
              high: Number(meta?.regularMarketDayHigh) || undefined,
              low: Number(meta?.regularMarketDayLow) || undefined,
              prevClose: Number(meta?.chartPreviousClose ?? meta?.previousClose) || undefined,
            });
          }

          const finalBars =
            targetSec === 60 ||
            targetSec === 300 ||
            targetSec === 900 ||
            targetSec === 1800 ||
            targetSec === 3600 ||
            targetSec === 86400 ||
            targetSec === 604800 ||
            targetSec >= 2592000
              ? aggregateCandles(rawBars, targetSec, digits)
              : aggregateCandles(rawBars, targetSec, digits);

          if (finalBars.length > 0) {
            return {
              candles: finalBars.slice(-count),
              source: `Yahoo Finance (${ySym})`,
            };
          }
        } catch {
          clearTimeout(timer);
        }
      }
    }
    return null;
  }

  private async fetchCoinbaseOrBinanceCandles(
    symbol: string,
    tf: string,
    count: number,
    digits: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    const targetSec = TIMEFRAME_SECONDS[tf] ?? 3600;
    const cbPairMap: Record<string, string> = {
      BTCUSD: 'BTC-USD',
      ETHUSD: 'ETH-USD',
      SOLUSD: 'SOL-USD',
      XRPUSD: 'XRP-USD',
      LTCUSD: 'LTC-USD',
    };
    const cbPair = cbPairMap[symbol];
    if (cbPair) {
      let cbGran = 3600;
      if (targetSec < 300) cbGran = 60;
      else if (targetSec < 900) cbGran = 300;
      else if (targetSec < 3600) cbGran = 900;
      else if (targetSec < 21600) cbGran = 3600;
      else if (targetSec < 86400) cbGran = 21600;
      else cbGran = 86400;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(
          `https://api.exchange.coinbase.com/products/${cbPair}/candles?granularity=${cbGran}`,
          {
            signal: controller.signal,
            headers: { Accept: 'application/json', 'User-Agent': 'MetaT5Terminal/1.0' },
          }
        );
        clearTimeout(timer);
        if (res.ok) {
          const rows = (await res.json()) as number[][];
          if (Array.isArray(rows) && rows.length > 0) {
            const raw: CandleBar[] = rows
              .slice()
              .reverse()
              .map((r) => ({
                time: Number(r[0]),
                low: Number(Number(r[1]).toFixed(digits)),
                high: Number(Number(r[2]).toFixed(digits)),
                open: Number(Number(r[3]).toFixed(digits)),
                close: Number(Number(r[4]).toFixed(digits)),
                volume: Math.max(1, Math.round(Number(r[5]) * 100) / 100),
              }));
            const bars = aggregateCandles(raw, targetSec, digits).slice(-count);
            if (bars.length > 0) {
              return { candles: bars, source: `Coinbase Exchange (${cbPair})` };
            }
          }
        }
      } catch {
        clearTimeout(timer);
      }
    }

    const binanceSymMap: Record<string, string> = {
      BTCUSD: 'BTCUSDT',
      ETHUSD: 'ETHUSDT',
      SOLUSD: 'SOLUSDT',
      XRPUSD: 'XRPUSDT',
      LTCUSD: 'LTCUSDT',
      XAUUSD: 'PAXGUSDT',
    };
    const bSym = binanceSymMap[symbol];
    if (bSym) {
      const bIntervalMap: Record<string, string> = {
        M1: '1m',
        M2: '1m',
        M3: '3m',
        M4: '1m',
        M5: '5m',
        M6: '1m',
        M10: '5m',
        M12: '1m',
        M15: '15m',
        M20: '5m',
        M30: '30m',
        H1: '1h',
        H2: '2h',
        H3: '1h',
        H4: '4h',
        H6: '6h',
        H8: '8h',
        H12: '12h',
        D1: '1d',
        W1: '1w',
        MN: '1M',
        MN1: '1M',
      };
      const bInterval = bIntervalMap[tf] ?? '1h';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(
          `https://api.binance.com/api/v3/klines?symbol=${bSym}&interval=${bInterval}&limit=${Math.min(
            1000,
            count * 4
          )}`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        if (res.ok) {
          const rows = (await res.json()) as any[];
          if (Array.isArray(rows) && rows.length > 0) {
            const raw: CandleBar[] = rows.map((r) => ({
              time: Math.floor(Number(r[0]) / 1000),
              open: Number(parseFloat(r[1]).toFixed(digits)),
              high: Number(parseFloat(r[2]).toFixed(digits)),
              low: Number(parseFloat(r[3]).toFixed(digits)),
              close: Number(parseFloat(r[4]).toFixed(digits)),
              volume: Math.max(1, Math.round(parseFloat(r[5]) * 100) / 100),
            }));
            const bars = aggregateCandles(raw, targetSec, digits).slice(-count);
            if (bars.length > 0) {
              return { candles: bars, source: `Binance Spot (${bSym})` };
            }
          }
        }
      } catch {
        clearTimeout(timer);
      }
    }

    return null;
  }

  private async fetchDerivCandles(
    derivSymbol: string,
    granularity: number,
    count: number,
    digits: number
  ): Promise<CandleBar[] | null> {
    // Native Deriv WS granularities: 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400
    const nativeGrans = new Set([60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400]);
    let requestGran = granularity;
    let requestCount = count;

    if (!nativeGrans.has(granularity)) {
      if (granularity < 300) {
        requestGran = 60;
      } else if (granularity < 3600) {
        requestGran = granularity % 300 === 0 ? 300 : 60;
      } else if (granularity < 86400) {
        requestGran = 3600;
      } else {
        requestGran = 86400;
      }
      const ratio = Math.max(1, Math.ceil(granularity / requestGran));
      requestCount = Math.min(1000, count * ratio);
    }

    const mapCandles = (candles: Array<{ epoch: number; open: number; high: number; low: number; close: number }>): CandleBar[] =>
      candles.map((c) => ({
        time: Number(c.epoch),
        open: Number(Number(c.open).toFixed(digits)),
        high: Number(Number(c.high).toFixed(digits)),
        low: Number(Number(c.low).toFixed(digits)),
        close: Number(Number(c.close).toFixed(digits)),
        volume: Math.max(1, Math.round(Math.abs(Number(c.high) - Number(c.low)) * 1000) || 10),
      }));

    const payload = {
      ticks_history: derivSymbol,
      count: requestCount,
      end: 'latest',
      granularity: requestGran,
      style: 'candles',
    };

    // Prefer multiplexing over the existing persistent Deriv WebSocket connection
    let raw: CandleBar[] | null = null;
    if (this.derivWs && this.derivWs.readyState === WebSocket.OPEN) {
      const msg = await this.sendDerivRequest(payload, 4500);
      if (msg && Array.isArray(msg.candles) && msg.candles.length > 0) {
        raw = mapCandles(msg.candles);
      }
    }

    // Fallback one-shot WS when persistent connection isn't open (e.g., serverless invocation)
    if (!raw) {
      raw = await new Promise<CandleBar[] | null>((resolve) => {
        let settled = false;
        let timer: NodeJS.Timeout | null = null;
        let ws: WebSocket | null = null;

        const finish = (bars: CandleBar[] | null) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (ws) {
            try {
              ws.close();
            } catch {
              // ignore
            }
          }
          resolve(bars);
        };

        timer = setTimeout(() => finish(null), 4000);
        try {
          ws = new WebSocket(getDerivWsEndpoint());
          ws.on('open', () => {
            ws?.send(JSON.stringify(payload));
          });
          ws.on('message', (rawMsg) => {
            try {
              const msg = JSON.parse(rawMsg.toString()) as {
                candles?: Array<{ epoch: number; open: number; high: number; low: number; close: number }>;
              };
              if (Array.isArray(msg.candles) && msg.candles.length > 0) {
                finish(mapCandles(msg.candles));
              } else {
                finish(null);
              }
            } catch {
              finish(null);
            }
          });
          ws.on('error', () => finish(null));
        } catch {
          finish(null);
        }
      });
    }

    if (!raw || raw.length === 0) return null;
    if (requestGran !== granularity) {
      return aggregateCandles(raw, granularity, digits).slice(-count);
    }
    return raw.slice(-count);
  }

  public mergeQuoteIntoCandles(symbol: string, timeframe: string, bars: CandleBar[]): CandleBar[] {
    if (bars.length === 0) return bars;
    const spec = this.getSpec(symbol);
    const live = this.getQuote(symbol);
    if (
      !spec ||
      !live ||
      live.feedSource === 'Initializing Live Feed' ||
      live.isLive === false ||
      live.marketClosed
    ) {
      return bars;
    }

    const stepSec = TIMEFRAME_SECONDS[timeframe.toUpperCase()] ?? 300;
    const nowSec = Math.floor(Date.now() / 1000);
    const alignedNow =
      stepSec >= 2592000
        ? Math.floor(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1) / 1000)
        : stepSec === 604800
          ? (() => {
              const dayAligned = nowSec - (nowSec % 86400);
              const dow = (new Date(dayAligned * 1000).getUTCDay() + 6) % 7;
              return dayAligned - dow * 86400;
            })()
          : nowSec - (nowSec % stepSec);

    const copy = bars.map((b) => ({ ...b }));
    const last = copy[copy.length - 1];
    if (alignedNow === last.time) {
      last.close = Number(live.bid.toFixed(spec.digits));
      last.high = Number(Math.max(last.high, live.bid).toFixed(spec.digits));
      last.low = Number(Math.min(last.low, live.bid).toFixed(spec.digits));
    } else if (alignedNow > last.time && alignedNow - last.time <= stepSec * 2) {
      copy.push({
        time: alignedNow,
        open: last.close,
        high: Number(Math.max(last.close, live.bid).toFixed(spec.digits)),
        low: Number(Math.min(last.close, live.bid).toFixed(spec.digits)),
        close: Number(live.bid.toFixed(spec.digits)),
        volume: 1,
      });
    }
    return copy;
  }

  public async getCandles(
    symbol: string,
    timeframe = 'H1',
    count = 150
  ): Promise<{ candles: CandleBar[]; source: string }> {
    const sym = this.resolveSymbol(symbol);
    const tf = timeframe.toUpperCase();
    const spec = sym ? SYMBOL_SPECS[sym] : undefined;
    if (!sym || !spec) {
      throw new Error(`Unsupported symbol: ${symbol}`);
    }

    const cacheKey = `${sym}_${tf}`;
    const targetSec = TIMEFRAME_SECONDS[tf] ?? 3600;
    const cacheTtlMs = targetSec <= 60 ? 8_000 : targetSec <= 300 ? 12_000 : 20_000;

    // Fresh cache hit merged with live tick
    const freshCached = this.candleCache.get(cacheKey);
    if (
      freshCached &&
      freshCached.candles.length > 0 &&
      Date.now() - freshCached.fetchedAt < cacheTtlMs
    ) {
      runtimeMetrics.recordCacheHit();
      return {
        candles: this.mergeQuoteIntoCandles(sym, tf, freshCached.candles.slice(-count)),
        source: freshCached.source,
      };
    }
    runtimeMetrics.recordCacheMiss();

    // Deduplicate concurrent fetches for the same symbol/timeframe
    const inflightKey = `${cacheKey}_${count}`;
    const existingInflight = this.inflightCandles.get(inflightKey);
    if (existingInflight) {
      return existingInflight;
    }

    const fetchPromise = this.fetchCandlesUncached(sym, tf, spec, cacheKey, targetSec, count)
      .finally(() => {
        this.inflightCandles.delete(inflightKey);
      });
    this.inflightCandles.set(inflightKey, fetchPromise);
    return fetchPromise;
  }

  private async fetchKrakenOhlc(
    sym: string,
    tf: string,
    count: number,
    targetSec: number,
    digits: number
  ): Promise<{ candles: CandleBar[]; source: string } | null> {
    const krakenPairMap: Record<string, string> = {
      BTCUSD: 'XXBTZUSD',
      ETHUSD: 'XETHZUSD',
      SOLUSD: 'SOLUSD',
      XRPUSD: 'XXRPZUSD',
      LTCUSD: 'XLTCZUSD',
      XAUUSD: 'PAXGUSD',
      EURUSD: 'EURUSD',
      GBPUSD: 'GBPUSD',
      USDJPY: 'USDJPY',
      AUDUSD: 'AUDUSD',
      USDCAD: 'USDCAD',
      USDCHF: 'USDCHF',
      EURGBP: 'EURGBP',
      EURJPY: 'EURJPY',
    };
    const kPair = krakenPairMap[sym];
    if (!kPair) return null;

    const krakenIntervalMap: Record<string, number> = {
      M1: 1,
      M2: 1,
      M3: 1,
      M4: 1,
      M5: 5,
      M6: 1,
      M10: 5,
      M12: 1,
      M15: 15,
      M20: 5,
      M30: 30,
      H1: 60,
      H2: 60,
      H3: 60,
      H4: 240,
      H6: 60,
      H8: 240,
      H12: 240,
      D1: 1440,
      W1: 10080,
      MN: 21600,
      MN1: 21600,
    };

    try {
      const interval = krakenIntervalMap[tf] ?? 60;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        `https://api.kraken.com/0/public/OHLC?pair=${kPair}&interval=${interval}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as { result?: Record<string, any> };
        const entry = json.result
          ? Object.entries(json.result).find(([key, val]) => key !== 'last' && Array.isArray(val))
          : undefined;
        const rows = entry?.[1];
        if (Array.isArray(rows) && rows.length > 0) {
          const raw: CandleBar[] = rows.map((r: any) => ({
            time: Number(r[0]),
            open: Number(parseFloat(r[1]).toFixed(digits)),
            high: Number(parseFloat(r[2]).toFixed(digits)),
            low: Number(parseFloat(r[3]).toFixed(digits)),
            close: Number(parseFloat(r[4]).toFixed(digits)),
            volume: Math.max(1, Math.round(parseFloat(r[6]) * 100) / 100 || 1),
          }));
          const bars = aggregateCandles(raw, targetSec, digits).slice(-count);
          if (bars.length > 0) {
            return { candles: bars, source: 'Kraken Historical OHLC' };
          }
        }
      }
    } catch {
      // fall through
    }
    return null;
  }

  private async fetchCandlesUncached(
    sym: string,
    tf: string,
    spec: SymbolSpec,
    cacheKey: string,
    targetSec: number,
    count: number
  ): Promise<{ candles: CandleBar[]; source: string }> {
    // 0. Deriv WebSocket historical candles for Deriv Synthetic Indices
    if (spec.derivSymbol) {
      const derivBars = await this.fetchDerivCandles(spec.derivSymbol, targetSec, count, spec.digits);
      if (derivBars && derivBars.length > 0) {
        const merged = this.mergeQuoteIntoCandles(sym, tf, derivBars.slice(-count));
        this.setCandleCache(cacheKey, {
          candles: merged,
          source: 'Deriv WS Historical Candles',
          fetchedAt: Date.now(),
        });
        return { candles: merged, source: 'Deriv WS Historical Candles' };
      }
    }

    // 1. Kraken + Coinbase/Binance fast path for Crypto & Gold
    if (spec.category === 'Crypto' || sym === 'XAUUSD') {
      const krakenRes = await this.fetchKrakenOhlc(sym, tf, count, targetSec, spec.digits);
      if (krakenRes && krakenRes.candles.length > 0) {
        const merged = this.mergeQuoteIntoCandles(sym, tf, krakenRes.candles);
        this.setCandleCache(cacheKey, {
          candles: merged,
          source: krakenRes.source,
          fetchedAt: Date.now(),
        });
        return { candles: merged, source: krakenRes.source };
      }

      const cbOrBinance = await this.fetchCoinbaseOrBinanceCandles(sym, tf, count, spec.digits);
      if (cbOrBinance && cbOrBinance.candles.length > 0) {
        const merged = this.mergeQuoteIntoCandles(sym, tf, cbOrBinance.candles);
        this.setCandleCache(cacheKey, {
          candles: merged,
          source: cbOrBinance.source,
          fetchedAt: Date.now(),
        });
        return { candles: merged, source: cbOrBinance.source };
      }
    }

    // 2. TwelveData if TWELVEDATA_API_KEY is configured for Forex / Metals / Indices / Stocks
    const tdKey = process.env.TWELVEDATA_API_KEY?.trim();
    if (tdKey) {
      const tdIntervalMap: Record<string, string> = {
        M1: '1min',
        M5: '5min',
        M15: '15min',
        M30: '30min',
        H1: '1h',
        H2: '2h',
        H4: '4h',
        H8: '8h',
        D1: '1day',
        W1: '1week',
        MN: '1month',
        MN1: '1month',
      };
      const tdInterval = tdIntervalMap[tf];
      if (tdInterval) {
        try {
          const tdSym =
            spec.category === 'Forex' || sym === 'XAUUSD' || sym === 'XAGUSD'
              ? `${sym.slice(0, 3)}/${sym.slice(3, 6)}`
              : sym;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3500);
          const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
            tdSym
          )}&interval=${tdInterval}&outputsize=${count}&apikey=${encodeURIComponent(tdKey)}`;
          const res = await fetch(url, { signal: controller.signal });
          clearTimeout(timer);
          if (res.ok) {
            const json = (await res.json()) as { values?: any[] };
            if (Array.isArray(json.values) && json.values.length > 0) {
              const bars: CandleBar[] = json.values
                .slice()
                .reverse()
                .map((v) => ({
                  time: Math.floor(new Date(v.datetime).getTime() / 1000),
                  open: Number(parseFloat(v.open).toFixed(spec.digits)),
                  high: Number(parseFloat(v.high).toFixed(spec.digits)),
                  low: Number(parseFloat(v.low).toFixed(spec.digits)),
                  close: Number(parseFloat(v.close).toFixed(spec.digits)),
                  volume: parseInt(v.volume ?? '100', 10) || 100,
                }));
              const merged = this.mergeQuoteIntoCandles(sym, tf, bars);
              this.setCandleCache(cacheKey, {
                candles: merged,
                source: 'TwelveData Live OHLC',
                fetchedAt: Date.now(),
              });
              return { candles: merged, source: 'TwelveData Live OHLC' };
            }
          }
        } catch {
          // try Yahoo Finance / Kraken FX next
        }
      }
    }

    // 3. Yahoo Finance real historical OHLCV (skipped automatically during 429 cooldown)
    const yahooResult = await this.fetchYahooCandles(sym, tf, count, spec.digits);
    if (yahooResult && yahooResult.candles.length > 0) {
      const merged = this.mergeQuoteIntoCandles(sym, tf, yahooResult.candles);
      this.setCandleCache(cacheKey, {
        candles: merged,
        source: yahooResult.source,
        fetchedAt: Date.now(),
      });
      return { candles: merged, source: yahooResult.source };
    }

    // 4. Kraken FX OHLC fallback (resilient intraday + HTF bars when Yahoo is rate-limited)
    if (spec.category === 'Forex') {
      const krakenFx = await this.fetchKrakenOhlc(sym, tf, count, targetSec, spec.digits);
      if (krakenFx && krakenFx.candles.length > 0) {
        const merged = this.mergeQuoteIntoCandles(sym, tf, krakenFx.candles);
        this.setCandleCache(cacheKey, {
          candles: merged,
          source: 'Kraken FX Historical OHLC',
          fetchedAt: Date.now(),
        });
        return { candles: merged, source: 'Kraken FX Historical OHLC' };
      }
    }

    // 5. Frankfurter ECB official daily/weekly/monthly FX fallback
    if (spec.category === 'Forex' && targetSec >= 86400) {
      try {
        const base = sym.slice(0, 3);
        const quote = sym.slice(3, 6);
        const end = new Date().toISOString().slice(0, 10);
        const lookbackDays = targetSec >= 2592000 ? 1800 : targetSec === 604800 ? 720 : 200;
        const start = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(
          `https://api.frankfurter.app/${start}..${end}?from=${base}&to=${quote}`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        if (res.ok) {
          const json = (await res.json()) as { rates?: Record<string, Record<string, number>> };
          if (json.rates) {
            const dates = Object.keys(json.rates).sort();
            const dailyBars: CandleBar[] = [];
            for (let i = 0; i < dates.length; i++) {
              const rate = json.rates[dates[i]][quote];
              const prevRate = i > 0 ? json.rates[dates[i - 1]][quote] : rate;
              if (rate) {
                const high = Math.max(rate, prevRate);
                const low = Math.min(rate, prevRate);
                dailyBars.push({
                  time: Math.floor(new Date(`${dates[i]}T00:00:00Z`).getTime() / 1000),
                  open: Number(prevRate.toFixed(spec.digits)),
                  high: Number(high.toFixed(spec.digits)),
                  low: Number(low.toFixed(spec.digits)),
                  close: Number(rate.toFixed(spec.digits)),
                  volume: 1000,
                });
              }
            }
            if (dailyBars.length > 0) {
              const agg = aggregateCandles(dailyBars, targetSec, spec.digits).slice(-count);
              const merged = this.mergeQuoteIntoCandles(sym, tf, agg);
              this.setCandleCache(cacheKey, {
                candles: merged,
                source: 'ECB/Frankfurter FX Historical',
                fetchedAt: Date.now(),
              });
              return { candles: merged, source: 'ECB/Frankfurter FX Historical' };
            }
          }
        }
      } catch {
        // ignore
      }
    }

    // 6. Return last genuine cached bars if upstream feed temporarily timed out (never fake Math.sin bars!)
    const cached = this.candleCache.get(cacheKey);
    if (cached && cached.candles.length > 0) {
      const merged = this.mergeQuoteIntoCandles(sym, tf, cached.candles.slice(-count));
      return { candles: merged, source: `${cached.source} (Cached)` };
    }

    return { candles: [], source: 'Market Feed Unavailable' };
  }
}

export const marketData = new MarketDataService();

