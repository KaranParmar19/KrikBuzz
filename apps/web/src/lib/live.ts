import type { WsServerMessage } from '@krikbuzz/shared';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

function resolveWsBase(): string {
  const explicit = import.meta.env.VITE_WS_URL as string | undefined;
  if (explicit && explicit.trim()) return explicit.replace(/\/$/, '');
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

export interface LiveConnectionCallbacks {
  onStatus: (status: ConnectionStatus) => void;
  onMessage: (msg: WsServerMessage) => void;
  getLastSeq: () => number;
  getToken: () => string | null;
}

/**
 * Reconnecting WebSocket client with gap detection, exponential backoff with jitter,
 * and automatic resume on `online` and `visibilitychange`.
 */
export class LiveConnection {
  private ws: WebSocket | null = null;
  private retryAttempt = 0;
  private retryTimer: number | null = null;
  private disposed = false;

  constructor(
    private readonly matchId: string,
    private readonly callbacks: LiveConnectionCallbacks,
  ) {}

  start(): void {
    this.disposed = false;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.connect(false);
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  reconnectNow(): void {
    if (this.disposed) return;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.connect(true);
  }

  private handleOnline = () => {
    if (!this.disposed) {
      this.retryAttempt = 0;
      this.reconnectNow();
    }
  };

  private handleOffline = () => {
    this.callbacks.onStatus('offline');
  };

  private handleVisibility = () => {
    if (document.visibilityState === 'visible' && !this.disposed) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.retryAttempt = 0;
        this.reconnectNow();
      }
    }
  };

  private connect(isReconnect: boolean): void {
    if (this.disposed) return;
    if (!navigator.onLine) {
      this.callbacks.onStatus('offline');
      return;
    }

    this.callbacks.onStatus(isReconnect ? 'reconnecting' : 'connecting');

    const lastSeq = this.callbacks.getLastSeq();
    const qs = new URLSearchParams({
      matchId: this.matchId,
      since: String(lastSeq),
    });
    const token = this.callbacks.getToken();
    if (token) qs.set('token', token);

    const url = `${resolveWsBase()}/ws?${qs.toString()}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.retryAttempt = 0;
      this.callbacks.onStatus('live');
    };

    ws.onmessage = (event) => {
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as WsServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'ball') {
        const currentSeq = this.callbacks.getLastSeq();
        if (currentSeq > 0 && msg.seq > currentSeq + 1) {
          // Gap detected: reconnect with since=currentSeq to backfill cleanly.
          this.reconnectNow();
          return;
        }
      }
      this.callbacks.onMessage(msg);
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.disposed) return;
      if (!navigator.onLine) {
        this.callbacks.onStatus('offline');
        return;
      }
      this.callbacks.onStatus('reconnecting');
      const base = Math.min(15_000, 500 * Math.pow(1.8, this.retryAttempt));
      const jitter = Math.random() * 400;
      this.retryAttempt += 1;
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        this.connect(true);
      }, base + jitter);
    };

    ws.onerror = () => {
      // Close handler schedules the retry.
    };
  }
}
