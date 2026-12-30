/**
 * Lightweight, bounded in-memory runtime resource metrics.
 * Zero database writes, zero external telemetry calls, zero secret values.
 */

export interface ResourceMetricsSnapshot {
  uptimeSeconds: number;
  apiCalls: number;
  responseBytes: number;
  cacheHits: number;
  cacheMisses: number;
  reconnectAttempts: {
    derivWs: number;
    brokerRequests: number;
  };
  startedAt: string;
}

class RuntimeMetrics {
  private startedAtMs = Date.now();
  private startedAtIso = new Date(this.startedAtMs).toISOString();
  private apiCalls = 0;
  private responseBytes = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private derivWsReconnects = 0;
  private brokerRetries = 0;

  public recordApiCall(bytes = 0): void {
    this.apiCalls += 1;
    if (Number.isFinite(bytes) && bytes > 0) {
      this.responseBytes += Math.floor(bytes);
    }
  }

  public recordResponseBytes(bytes: number): void {
    if (Number.isFinite(bytes) && bytes > 0) {
      this.responseBytes += Math.floor(bytes);
    }
  }

  public recordCacheHit(): void {
    this.cacheHits += 1;
  }

  public recordCacheMiss(): void {
    this.cacheMisses += 1;
  }

  public recordDerivWsReconnect(): void {
    this.derivWsReconnects += 1;
  }

  public recordBrokerRetry(): void {
    this.brokerRetries += 1;
  }

  public getSnapshot(): ResourceMetricsSnapshot {
    return {
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000)),
      apiCalls: this.apiCalls,
      responseBytes: this.responseBytes,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      reconnectAttempts: {
        derivWs: this.derivWsReconnects,
        brokerRequests: this.brokerRetries,
      },
      startedAt: this.startedAtIso,
    };
  }

  public resetForTest(): void {
    this.apiCalls = 0;
    this.responseBytes = 0;
    this.cacheHits = 0;
    this.cacheMisses = 0;
    this.derivWsReconnects = 0;
    this.brokerRetries = 0;
  }
}

export const runtimeMetrics = new RuntimeMetrics();
