import type {
  LiveExternalMatch,
  LiveExternalMatchDetail,
  LiveScoreTick,
  LiveScoresResponse,
} from '@krikbuzz/shared';

const CRICINFO_RSS_URL = 'https://static.cricinfo.com/rss/livescores.xml';
const CACHE_TTL_MS = 30_000;
const FETCH_TIMEOUT_MS = 6_000;
const MAX_TIMELINE_TICKS = 40;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = re.exec(block);
  if (!match?.[1]) return '';
  const raw = match[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1');
  return decodeXmlEntities(raw);
}

function parseTeamSide(side: string): { team: string; score: string | null; batting: boolean } {
  const cleaned = side.replace(/\s+/g, ' ').trim();
  const batting = /\*\s*$/.test(cleaned);
  const withoutStar = cleaned.replace(/\*\s*$/, '').trim();
  // Match trailing score like "81/3", "247/10 & 12/0", "8", "159/5"
  const scoreMatch = /^(.*?)\s+(\d+(?:\/\d+)?(?:\s*&\s*\d+(?:\/\d+)?)?)$/.exec(withoutStar);
  if (scoreMatch?.[1] && scoreMatch[2]) {
    return {
      team: scoreMatch[1].trim(),
      score: scoreMatch[2].trim(),
      batting,
    };
  }
  return {
    team: withoutStar,
    score: null,
    batting,
  };
}

export function parseCricinfoRss(xml: string): LiveScoresResponse {
  const pubDateRaw = extractTag(xml, 'pubDate');
  const parsedDate = pubDateRaw ? new Date(pubDateRaw) : new Date();
  const updatedAt = Number.isNaN(parsedDate.getTime())
    ? new Date().toISOString()
    : parsedDate.toISOString();

  const matches: LiveExternalMatch[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let itemMatch: RegExpExecArray | null;

  while ((itemMatch = itemRe.exec(xml)) !== null) {
    const block = itemMatch[1] ?? '';
    const rawTitle = extractTag(block, 'title').replace(/\s+/g, ' ').trim();
    const rawLink = extractTag(block, 'link').trim();
    if (!rawTitle) continue;

    const idMatch = /\/match\/(\d+)\.html/i.exec(rawLink);
    const id = idMatch?.[1] ?? `rss-${matches.length + 1}`;
    const url = rawLink
      ? rawLink.replace(/^http:\/\/www\.cricinfo\.com/i, 'https://www.espncricinfo.com')
      : `https://www.espncricinfo.com/ci/engine/match/${id}.html`;

    const parts = rawTitle.split(/\s+v\s+/i);
    const left = parseTeamSide(parts[0] ?? rawTitle);
    const right = parseTeamSide(parts[1] ?? '');
    const isLive = Boolean(left.score || right.score || left.batting || right.batting);

    matches.push({
      id,
      rawTitle,
      teamA: left.team || rawTitle,
      teamAScore: left.score,
      teamABatting: left.batting,
      teamB: right.team || 'TBC',
      teamBScore: right.score,
      teamBBatting: right.batting,
      status: isLive ? 'live' : 'upcoming',
      url,
      source: 'ESPNcricinfo',
    });
  }

  // Sort active live matches ahead of scheduled/unstarted fixtures.
  matches.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'live' ? -1 : 1;
    const aActive = a.teamABatting || a.teamBBatting ? 1 : 0;
    const bActive = b.teamABatting || b.teamBBatting ? 1 : 0;
    return bActive - aActive;
  });

  return {
    source: 'ESPNcricinfo Live RSS',
    updatedAt,
    stale: false,
    matches,
  };
}

export function parseRunsWickets(score: string | null): { runs: number; wickets: number } | null {
  if (!score) return null;
  // Use the latest innings segment when multi-innings (e.g. "247/10 & 12/0")
  const parts = score.split('&').map((p) => p.trim());
  const latest = parts.at(-1) ?? score;
  const match = /^(\d+)(?:\/(\d+))?$/.exec(latest);
  if (!match?.[1]) return null;
  return {
    runs: Number.parseInt(match[1], 10),
    wickets: match[2] !== undefined ? Number.parseInt(match[2], 10) : 0,
  };
}

export function computeLiveMatchInsights(match: LiveExternalMatch): {
  summary: string;
  wicketsInHand: number | null;
  leadOrTrail: string | null;
} {
  const a = parseRunsWickets(match.teamAScore);
  const b = parseRunsWickets(match.teamBScore);

  if (match.status === 'upcoming' || (!a && !b)) {
    return {
      summary: `${match.teamA} vs ${match.teamB} is scheduled. Score updates will appear as soon as play begins.`,
      wicketsInHand: null,
      leadOrTrail: null,
    };
  }

  const battingSide = match.teamABatting
    ? { team: match.teamA, score: match.teamAScore, parsed: a, opp: match.teamB, oppParsed: b }
    : match.teamBBatting
      ? { team: match.teamB, score: match.teamBScore, parsed: b, opp: match.teamA, oppParsed: a }
      : a && b
        ? { team: match.teamB, score: match.teamBScore, parsed: b, opp: match.teamA, oppParsed: a }
        : { team: match.teamA, score: match.teamAScore, parsed: a, opp: match.teamB, oppParsed: b };

  const wicketsInHand = battingSide.parsed ? Math.max(0, 10 - battingSide.parsed.wickets) : null;

  let leadOrTrail: string | null = null;
  if (battingSide.parsed && battingSide.oppParsed) {
    const diff = battingSide.parsed.runs - battingSide.oppParsed.runs;
    if (diff > 0) {
      leadOrTrail = `${battingSide.team} lead by ${diff} run${diff === 1 ? '' : 's'}`;
    } else if (diff < 0) {
      const trail = Math.abs(diff);
      leadOrTrail = `${battingSide.team} trail by ${trail} run${trail === 1 ? '' : 's'}`;
    } else {
      leadOrTrail = 'Scores level';
    }
  } else if (battingSide.parsed) {
    leadOrTrail = `First innings · ${battingSide.team} batting`;
  }

  const summaryParts = [
    `${battingSide.team} ${battingSide.score ?? ''}`.trim(),
    wicketsInHand !== null ? `${wicketsInHand} wicket${wicketsInHand === 1 ? '' : 's'} in hand` : null,
    leadOrTrail,
  ].filter(Boolean);

  return {
    summary: summaryParts.join(' · '),
    wicketsInHand,
    leadOrTrail,
  };
}

export function answerLiveMatchQuestion(
  question: string,
  detail: LiveExternalMatchDetail,
): { answer: string; grounded: boolean } {
  const q = question.toLowerCase();
  const { match, leadOrTrail, wicketsInHand, summary } = detail;

  if (/score|status|update|happening|current|now/.test(q)) {
    return {
      answer: `${match.rawTitle}. ${summary}.`,
      grounded: true,
    };
  }
  if (/batting|crease|who is batting|playing/.test(q)) {
    const batterTeam = match.teamABatting
      ? `${match.teamA} (${match.teamAScore ?? 'batting'})`
      : match.teamBBatting
        ? `${match.teamB} (${match.teamBScore ?? 'batting'})`
        : null;
    if (batterTeam) {
      return {
        answer: `${batterTeam} are currently batting in ${match.teamA} vs ${match.teamB}.`,
        grounded: true,
      };
    }
    return {
      answer: `${match.teamA} vs ${match.teamB} does not have an active batting side listed yet.`,
      grounded: true,
    };
  }
  if (/wicket|out|left|hand/.test(q)) {
    if (wicketsInHand !== null) {
      return {
        answer: `The batting side has ${wicketsInHand} wicket${wicketsInHand === 1 ? '' : 's'} in hand (${match.rawTitle}).`,
        grounded: true,
      };
    }
    return {
      answer: `No wicket count is available yet for ${match.teamA} vs ${match.teamB}.`,
      grounded: true,
    };
  }
  if (/lead|trail|need|target|ahead|behind|chase/.test(q)) {
    if (leadOrTrail) {
      return {
        answer: `${leadOrTrail} (${match.rawTitle}).`,
        grounded: true,
      };
    }
    return {
      answer: `${match.teamA} vs ${match.teamB} has not started scoring yet.`,
      grounded: true,
    };
  }
  if (/team|who|playing|versus|vs/.test(q)) {
    return {
      answer: `This live match is ${match.teamA} vs ${match.teamB}. Current status: ${match.rawTitle}.`,
      grounded: true,
    };
  }

  return {
    answer: `Live RSS feed provides scoreline updates only (${match.rawTitle}). Detailed player-by-player stats are not included in this feed.`,
    grounded: false,
  };
}

export class LiveCricketFeedService {
  private cached: { data: LiveScoresResponse; fetchedAt: number } | null = null;
  private inflight: Promise<LiveScoresResponse> | null = null;
  private readonly timelines = new Map<string, LiveScoreTick[]>();

  constructor(
    private readonly options: {
      feedUrl?: string;
      fetchImpl?: typeof fetch;
      onWarn?: (msg: string) => void;
    } = {},
  ) {}

  private recordTicks(data: LiveScoresResponse): void {
    const ts = data.updatedAt || new Date().toISOString();
    for (const m of data.matches) {
      const list = this.timelines.get(m.id) ?? [];
      const prev = list.at(-1);
      if (
        !prev ||
        prev.teamAScore !== m.teamAScore ||
        prev.teamBScore !== m.teamBScore ||
        prev.rawTitle !== m.rawTitle
      ) {
        let note = prev ? 'Score updated from live wire' : 'Live wire snapshot recorded';
        if (prev) {
          const prevA = parseRunsWickets(prev.teamAScore);
          const nextA = parseRunsWickets(m.teamAScore);
          const prevB = parseRunsWickets(prev.teamBScore);
          const nextB = parseRunsWickets(m.teamBScore);
          const dRuns =
            ((nextA?.runs ?? 0) - (prevA?.runs ?? 0)) +
            ((nextB?.runs ?? 0) - (prevB?.runs ?? 0));
          const dWkts =
            ((nextA?.wickets ?? 0) - (prevA?.wickets ?? 0)) +
            ((nextB?.wickets ?? 0) - (prevB?.wickets ?? 0));
          if (dWkts > 0) {
            note = `Wicket fell (+${dWkts} wkt${dRuns > 0 ? `, +${dRuns} runs` : ''})`;
          } else if (dRuns > 0) {
            note = `+${dRuns} run${dRuns === 1 ? '' : 's'} added`;
          }
        }
        list.push({
          ts,
          rawTitle: m.rawTitle,
          teamAScore: m.teamAScore,
          teamBScore: m.teamBScore,
          note,
        });
        if (list.length > MAX_TIMELINE_TICKS) {
          list.splice(0, list.length - MAX_TIMELINE_TICKS);
        }
        this.timelines.set(m.id, list);
      }
    }
  }

  async getLiveScores(forceRefresh = false): Promise<LiveScoresResponse> {
    const now = Date.now();
    if (!forceRefresh && this.cached && now - this.cached.fetchedAt < CACHE_TTL_MS) {
      return this.cached.data;
    }

    if (this.inflight) {
      return this.inflight;
    }

    const fetchImpl = this.options.fetchImpl ?? fetch;
    const feedUrl = this.options.feedUrl ?? CRICINFO_RSS_URL;

    this.inflight = (async () => {
      try {
        const res = await fetchImpl(feedUrl, {
          headers: {
            Accept: 'application/rss+xml, application/xml, text/xml',
            'User-Agent': 'KrikbuzzLive/1.0 (+https://github.com/KaranParmar19/KrikBuzz)',
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const xml = await res.text();
        const parsed = parseCricinfoRss(xml);
        this.recordTicks(parsed);
        this.cached = { data: parsed, fetchedAt: Date.now() };
        return parsed;
      } catch (err) {
        this.options.onWarn?.(
          `Live cricket feed fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (this.cached) {
          return { ...this.cached.data, stale: true };
        }
        return {
          source: 'ESPNcricinfo Live RSS',
          updatedAt: new Date().toISOString(),
          stale: true,
          matches: [],
        };
      } finally {
        this.inflight = null;
      }
    })();

    return this.inflight;
  }

  async getLiveMatchDetail(
    id: string,
    forceRefresh = false,
  ): Promise<LiveExternalMatchDetail | null> {
    const feed = await this.getLiveScores(forceRefresh);
    const match = feed.matches.find((m) => m.id === id);
    if (!match) return null;

    const insights = computeLiveMatchInsights(match);
    const timeline = [...(this.timelines.get(match.id) ?? [])].reverse();
    const otherLive = feed.matches.filter((m) => m.id !== match.id).slice(0, 8);

    return {
      match,
      chatMatchId: `live-${match.id}`,
      updatedAt: feed.updatedAt,
      stale: feed.stale,
      summary: insights.summary,
      wicketsInHand: insights.wicketsInHand,
      leadOrTrail: insights.leadOrTrail,
      timeline,
      otherLive,
    };
  }
}
