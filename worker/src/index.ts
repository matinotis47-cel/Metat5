import 'dotenv/config';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXPECTED_XMT_SHA256 = 'ea961728e8933cb7ee3793c3f7574387c7fbe5ba0a40641f557d4722673bad8a';

interface WorkerConfig {
  controlPlaneUrl: string;
  workerSecret: string;
  workerId: string;
  workerRegion: string;
  mt4TerminalPath: string;
  mt4DataDir: string;
  mt5TerminalPath: string;
  mt5DataDir: string;
  heartbeatIntervalMs: number;
}

interface PendingCommand {
  id: string;
  workerId: string | null;
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  commandType: 'deploy' | 'activate' | 'pause' | 'resume' | 'revoke' | 'emergency_stop' | 'configure';
  payload: Record<string, any>;
}

interface HeartbeatAssignment {
  assignmentId: string;
  brokerAccountId: string;
  userId: string;
  accountNumber: string;
  serverName: string;
  brokerName: string;
  platform: 'mt4' | 'mt5';
  symbol: string;
  timeframe: string;
  activationStatus: string;
  tradingEnabled: boolean;
  sessionLockToken: string | null;
  presetName: string;
  presetIni: string;
}

interface ActiveTerminalProcess {
  accountNumber: string;
  brokerAccountId: string;
  assignmentId: string;
  process: ChildProcess;
  desiredActive: boolean;
  symbol: string;
  timeframe: string;
  startedAt: string;
  lockFile: string;
}

function loadConfig(): WorkerConfig {
  const controlPlaneUrl = (process.env.CONTROL_PLANE_URL || 'http://localhost:3000').replace(/\/$/, '');
  const workerSecret = process.env.WORKER_API_SECRET?.trim() || '';
  if (!workerSecret || workerSecret.length < 16) {
    throw new Error('WORKER_API_SECRET (min 16 characters) must be configured for Windows VPS worker.');
  }
  return {
    controlPlaneUrl,
    workerSecret,
    workerId: process.env.WORKER_ID?.trim() || `vps-${os.hostname()}`,
    workerRegion: process.env.WORKER_REGION?.trim() || 'Windows-VPS',
    mt4TerminalPath: process.env.MT4_TERMINAL_PATH?.trim() || 'C:\\Program Files (x86)\\MetaTrader 4\\terminal.exe',
    mt4DataDir: path.resolve(process.env.MT4_DATA_DIR?.trim() || 'C:\\MT4Data'),
    mt5TerminalPath: process.env.MT5_TERMINAL_PATH?.trim() || 'C:\\Program Files\\MetaTrader 5\\terminal64.exe',
    mt5DataDir: path.resolve(process.env.MT5_DATA_DIR?.trim() || 'C:\\MT5Data'),
    heartbeatIntervalMs: Math.max(3000, Number(process.env.HEARTBEAT_INTERVAL_MS || 5000)),
  };
}

function sanitizeIdentifier(value: string): string {
  const clean = value.replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!clean) throw new Error('Invalid identifier');
  return clean;
}

function resolveConfinedPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path traversal blocked outside ${resolvedBase}`);
  }
  return target;
}

function signRequest(config: WorkerConfig, rawBody: string): Record<string, string> {
  const timestamp = String(Date.now());
  const signature = crypto
    .createHmac('sha256', config.workerSecret)
    .update(`${config.workerId}.${timestamp}.${rawBody}`)
    .digest('hex');
  return {
    'x-worker-id': config.workerId,
    'x-worker-timestamp': timestamp,
    'x-worker-signature': signature,
  };
}

async function signedPost<T = any>(config: WorkerConfig, route: string, body: unknown): Promise<T> {
  const rawBody = JSON.stringify(body ?? {});
  const res = await fetch(`${config.controlPlaneUrl}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...signRequest(config, rawBody),
    },
    body: rawBody,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`POST ${route} failed (${res.status}): ${errText}`);
  }
  return (await res.json()) as T;
}

async function downloadAndVerifyEx4(
  config: WorkerConfig,
  eaCode: string,
  expectedSha256: string,
  binaryFilename = 'XMT Scalper EA v3.0.ex4'
): Promise<{ path: string; expertName: string }> {
  const safeCode = sanitizeIdentifier(eaCode);
  const safeFilename = sanitizeIdentifier(binaryFilename.endsWith('.ex4') ? binaryFilename : `${binaryFilename}.ex4`);
  const res = await fetch(`${config.controlPlaneUrl}/api/worker/ex4/${safeCode}`, {
    method: 'GET',
    headers: signRequest(config, ''),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch EX4 (${res.status}): ${await res.text()}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== expectedSha256 || (eaCode === 'XMT_SCALPER_V3' && sha !== EXPECTED_XMT_SHA256)) {
    throw new Error(`EX4 checksum verification failed: got ${sha}`);
  }

  const expertsDir = resolveConfinedPath(config.mt4DataDir, 'MQL4', 'Experts');
  fs.mkdirSync(expertsDir, { recursive: true });
  const targetEx4 = resolveConfinedPath(expertsDir, safeFilename);
  fs.writeFileSync(targetEx4, buf);
  return { path: targetEx4, expertName: safeFilename.replace(/\.ex4$/i, '') };
}

function writeMt4Preset(config: WorkerConfig, accountNumber: string, presetIni: string): string {
  const safeAcc = sanitizeIdentifier(accountNumber);
  const presetsDir = resolveConfinedPath(config.mt4DataDir, 'MQL4', 'Presets');
  fs.mkdirSync(presetsDir, { recursive: true });
  const presetPath = resolveConfinedPath(presetsDir, `xmt_v3_${safeAcc}.set`);
  fs.writeFileSync(presetPath, presetIni, 'utf8');
  return presetPath;
}

function writeStartupConfigIni(
  config: WorkerConfig,
  params: {
    accountNumber: string;
    serverName: string;
    symbol: string;
    timeframe: string;
    presetFile: string;
    expertsEnabled: boolean;
    expertName?: string;
  }
): string {
  const safeAcc = sanitizeIdentifier(params.accountNumber);
  const configDir = resolveConfinedPath(config.mt4DataDir, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const iniPath = resolveConfinedPath(configDir, `xmt_${safeAcc}.ini`);
  const iniContent = [
    '[Common]',
    `Login=${params.accountNumber}`,
    `Server=${params.serverName}`,
    'KeepPrivate=1',
    '[Experts]',
    `Enabled=${params.expertsEnabled ? 1 : 0}`,
    'AllowLiveTrading=1',
    'AllowDllImport=0',
    '[StartUp]',
    `Expert=${params.expertName || 'XMT Scalper EA v3.0'}`,
    `ExpertParameters=${path.basename(params.presetFile)}`,
    `Symbol=${params.symbol}`,
    `Period=${params.timeframe}`,
  ].join('\r\n');
  fs.writeFileSync(iniPath, iniContent + '\r\n', 'utf8');
  return iniPath;
}

async function downloadAndVerifyEx5(
  config: WorkerConfig,
  eaCode: string,
  expectedSha256: string,
  binaryFilename: string,
  accountNumber: string
): Promise<{ path: string; expertName: string }> {
  const safeCode = sanitizeIdentifier(eaCode);
  const safeAcc = sanitizeIdentifier(accountNumber);
  const safeFilename = sanitizeIdentifier(binaryFilename.endsWith('.ex5') ? binaryFilename : `${binaryFilename}.ex5`);
  const res = await fetch(`${config.controlPlaneUrl}/api/worker/ex5/${safeCode}`, {
    method: 'GET',
    headers: signRequest(config, ''),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch MT5 EX5 binary (${res.status}): ${await res.text()}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (expectedSha256 && sha !== expectedSha256) {
    throw new Error(`EX5 checksum verification failed: got ${sha}`);
  }
  const expertsDir = resolveConfinedPath(config.mt5DataDir, `terminal_${safeAcc}`, 'MQL5', 'Experts');
  fs.mkdirSync(expertsDir, { recursive: true });
  const targetEx5 = resolveConfinedPath(expertsDir, safeFilename);
  fs.writeFileSync(targetEx5, buf);
  return { path: targetEx5, expertName: safeFilename.replace(/\.ex5$/i, '') };
}

async function downloadAndVerifyMq5(
  config: WorkerConfig,
  eaCode: string,
  accountNumber: string
): Promise<string> {
  const safeCode = sanitizeIdentifier(eaCode);
  const safeAcc = sanitizeIdentifier(accountNumber);
  const res = await fetch(`${config.controlPlaneUrl}/api/worker/mq5/${safeCode}`, {
    method: 'GET',
    headers: signRequest(config, ''),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch MT5 MQL5 EA source (${res.status}): ${await res.text()}`);
  }
  const sourceText = await res.text();
  const expertsDir = resolveConfinedPath(config.mt5DataDir, `terminal_${safeAcc}`, 'MQL5', 'Experts');
  fs.mkdirSync(expertsDir, { recursive: true });
  const targetMq5 = resolveConfinedPath(expertsDir, 'XMT_Configurable_EA.mq5');
  fs.writeFileSync(targetMq5, sourceText, 'utf8');
  return targetMq5;
}

function writeMt5Preset(config: WorkerConfig, accountNumber: string, presetIni: string): string {
  const safeAcc = sanitizeIdentifier(accountNumber);
  const presetsDir = resolveConfinedPath(config.mt5DataDir, `terminal_${safeAcc}`, 'MQL5', 'Presets');
  fs.mkdirSync(presetsDir, { recursive: true });
  const presetPath = resolveConfinedPath(presetsDir, `xmt_mt5_${safeAcc}.set`);
  fs.writeFileSync(presetPath, presetIni, 'utf8');
  return presetPath;
}

function writeMt5StartupIni(
  config: WorkerConfig,
  params: {
    accountNumber: string;
    serverName: string;
    symbol: string;
    timeframe: string;
    presetFile: string;
    expertsEnabled: boolean;
    expertName?: string;
  }
): { iniPath: string; portableDir: string } {
  const safeAcc = sanitizeIdentifier(params.accountNumber);
  const portableDir = resolveConfinedPath(config.mt5DataDir, `terminal_${safeAcc}`);
  const configDir = resolveConfinedPath(portableDir, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const iniPath = resolveConfinedPath(configDir, `xmt_mt5_${safeAcc}.ini`);
  const iniContent = [
    '[Common]',
    `Login=${params.accountNumber}`,
    `Server=${params.serverName}`,
    'KeepPrivate=1',
    '[Experts]',
    `Enabled=${params.expertsEnabled ? 1 : 0}`,
    'AllowLiveTrading=1',
    'AllowDllImport=0',
    'AllowWebRequest=1',
    '[StartUp]',
    `Expert=${params.expertName || 'XMT_Configurable_EA'}`,
    `ExpertParameters=${path.basename(params.presetFile)}`,
    `Symbol=${params.symbol}`,
    `Period=${params.timeframe}`,
  ].join('\r\n');
  fs.writeFileSync(iniPath, iniContent + '\r\n', 'utf8');
  return { iniPath, portableDir };
}

class Mt4VpsWorker {
  private terminals = new Map<string, ActiveTerminalProcess>();
  private running = true;

  constructor(private readonly config: WorkerConfig) {}

  async start(): Promise<void> {
    fs.mkdirSync(resolveConfinedPath(this.config.mt4DataDir, '.locks'), { recursive: true });
    await this.register();

    console.log(
      `[Worker ${this.config.workerId}] Registered with ${this.config.controlPlaneUrl}. Polling every ${this.config.heartbeatIntervalMs}ms.`
    );

    while (this.running) {
      try {
        await this.tick();
      } catch (err: any) {
        console.error(`[Worker ${this.config.workerId}] Heartbeat error:`, err?.message || err);
      }
      await new Promise((resolve) => setTimeout(resolve, this.config.heartbeatIntervalMs));
    }
  }

  stop(): void {
    this.running = false;
    for (const proc of this.terminals.values()) {
      proc.desiredActive = false;
      try {
        proc.process.kill();
      } catch {
        // ignore
      }
      if (fs.existsSync(proc.lockFile)) {
        fs.unlinkSync(proc.lockFile);
      }
    }
    this.terminals.clear();
  }

  private async register(): Promise<void> {
    await signedPost(this.config, '/api/worker/register', {
      hostname: os.hostname(),
      region: this.config.workerRegion,
      mt4TerminalPath: this.config.mt4TerminalPath,
      mt4DataDir: this.config.mt4DataDir,
      osVersion: `${os.platform()} ${os.release()}`,
      activeTerminals: this.terminals.size,
      capabilities: {
        ex4Sha256Expected: EXPECTED_XMT_SHA256,
        mt4BinaryExists: fs.existsSync(this.config.mt4TerminalPath),
        mt5TerminalPath: this.config.mt5TerminalPath,
        mt5BinaryExists: fs.existsSync(this.config.mt5TerminalPath),
      },
    });
  }

  private async tick(): Promise<void> {
    const anyBinaryExists =
      fs.existsSync(this.config.mt4TerminalPath) || fs.existsSync(this.config.mt5TerminalPath);
    const hb = await signedPost<{
      workerId: string;
      pendingCommands: PendingCommand[];
      assignments: HeartbeatAssignment[];
    }>(this.config, '/api/worker/heartbeat', {
      hostname: os.hostname(),
      activeTerminals: this.terminals.size,
      status: anyBinaryExists ? 'online' : 'degraded',
      capabilities: {
        mt4BinaryExists: fs.existsSync(this.config.mt4TerminalPath),
        mt5BinaryExists: fs.existsSync(this.config.mt5TerminalPath),
      },
    });

    for (const cmd of hb.pendingCommands) {
      await this.executeCommand(cmd);
    }

    // Reconcile bridge output files if present for active terminals
    for (const assignment of hb.assignments) {
      await this.syncBridgeSnapshot(assignment);
    }
  }

  private async executeCommand(cmd: PendingCommand): Promise<void> {
    const p = cmd.payload || {};
    const accountNumber = String(p.accountNumber || '');
    const deploymentId = p.deploymentId ? String(p.deploymentId) : undefined;

    const isMt5 = p.platform === 'mt5' || String(p.eaCode || '').includes('MT5');

    try {
      if (cmd.commandType === 'deploy' || cmd.commandType === 'activate' || cmd.commandType === 'resume') {
        if (isMt5) {
          const isEx5Binary =
            p.binaryFormat === 'ex5' ||
            String(p.binaryFilename || '').toLowerCase().endsWith('.ex5');
          const artifact = isEx5Binary
            ? await downloadAndVerifyEx5(
                this.config,
                String(p.eaCode || ''),
                String(p.expectedSha256 || ''),
                String(p.binaryFilename || 'CustomEA.ex5'),
                accountNumber
              )
            : {
                path: await downloadAndVerifyMq5(
                  this.config,
                  String(p.eaCode || 'XMT_CONFIGURABLE_MT5'),
                  accountNumber
                ),
                expertName: 'XMT_Configurable_EA',
              };
          const presetFile = writeMt5Preset(this.config, accountNumber, String(p.presetIni || ''));
          const { iniPath, portableDir } = writeMt5StartupIni(this.config, {
            accountNumber,
            serverName: String(p.serverName || ''),
            symbol: String(p.symbol || 'EURUSD'),
            timeframe: String(p.timeframe || 'M5'),
            presetFile,
            expertsEnabled: cmd.commandType !== 'deploy',
            expertName: artifact.expertName,
          });

          let pid: number | null = null;
          if (cmd.commandType !== 'deploy') {
            if (!fs.existsSync(this.config.mt5TerminalPath)) {
              throw new Error(
                `MT5 terminal executable not found at ${this.config.mt5TerminalPath}. Install MetaTrader 5 on this Windows VPS before activating.`
              );
            }
            pid = this.ensureTerminalProcess({
              accountNumber,
              brokerAccountId: cmd.brokerAccountId,
              assignmentId: cmd.assignmentId,
              iniPath,
              symbol: String(p.symbol || 'EURUSD'),
              timeframe: String(p.timeframe || 'M5'),
              terminalPath: this.config.mt5TerminalPath,
              cwdDir: portableDir,
            });
          }

          await signedPost(this.config, '/api/worker/command-ack', {
            commandId: cmd.id,
            deploymentId,
            assignmentId: cmd.assignmentId,
            status: 'acknowledged',
            terminalConfirmed: cmd.commandType !== 'deploy' && pid !== null,
            ackMessage:
              cmd.commandType === 'deploy'
                ? `Installed MT5 EA (${artifact.expertName}) at ${artifact.path} with preset ${presetFile}`
                : `MT5 /portable PID ${pid} active with ${artifact.expertName} (${p.symbol} ${p.timeframe})`,
            confirmationDetails: { eaPath: artifact.path, expertName: artifact.expertName, presetFile, iniPath, portableDir, pid },
          });
          return;
        }

        const ex4Artifact = await downloadAndVerifyEx4(
          this.config,
          String(p.eaCode || 'XMT_SCALPER_V3'),
          String(p.expectedSha256 || EXPECTED_XMT_SHA256),
          String(p.binaryFilename || 'XMT Scalper EA v3.0.ex4')
        );
        const presetFile = writeMt4Preset(this.config, accountNumber, String(p.presetIni || ''));
        const iniPath = writeStartupConfigIni(this.config, {
          accountNumber,
          serverName: String(p.serverName || ''),
          symbol: String(p.symbol || 'EURUSD'),
          timeframe: String(p.timeframe || 'M1'),
          presetFile,
          expertsEnabled: cmd.commandType !== 'deploy',
          expertName: ex4Artifact.expertName,
        });

        let pid: number | null = null;
        if (cmd.commandType !== 'deploy') {
          if (!fs.existsSync(this.config.mt4TerminalPath)) {
            throw new Error(
              `MT4 terminal executable not found at ${this.config.mt4TerminalPath}. Install MetaTrader 4 on this Windows VPS before activating.`
            );
          }
          pid = this.ensureTerminalProcess({
            accountNumber,
            brokerAccountId: cmd.brokerAccountId,
            assignmentId: cmd.assignmentId,
            iniPath,
            symbol: String(p.symbol || 'EURUSD'),
            timeframe: String(p.timeframe || 'M1'),
          });
        }

        await signedPost(this.config, '/api/worker/command-ack', {
          commandId: cmd.id,
          deploymentId,
          assignmentId: cmd.assignmentId,
          status: 'acknowledged',
          terminalConfirmed: cmd.commandType !== 'deploy' && pid !== null,
          ackMessage:
            cmd.commandType === 'deploy'
              ? `Verified & installed EX4 binary at ${ex4Artifact.path} with preset ${presetFile}`
              : `MT4 terminal PID ${pid} active with ${ex4Artifact.expertName} (${p.symbol} ${p.timeframe})`,
          confirmationDetails: { ex4Path: ex4Artifact.path, expertName: ex4Artifact.expertName, presetFile, iniPath, pid },
        });
        return;
      }

      if (cmd.commandType === 'configure') {
        const presetFile = isMt5
          ? writeMt5Preset(this.config, accountNumber, String(p.presetIni || ''))
          : writeMt4Preset(this.config, accountNumber, String(p.presetIni || ''));
        await signedPost(this.config, '/api/worker/command-ack', {
          commandId: cmd.id,
          assignmentId: cmd.assignmentId,
          status: 'acknowledged',
          terminalConfirmed: true,
          ackMessage: `Updated .set preset v${p.version ?? 1} at ${presetFile}`,
          confirmationDetails: { presetFile },
        });
        return;
      }

      if (cmd.commandType === 'pause' || cmd.commandType === 'revoke' || cmd.commandType === 'emergency_stop') {
        this.stopTerminalProcess(cmd.brokerAccountId);
        await signedPost(this.config, '/api/worker/command-ack', {
          commandId: cmd.id,
          assignmentId: cmd.assignmentId,
          status: 'acknowledged',
          terminalConfirmed: false,
          ackMessage: `Stopped MT4 EA process for account #${accountNumber} (${cmd.commandType})`,
          confirmationDetails: { stoppedAt: new Date().toISOString() },
        });
      }
    } catch (err: any) {
      await signedPost(this.config, '/api/worker/command-ack', {
        commandId: cmd.id,
        deploymentId,
        assignmentId: cmd.assignmentId,
        status: 'failed',
        terminalConfirmed: false,
        ackMessage: err?.message || 'Worker failed executing command',
        confirmationDetails: { error: err?.message || String(err) },
      });
    }
  }

  private ensureTerminalProcess(params: {
    accountNumber: string;
    brokerAccountId: string;
    assignmentId: string;
    iniPath: string;
    symbol: string;
    timeframe: string;
    terminalPath?: string;
    cwdDir?: string;
  }): number {
    const existing = this.terminals.get(params.brokerAccountId);
    if (existing && existing.process.exitCode === null && !existing.process.killed) {
      return existing.process.pid ?? 0;
    }

    const lockFile = resolveConfinedPath(
      this.config.mt4DataDir,
      '.locks',
      `xmt_${sanitizeIdentifier(params.accountNumber)}.lock`
    );

    // Prevent duplicate MT4/MT5 execution lock conflicts
    if (fs.existsSync(lockFile)) {
      const oldPid = Number(fs.readFileSync(lockFile, 'utf8').trim());
      if (Number.isFinite(oldPid) && oldPid > 0) {
        try {
          process.kill(oldPid, 0);
          return oldPid;
        } catch {
          // Stale lockfile from crashed process — safe to reclaim
          fs.unlinkSync(lockFile);
        }
      }
    }

    const executable = params.terminalPath || this.config.mt4TerminalPath;
    const args = [`/config:${params.iniPath}`, '/portable'];
    const child = spawn(executable, args, {
      cwd: params.cwdDir || path.dirname(executable),
      stdio: 'ignore',
      detached: false,
    });

    const entry: ActiveTerminalProcess = {
      accountNumber: params.accountNumber,
      brokerAccountId: params.brokerAccountId,
      assignmentId: params.assignmentId,
      process: child,
      desiredActive: true,
      symbol: params.symbol,
      timeframe: params.timeframe,
      startedAt: new Date().toISOString(),
      lockFile,
    };

    if (child.pid) {
      fs.writeFileSync(lockFile, String(child.pid), 'utf8');
    }

    this.terminals.set(params.brokerAccountId, entry);

    child.on('exit', (code: number | null) => {
      if (fs.existsSync(lockFile)) {
        fs.unlinkSync(lockFile);
      }
      this.terminals.delete(params.brokerAccountId);
      if (entry.desiredActive && this.running) {
        console.warn(`[Worker] MT4 terminal exited (code ${code}) for #${params.accountNumber}; scheduling restart.`);
        void signedPost(this.config, '/api/worker/logs', {
          assignmentId: params.assignmentId,
          brokerAccountId: params.brokerAccountId,
          level: 'warn',
          eventType: 'mt4_process_restart',
          message: `MT4 terminal exited unexpectedly (code ${code}); auto-restarting isolated session.`,
          details: { exitCode: code },
        }).catch(() => undefined);

        setTimeout(() => {
          if (entry.desiredActive && this.running) {
            try {
              this.ensureTerminalProcess(params);
            } catch (e) {
              console.error('[Worker] Failed restarting MT4:', e);
            }
          }
        }, 3000);
      }
    });

    return child.pid ?? 0;
  }

  private stopTerminalProcess(brokerAccountId: string): void {
    const entry = this.terminals.get(brokerAccountId);
    if (!entry) return;
    entry.desiredActive = false;
    try {
      entry.process.kill();
    } catch {
      // ignore
    }
    if (fs.existsSync(entry.lockFile)) {
      fs.unlinkSync(entry.lockFile);
    }
    this.terminals.delete(brokerAccountId);
  }

  private async syncBridgeSnapshot(assignment: HeartbeatAssignment): Promise<void> {
    if (!assignment.accountNumber) return;
    const bridgePath = resolveConfinedPath(
      this.config.mt4DataDir,
      'MQL4',
      'Files',
      `xmt_bridge_${sanitizeIdentifier(assignment.accountNumber)}.json`
    );
    if (!fs.existsSync(bridgePath)) return;
    try {
      const raw = fs.readFileSync(bridgePath, 'utf8');
      const snapshot = JSON.parse(raw) as {
        balance?: number;
        equity?: number;
        margin?: number;
        freeMargin?: number;
        positions?: any[];
        closedDeals?: any[];
      };
      if (typeof snapshot.balance !== 'number' || typeof snapshot.equity !== 'number') return;

      await signedPost(this.config, '/api/worker/sync', {
        brokerAccountId: assignment.brokerAccountId,
        balance: snapshot.balance,
        equity: snapshot.equity,
        margin: snapshot.margin ?? 0,
        freeMargin: snapshot.freeMargin ?? snapshot.equity,
        connectionStatus: 'connected',
        positions: Array.isArray(snapshot.positions) ? snapshot.positions : [],
        closedDeals: Array.isArray(snapshot.closedDeals) ? snapshot.closedDeals : [],
      });
    } catch {
      // Ignore transient partial file writes during MT4 MQL4 flush
    }
  }
}

const config = loadConfig();
const worker = new Mt4VpsWorker(config);
process.on('SIGINT', () => {
  worker.stop();
  process.exit(0);
});
process.on('SIGTERM', () => {
  worker.stop();
  process.exit(0);
});

void worker.start();
