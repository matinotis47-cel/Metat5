import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const XMT_SCALPER_META = {
  code: 'XMT_SCALPER_V3',
  name: 'XMT Scalper EA v3.0',
  version: '3.0',
  platform: 'mt4' as const,
  binaryFormat: 'ex4' as const,
  binaryFilename: 'XMT Scalper EA v3.0.ex4',
  assetRelativePath: 'public/assets/aistudio/XMT_Scalper_EA_v3.0.ex4_ea961728.txt',
  expectedSha256: 'ea961728e8933cb7ee3793c3f7574387c7fbe5ba0a40641f557d4722673bad8a',
  expectedByteSize: 95400,
  expectedMagicPrefix: 'EX-',
  requiresDll: false,
};

export interface VerifiedEx4Binary {
  verified: boolean;
  code: string;
  name: string;
  version: string;
  platform: 'mt4';
  binaryFilename: string;
  resolvedPath: string;
  sha256: string;
  byteSize: number;
  headerValid: boolean;
  error: string | null;
}

function resolveConfinedAssetPath(relativePath: string): string {
  const rootDir = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');
  const candidate = path.resolve(process.cwd(), relativePath);
  if (!candidate.startsWith(rootDir + path.sep)) {
    throw new Error('Asset path escaped allowed directory boundary.');
  }
  return candidate;
}

/**
 * Inspects and cryptographically verifies the untouched original XMT Scalper EA v3.0 EX4 binary.
 * Never alters, renames, or decompiles the source file.
 */
export function verifyEx4Binary(
  assetRelativePath = XMT_SCALPER_META.assetRelativePath,
  expectedSha256 = XMT_SCALPER_META.expectedSha256
): VerifiedEx4Binary {
  try {
    const resolvedPath = resolveConfinedAssetPath(assetRelativePath);
    if (!fs.existsSync(resolvedPath)) {
      return {
        verified: false,
        code: XMT_SCALPER_META.code,
        name: XMT_SCALPER_META.name,
        version: XMT_SCALPER_META.version,
        platform: 'mt4',
        binaryFilename: XMT_SCALPER_META.binaryFilename,
        resolvedPath,
        sha256: '',
        byteSize: 0,
        headerValid: false,
        error: `Original EX4 binary not found at ${assetRelativePath}`,
      };
    }

    const buf = fs.readFileSync(resolvedPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const headerAscii = buf.subarray(0, 3).toString('ascii');
    const headerValid = headerAscii === XMT_SCALPER_META.expectedMagicPrefix;
    const shaMatches = sha256 === expectedSha256;

    if (!headerValid) {
      return {
        verified: false,
        code: XMT_SCALPER_META.code,
        name: XMT_SCALPER_META.name,
        version: XMT_SCALPER_META.version,
        platform: 'mt4',
        binaryFilename: XMT_SCALPER_META.binaryFilename,
        resolvedPath,
        sha256,
        byteSize: buf.length,
        headerValid: false,
        error: 'File header is not a valid compiled MetaTrader 4 EX4 binary (missing EX- header).',
      };
    }

    if (!shaMatches) {
      return {
        verified: false,
        code: XMT_SCALPER_META.code,
        name: XMT_SCALPER_META.name,
        version: XMT_SCALPER_META.version,
        platform: 'mt4',
        binaryFilename: XMT_SCALPER_META.binaryFilename,
        resolvedPath,
        sha256,
        byteSize: buf.length,
        headerValid,
        error: `EX4 integrity mismatch: expected ${expectedSha256}, found ${sha256}`,
      };
    }

    return {
      verified: true,
      code: XMT_SCALPER_META.code,
      name: XMT_SCALPER_META.name,
      version: XMT_SCALPER_META.version,
      platform: 'mt4',
      binaryFilename: XMT_SCALPER_META.binaryFilename,
      resolvedPath,
      sha256,
      byteSize: buf.length,
      headerValid,
      error: null,
    };
  } catch (err: any) {
    return {
      verified: false,
      code: XMT_SCALPER_META.code,
      name: XMT_SCALPER_META.name,
      version: XMT_SCALPER_META.version,
      platform: 'mt4',
      binaryFilename: XMT_SCALPER_META.binaryFilename,
      resolvedPath: '',
      sha256: '',
      byteSize: 0,
      headerValid: false,
      error: err?.message || 'Failed to verify EX4 binary integrity',
    };
  }
}

export function loadVerifiedEx4Buffer(
  assetRelativePath = XMT_SCALPER_META.assetRelativePath,
  expectedSha256 = XMT_SCALPER_META.expectedSha256
): { buffer: Buffer; verification: VerifiedEx4Binary } {
  const verification = verifyEx4Binary(assetRelativePath, expectedSha256);
  if (!verification.verified) {
    throw new Error(verification.error || 'EX4 binary integrity check failed');
  }
  const buffer = fs.readFileSync(verification.resolvedPath);
  return { buffer, verification };
}

/**
 * Generates an MT4 .set preset string preserving original EX4 defaults when useEx4Defaults is true,
 * and serializing any validated explicit parameters without inventing undocumented fields.
 */
export function buildMt4PresetIni(
  useEx4Defaults: boolean,
  parameters: Record<string, string | number | boolean>
): string {
  const lines: string[] = [
    '; XMT Scalper EA v3.0 Preset Configuration',
    '; Binary SHA-256: ' + XMT_SCALPER_META.expectedSha256,
    '; Preserve Original EX4 Defaults: ' + String(useEx4Defaults),
  ];

  if (!useEx4Defaults || Object.keys(parameters).length > 0) {
    for (const [k, v] of Object.entries(parameters)) {
      if (k.startsWith('__')) continue;
      // Strict safe key format for INI preset output
      if (!/^[A-Za-z0-9_]{1,64}$/.test(k)) continue;
      const val =
        typeof v === 'boolean' ? (v ? '1' : '0') : String(v).replace(/[\r\n]/g, '').slice(0, 120);
      lines.push(`${k}=${val}`);
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export const XMT_MT5_META = {
  code: 'XMT_CONFIGURABLE_MT5',
  name: 'XMT Configurable EA (MT5)',
  version: '1.00',
  platform: 'mt5' as const,
  binaryFormat: 'mq5' as const,
  binaryFilename: 'XMT_Configurable_EA.mq5',
  assetRelativePath: 'mt5-ea/Experts/XMT_Configurable_EA.mq5',
  requiresDll: false,
};

export interface VerifiedMq5Source {
  verified: boolean;
  code: string;
  name: string;
  version: string;
  platform: 'mt5';
  sourceFilename: string;
  resolvedPath: string;
  sha256: string;
  byteSize: number;
  error: string | null;
}

export function verifyMq5Source(
  assetRelativePath = XMT_MT5_META.assetRelativePath
): VerifiedMq5Source {
  try {
    const mt5Root = path.resolve(process.cwd(), 'mt5-ea');
    const resolvedPath = path.resolve(process.cwd(), assetRelativePath);
    if (!resolvedPath.startsWith(mt5Root + path.sep)) {
      throw new Error('MT5 source path escaped allowed mt5-ea directory boundary.');
    }
    if (!fs.existsSync(resolvedPath)) {
      return {
        verified: false,
        code: XMT_MT5_META.code,
        name: XMT_MT5_META.name,
        version: XMT_MT5_META.version,
        platform: 'mt5',
        sourceFilename: XMT_MT5_META.binaryFilename,
        resolvedPath,
        sha256: '',
        byteSize: 0,
        error: `Native MT5 EA source not found at ${assetRelativePath}`,
      };
    }
    const buf = fs.readFileSync(resolvedPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      verified: true,
      code: XMT_MT5_META.code,
      name: XMT_MT5_META.name,
      version: XMT_MT5_META.version,
      platform: 'mt5',
      sourceFilename: XMT_MT5_META.binaryFilename,
      resolvedPath,
      sha256,
      byteSize: buf.length,
      error: null,
    };
  } catch (err: any) {
    return {
      verified: false,
      code: XMT_MT5_META.code,
      name: XMT_MT5_META.name,
      version: XMT_MT5_META.version,
      platform: 'mt5',
      sourceFilename: XMT_MT5_META.binaryFilename,
      resolvedPath: '',
      sha256: '',
      byteSize: 0,
      error: err?.message || 'Failed to verify native MT5 EA source',
    };
  }
}

export function buildMt5PresetSet(
  presetName: string,
  parameters: Record<string, string | number | boolean>,
  meta?: {
    instanceId?: string | null;
    accountNumber?: string;
    serverName?: string;
    magicNumber?: number;
    selectedStrategy?: string;
  }
): string {
  const lines: string[] = [
    `; XMT Configurable MT5 EA Preset (${presetName})`,
    `; Binary/Source: ${XMT_MT5_META.binaryFilename}`,
  ];
  const merged: Record<string, string | number | boolean> = {
    ...(meta?.instanceId ? { InpInstanceId: meta.instanceId } : {}),
    ...(meta?.serverName ? { InpExpectedServer: meta.serverName } : {}),
    ...(meta?.accountNumber ? { InpExpectedLogin: meta.accountNumber } : {}),
    ...(meta?.magicNumber ? { InpMagicNumber: meta.magicNumber } : {}),
    ...(meta?.selectedStrategy ? { XmtSelectedStrategy: meta.selectedStrategy } : {}),
    ...parameters,
  };
  for (const [k, v] of Object.entries(merged)) {
    if (k.startsWith('__') || !/^[A-Za-z0-9_]{1,64}$/.test(k)) continue;
    const val = typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v).replace(/[\r\n]/g, '').slice(0, 160);
    lines.push(`${k}=${val}`);
  }
  return lines.join('\r\n') + '\r\n';
}

export interface UploadedEaValidationResult {
  code: string;
  name: string;
  version: string;
  platform: 'mt4' | 'mt5';
  binaryFormat: 'ex4' | 'ex5';
  binaryFilename: string;
  assetPath: string;
  sha256: string;
  byteSize: number;
  requiresDll: boolean;
  supportedSymbols: string[];
  defaultTimeframe: string;
  description: string;
  defaultParameters: Record<string, string | number | boolean>;
  compatibleHosting: string;
  validationStatus: string;
  storageData: string;
}

const MAX_UPLOADED_EA_BYTES = 5 * 1024 * 1024; // 5 MB strict cap

export function validateAndPrepareUploadedEa(params: {
  filename: string;
  contentBase64: string;
  name?: string;
  version?: string;
  description?: string;
  defaultTimeframe?: string;
  requiresDll?: boolean;
  defaultParameters?: Record<string, string | number | boolean>;
}): UploadedEaValidationResult {
  const rawName = String(params.filename || '').trim();
  if (!rawName || rawName.includes('..') || rawName.includes('/') || rawName.includes('\\')) {
    throw new Error('Invalid EA filename: path traversal characters are forbidden.');
  }
  const baseName = path.basename(rawName);
  const ext = path.extname(baseName).toLowerCase();
  if (ext !== '.ex4' && ext !== '.ex5') {
    throw new Error('Only compiled MetaTrader .ex4 or .ex5 Expert Advisor files are accepted.');
  }
  const safeFilename = baseName.replace(/[^A-Za-z0-9_.-]/g, '_');

  const cleanedB64 = String(params.contentBase64 || '')
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleanedB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedB64)) {
    throw new Error('Invalid base64 binary payload.');
  }

  const buffer = Buffer.from(cleanedB64, 'base64');
  if (buffer.length < 16) {
    throw new Error('Uploaded EA binary is too small or empty (minimum 16 bytes).');
  }
  if (buffer.length > MAX_UPLOADED_EA_BYTES) {
    throw new Error('Uploaded EA binary exceeds maximum 5 MB limit.');
  }

  // Reject plain text / HTML / JS / PHP / shell script masquerading as .ex4/.ex5
  const headAscii = buffer.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  if (
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('<script') ||
    headAscii.startsWith('<?php') ||
    headAscii.startsWith('#!') ||
    headAscii.startsWith('import ') ||
    headAscii.startsWith('function ')
  ) {
    throw new Error('Rejected unsafe text/script payload masquerading as a compiled EA binary.');
  }

  const magicPrefix = buffer.subarray(0, 3).toString('ascii');
  const hasNullOrBinaryByte = buffer.subarray(0, Math.min(256, buffer.length)).some((b) => b === 0 || b > 127);

  if (ext === '.ex4') {
    const validEx4Header = magicPrefix === 'EX-' || magicPrefix === 'EX4' || hasNullOrBinaryByte;
    if (!validEx4Header) {
      throw new Error('Invalid .ex4 file: missing compiled MetaTrader 4 binary header.');
    }
  } else {
    const validEx5Header =
      magicPrefix === 'EX5' || magicPrefix === 'EX-' || magicPrefix.startsWith('MZ') || hasNullOrBinaryByte;
    if (!validEx5Header) {
      throw new Error('Invalid .ex5 file: missing compiled MetaTrader 5 binary header.');
    }
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const platform: 'mt4' | 'mt5' = ext === '.ex4' ? 'mt4' : 'mt5';
  const binaryFormat: 'ex4' | 'ex5' = ext === '.ex4' ? 'ex4' : 'ex5';
  const requiresDll = Boolean(params.requiresDll);

  const stem = safeFilename.replace(/\.(ex4|ex5)$/i, '');
  const code = `EA_${stem.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 36)}_${sha256.slice(0, 6).toUpperCase()}`;
  const compatibleHosting =
    platform === 'mt4'
      ? requiresDll
        ? 'WINDOWS_VPS_MT4'
        : 'METAAPI_G1_OR_WINDOWS_VPS'
      : 'WINDOWS_VPS_MT5';

  return {
    code,
    name: params.name?.trim() || stem.replace(/[_-]+/g, ' '),
    version: params.version?.trim() || '1.0',
    platform,
    binaryFormat,
    binaryFilename: safeFilename,
    assetPath: `db-stored://${safeFilename}`,
    sha256,
    byteSize: buffer.length,
    requiresDll,
    supportedSymbols: [],
    defaultTimeframe: (params.defaultTimeframe || (platform === 'mt5' ? 'M5' : 'M1')).toUpperCase(),
    description:
      params.description?.trim() ||
      `Administrator-uploaded ${platform.toUpperCase()} Expert Advisor (${safeFilename}) verified for ${compatibleHosting}.`,
    defaultParameters: params.defaultParameters ?? {},
    compatibleHosting,
    validationStatus: 'verified_binary',
    storageData: buffer.toString('base64'),
  };
}

