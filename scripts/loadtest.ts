import { WebSocket } from 'ws';

interface Args {
  url: string;
  matchId: string;
  clients: number;
  durationSec: number;
  reconnectCount: number;
  offlineSec: number;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const get = (flag: string, fallback: string): string => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1]! : fallback;
  };
  return {
    url: get('--url', 'ws://localhost:8080'),
    matchId: get('--matchId', 'demo'),
    clients: Number.parseInt(get('--clients', '50'), 10),
    durationSec: Number.parseInt(get('--duration', '20'), 10),
    reconnectCount: Number.parseInt(get('--reconnect', '10'), 10),
    offlineSec: Number.parseInt(get('--offline', '10'), 10),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

interface ClientState {
  id: number;
  ws: WebSocket | null;
  clockOffsetMs: number;
  seqs: number[];
  lastSeq: number;
  missed: number;
  duplicates: number;
  replaySeqs: number[];
  replaying: boolean;
  connected: boolean;
}

async function connectClient(
  baseUrl: string,
  matchId: string,
  client: ClientState,
  since: number | null,
  onBall: (clientId: number, seq: number, serverTsMs: number, recvMs: number) => void,
): Promise<void> {
  const qs = new URLSearchParams({ matchId });
  if (since !== null) qs.set('since', String(since));
  const wsUrl = `${baseUrl.replace(/\/$/, '')}/ws?${qs.toString()}`;

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    client.ws = ws;
    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Client ${client.id} timed out connecting`));
    }, 10_000);

    ws.once('open', () => {
      clearTimeout(timeout);
      client.connected = true;
      resolve();
    });
    ws.once('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    ws.on('message', (data) => {
      const recvMs = Date.now();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'hello' && typeof msg.serverTime === 'string') {
        const serverMs = Date.parse(msg.serverTime);
        client.clockOffsetMs = serverMs - recvMs;
        return;
      }

      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        const seq = msg.seq;
        if (client.replaying) {
          client.replaySeqs.push(seq);
        }
        if (client.lastSeq > 0) {
          if (seq <= client.lastSeq) {
            client.duplicates += 1;
            return;
          }
          if (seq > client.lastSeq + 1 && !client.replaying) {
            client.missed += seq - client.lastSeq - 1;
          }
        }
        client.lastSeq = seq;
        client.seqs.push(seq);

        const serverTsMs = typeof msg.ts === 'string' ? Date.parse(msg.ts) : recvMs + client.clockOffsetMs;
        onBall(client.id, seq, serverTsMs, recvMs);
      }
    });

    ws.on('close', () => {
      client.connected = false;
    });
  });
}

async function main() {
  const opts = parseArgs();
  console.log(
    `Loadtest: ${opts.clients} clients -> ${opts.url}/ws?matchId=${opts.matchId} for ${opts.durationSec}s (then reconnect ${opts.reconnectCount} after ${opts.offlineSec}s offline)`,
  );

  const clients: ClientState[] = Array.from({ length: opts.clients }, (_, i) => ({
    id: i,
    ws: null,
    clockOffsetMs: 0,
    seqs: [],
    lastSeq: 0,
    missed: 0,
    duplicates: 0,
    replaySeqs: [],
    replaying: false,
    connected: false,
  }));

  const ballReceipts = new Map<number, number[]>();
  const latencies: number[] = [];

  const onBall = (_clientId: number, seq: number, serverTsMs: number, recvMs: number) => {
    const c = clients[_clientId]!;
    if (!c.replaying) {
      const estServerNow = recvMs + c.clockOffsetMs;
      latencies.push(Math.max(0, estServerNow - serverTsMs));
    }
    let arr = ballReceipts.get(seq);
    if (!arr) {
      arr = [];
      ballReceipts.set(seq, arr);
    }
    arr.push(recvMs);
  };

  // Connect all clients in parallel batches to avoid spiking OS socket queue.
  const batchSize = 50;
  for (let i = 0; i < clients.length; i += batchSize) {
    const batch = clients.slice(i, i + batchSize);
    await Promise.all(batch.map((c) => connectClient(opts.url, opts.matchId, c, null, onBall)));
  }
  console.log(`All ${clients.length} clients connected.`);

  await new Promise((r) => setTimeout(r, opts.durationSec * 1000));

  // Compute delivery spread across balls received by ALL clients during steady state.
  const spreads: number[] = [];
  for (const [, times] of ballReceipts.entries()) {
    if (times.length === opts.clients) {
      const min = Math.min(...times);
      const max = Math.max(...times);
      spreads.push(max - min);
    }
  }

  spreads.sort((a, b) => a - b);
  latencies.sort((a, b) => a - b);

  // Disconnect subset for offlineSec and reconnect with since=lastSeq.
  const subsetCount = Math.min(opts.reconnectCount, clients.length);
  const subset = clients.slice(0, subsetCount);
  const savedSeqs = new Map<number, number>();
  for (const c of subset) {
    c.ws?.removeAllListeners('message');
    savedSeqs.set(c.id, c.lastSeq);
    c.ws?.terminate();
  }
  console.log(`Disconnected ${subsetCount} clients for ${opts.offlineSec}s to test replay...`);
  await new Promise((r) => setTimeout(r, opts.offlineSec * 1000));

  for (const c of subset) {
    const since = savedSeqs.get(c.id) ?? 0;
    c.replaying = true;
    c.replaySeqs = [];
    await connectClient(opts.url, opts.matchId, c, since, onBall);
  }

  // Wait for at least 2 live balls to arrive after reconnect.
  await new Promise((r) => setTimeout(r, 6500));

  let replayFailures = 0;
  for (const c of subset) {
    const since = savedSeqs.get(c.id) ?? 0;
    if (c.replaySeqs.length === 0) {
      replayFailures += 1;
      continue;
    }
    if (c.replaySeqs[0] !== since + 1) {
      replayFailures += 1;
      continue;
    }
    for (let i = 1; i < c.replaySeqs.length; i++) {
      if (c.replaySeqs[i] !== c.replaySeqs[i - 1]! + 1) {
        replayFailures += 1;
        break;
      }
    }
  }

  const totalMissed = clients.reduce((sum, c) => sum + c.missed, 0);
  const totalDuplicates = clients.reduce((sum, c) => sum + c.duplicates, 0);

  for (const c of clients) c.ws?.close();

  const maxSpread = spreads[spreads.length - 1] ?? 0;
  latencies.sort((a, b) => a - b);
  const maxLatency = latencies[latencies.length - 1] ?? 0;

  console.log('--- Results ---');
  console.log(`Clients: ${opts.clients}`);
  console.log(`Full-fanout balls measured: ${spreads.length}`);
  console.log(
    `Spread (first->last client): p50=${percentile(spreads, 50)}ms p95=${percentile(spreads, 95)}ms max=${maxSpread}ms`,
  );
  console.log(
    `Latency (server ts->receipt): p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms max=${maxLatency}ms`,
  );
  console.log(`Missed seqs: ${totalMissed}, Duplicates: ${totalDuplicates}`);
  console.log(`Reconnect replay failures: ${replayFailures}/${subsetCount}`);

  const passed =
    spreads.length >= 1 &&
    maxSpread < 1000 &&
    totalMissed === 0 &&
    totalDuplicates === 0 &&
    replayFailures === 0;

  console.log(passed ? 'PASS' : 'FAIL');
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error('Loadtest error:', err);
  process.exit(1);
});
