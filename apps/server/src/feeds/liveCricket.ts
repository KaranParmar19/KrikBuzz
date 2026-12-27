import type {
  LiveBatterRow,
  LiveBowlerRow,
  LiveCommentaryBall,
  LiveExternalMatch,
  LiveExternalMatchDetail,
  LiveMatchCategory,
  LivePartnershipRow,
  LiveScoreTick,
  LiveScoresResponse,
} from '@krikbuzz/shared';
import type { LlmClient } from '../ai/llm.js';

const CRICINFO_RSS_URL = 'https://static.cricinfo.com/rss/livescores.xml';
const ESPN_HEADER_URL = 'https://site.web.api.espn.com/apis/v2/scoreboard/header?sport=cricket';
const ESPN_SUMMARY_BASE = 'https://site.api.espn.com/apis/site/v2/sports/cricket';
const CACHE_TTL_MS = 30_000;
const SUMMARY_TTL_MS = 25_000;
const FETCH_TIMEOUT_MS = 7_000;
const MAX_TIMELINE_TICKS = 40;

interface EspnHeaderMeta {
  leagueId: string;
  series: string;
  matchTitle?: string;
  venue?: string;
  statusText?: string;
  summary?: string;
  longSummary?: string;
  toss?: string;
  teamA?: { name: string; code?: string; logo?: string; score?: string; overs?: string };
  teamB?: { name: string; code?: string; logo?: string; score?: string; overs?: string };
  notes: string[];
}

interface EspnSummaryData {
  battingCard: LiveBatterRow[];
  bowlingCard: LiveBowlerRow[];
  partnerships: LivePartnershipRow[];
  matchNotes: string[];
  teamAOvers?: string | null;
  teamBOvers?: string | null;
  statusText?: string;
  longSummary?: string;
  summary?: string;
  toss?: string;
  venue?: string;
  matchTitle?: string;
  series?: string;
}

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

  matches.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'live' ? -1 : 1;
    const aActive = a.teamABatting || a.teamBBatting ? 1 : 0;
    const bActive = b.teamABatting || b.teamBBatting ? 1 : 0;
    return bActive - aActive;
  });

  return {
    source: 'ESPNcricinfo Live Feed',
    updatedAt,
    stale: false,
    matches,
  };
}

export function parseRunsWickets(score: string | null): { runs: number; wickets: number } | null {
  if (!score) return null;
  const parts = score.split('&').map((p) => p.trim());
  const latest = parts.at(-1) ?? score;
  const match = /^(\d+)(?:\/(\d+))?/.exec(latest);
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
      summary: `${match.teamA} vs ${match.teamB} is scheduled.`,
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

  return {
    summary: leadOrTrail ?? `${battingSide.team} ${battingSide.score ?? ''}`.trim(),
    wicketsInHand,
    leadOrTrail,
  };
}

export function answerLiveMatchQuestion(
  question: string,
  detail: LiveExternalMatchDetail,
): { answer: string; grounded: boolean } {
  const q = question.toLowerCase();
  const {
    match,
    leadOrTrail,
    wicketsInHand,
    summary,
    currentRunRate,
    battingNow,
    bowlingNow,
    battingCard,
    bowlingCard,
    recentBalls,
    toss,
  } = detail;

  if (/last ball|latest ball|recent ball|what just happened|previous ball/.test(q) && recentBalls.length > 0) {
    const b = recentBalls[0]!;
    return {
      answer: `Over ${b.overLabel}: ${b.shortText}. ${b.text}`.trim(),
      grounded: true,
    };
  }
  if (/run rate|crr|scoring rate/.test(q) && currentRunRate) {
    return {
      answer: `The current run rate is ${currentRunRate.toFixed(2)} runs per over (${match.rawTitle}).`,
      grounded: true,
    };
  }
  if (/batter|crease|who is batting|not out/.test(q) && battingNow.length > 0) {
    const list = battingNow.map((b) => `${b.name} ${b.runs}* (${b.balls})`).join(' and ');
    return { answer: `At the crease: ${list}.`, grounded: true };
  }
  if (/bowler|bowling|best bowler/.test(q) && bowlingCard.length > 0) {
    const sorted = [...bowlingCard].sort(
      (a, b) => Number(b.wickets) - Number(a.wickets) || Number(a.runs) - Number(b.runs),
    );
    const top = sorted[0]!;
    const active = bowlingNow.map((b) => `${b.name} ${b.wickets}/${b.runs} (${b.overs})`).join(', ');
    return {
      answer: `Leading figures: ${top.name} ${top.wickets}/${top.runs} (${top.overs} ov). Active attack: ${active}.`,
      grounded: true,
    };
  }
  if (/top scorer|highest|most runs/.test(q) && battingCard.length > 0) {
    const scored = battingCard.filter((b) => b.runs !== '');
    const sorted = [...scored].sort((a, b) => Number(b.runs) - Number(a.runs));
    const top = sorted[0];
    if (top) {
      return {
        answer: `${top.name} is the top scorer in this innings with ${top.runs}${top.notOut ? '*' : ''} off ${top.balls} balls.`,
        grounded: true,
      };
    }
  }
  if (/toss/.test(q) && toss) {
    return { answer: `Toss: ${toss}.`, grounded: true };
  }
  if (/venue|where|ground|stadium/.test(q) && match.venue) {
    return { answer: `This match is being played at ${match.venue}.`, grounded: true };
  }
  if (/score|status|update|happening|current|now/.test(q)) {
    return {
      answer: `${match.rawTitle}. ${summary}.`,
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
      return { answer: `${leadOrTrail} (${match.rawTitle}).`, grounded: true };
    }
    return { answer: `${match.teamA} vs ${match.teamB} has not started scoring yet.`, grounded: true };
  }
  if (/team|who|playing|versus|vs/.test(q)) {
    return {
      answer: `${match.teamA} vs ${match.teamB}${match.series ? ` (${match.series})` : ''}. ${summary}.`,
      grounded: true,
    };
  }

  return {
    answer: `Live data shows: ${match.rawTitle} (${summary}). For open-ended AI analysis, configure GEMINI_API_KEY with LLM_PROVIDER=gemini.`,
    grounded: false,
  };
}

const LIVE_ASK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    answerable: { type: 'BOOLEAN' },
    answer: { type: 'STRING' },
  },
  required: ['answerable', 'answer'],
};

export async function askLiveMatchWithLlm(
  question: string,
  detail: LiveExternalMatchDetail,
  llm: LlmClient | null,
  model: string,
): Promise<{ answer: string; grounded: boolean }> {
  if (!llm || llm.providerName === 'fake') {
    return answerLiveMatchQuestion(question, detail);
  }

  const facts = {
    match: `${detail.match.teamA} vs ${detail.match.teamB}`,
    series: detail.match.series,
    venue: detail.match.venue,
    status: detail.match.statusText ?? detail.match.status,
    scoreA: `${detail.match.teamA} ${detail.match.teamAScore ?? 'Yet to bat'}${detail.match.teamAOvers ? ` (${detail.match.teamAOvers} ov)` : ''}`,
    scoreB: `${detail.match.teamB} ${detail.match.teamBScore ?? 'Yet to bat'}${detail.match.teamBOvers ? ` (${detail.match.teamBOvers} ov)` : ''}`,
    summary: detail.summary,
    toss: detail.toss,
    currentRunRate: detail.currentRunRate,
    battingNow: detail.battingNow,
    bowlingNow: detail.bowlingNow,
    battingCard: detail.battingCard.filter((b) => b.runs !== ''),
    bowlingCard: detail.bowlingCard,
    partnerships: detail.partnerships,
    recentBalls: detail.recentBalls.slice(0, 15).map((b) => `${b.overLabel}: ${b.shortText} - ${b.text}`),
    matchNotes: detail.matchNotes.slice(0, 8),
  };

  try {
    const res = await llm.generateJson<{ answerable: boolean; answer: string }>(
      [
        `LIVE_MATCH_JSON:${JSON.stringify(facts)}`,
        `<question>${question.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</question>`,
      ].join('\n'),
      LIVE_ASK_SCHEMA,
      {
        timeoutMs: 10000,
        model,
        systemInstruction: [
          'You are Krikbuzz Live cricket analyst answering strictly from LIVE_MATCH_JSON.',
          'Never invent numbers, player stats, predictions, or facts outside LIVE_MATCH_JSON.',
          'If LIVE_MATCH_JSON does not answer the question, return {"answerable": false, "answer": "I cannot answer that from the live match data."}.',
          'Keep answers crisp (1-3 sentences), cite exact match figures from LIVE_MATCH_JSON, and never use em dashes.',
        ].join('\n'),
      },
    );
    if (res && typeof res.answer === 'string' && res.answer.trim()) {
      return {
        answer: res.answer.replace(/—/g, ',').trim(),
        grounded: Boolean(res.answerable),
      };
    }
  } catch {
    // Fall back safely to deterministic stat lookup when LLM fails or times out.
  }

  return answerLiveMatchQuestion(question, detail);
}

function parseOversFromScore(score: string | undefined): string | null {
  if (!score) return null;
  const m = /\(([\d.]+)\s*ov\)/i.exec(score);
  return m?.[1] ?? null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseEspnHeaderPayload(payload: any): Map<string, EspnHeaderMeta> {
  const map = new Map<string, EspnHeaderMeta>();
  const leagues = payload?.sports?.[0]?.leagues;
  if (!Array.isArray(leagues)) return map;

  for (const league of leagues) {
    const leagueId = String(league?.id ?? '');
    const leagueName = String(league?.name ?? league?.shortName ?? '');
    const events = league?.events;
    if (!Array.isArray(events)) continue;

    for (const ev of events) {
      const id = String(ev?.id ?? '');
      if (!id) continue;
      const comps = Array.isArray(ev?.competitors) ? ev.competitors : [];
      const cA = comps[0];
      const cB = comps[1];
      const rawNotes = Array.isArray(ev?.notes) ? ev.notes : [];
      const tossNote = rawNotes.find((n: { type?: string }) => n?.type === 'toss')?.text;
      const matchNotes = rawNotes
        .filter((n: { type?: string; text?: string }) => n?.type === 'matchnote' && n?.text)
        .map((n: { text: string }) => n.text.replace(/\s+/g, ' ').trim());

      const statusDesc = ev?.fullStatus?.type?.description ?? ev?.summary ?? '';
      const session = ev?.fullStatus?.session ?? '';
      const statusText = [statusDesc, session].filter(Boolean).join(' · ');

      map.set(id, {
        leagueId,
        series: leagueName,
        matchTitle: ev?.title ? String(ev.title) : undefined,
        venue: ev?.location ? String(ev.location) : undefined,
        statusText: statusText || undefined,
        summary: ev?.fullStatus?.summary ? String(ev.fullStatus.summary) : undefined,
        longSummary: ev?.fullStatus?.longSummary ? String(ev.fullStatus.longSummary) : undefined,
        toss: tossNote ? String(tossNote).replace(/\s+,/g, ',') : undefined,
        teamA: cA
          ? {
              name: String(cA.displayName ?? cA.name ?? ''),
              code: cA.abbreviation ? String(cA.abbreviation) : undefined,
              logo: cA.logo ? String(cA.logo) : undefined,
              score: cA.score ? String(cA.score) : undefined,
              overs: parseOversFromScore(cA.score ? String(cA.score) : undefined) ?? undefined,
            }
          : undefined,
        teamB: cB
          ? {
              name: String(cB.displayName ?? cB.name ?? ''),
              code: cB.abbreviation ? String(cB.abbreviation) : undefined,
              logo: cB.logo ? String(cB.logo) : undefined,
              score: cB.score ? String(cB.score) : undefined,
              overs: parseOversFromScore(cB.score ? String(cB.score) : undefined) ?? undefined,
            }
          : undefined,
        notes: matchNotes,
      });
    }
  }
  return map;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseEspnSummaryPayload(payload: any): EspnSummaryData {
  const cards = Array.isArray(payload?.matchcards) ? payload.matchcards : [];
  const batCardRaw = cards.find((c: { headline?: string }) => /batting/i.test(c?.headline ?? ''));
  const bowlCardRaw = cards.find((c: { headline?: string }) => /bowling/i.test(c?.headline ?? ''));
  const partCardRaw = cards.find((c: { headline?: string }) => /partnership/i.test(c?.headline ?? ''));

  const battingCard: LiveBatterRow[] = Array.isArray(batCardRaw?.playerDetails)
    ? batCardRaw.playerDetails.map((p: Record<string, unknown>) => {
        const dismissal = String(p.dismissal ?? '').trim();
        return {
          name: String(p.playerName ?? '').trim(),
          dismissal: dismissal || 'yet to bat',
          runs: String(p.runs ?? '').trim(),
          balls: String(p.ballsFaced ?? '').trim(),
          fours: String(p.fours ?? '').trim(),
          sixes: String(p.sixes ?? '').trim(),
          notOut: dismissal.toLowerCase() === 'not out',
        };
      })
    : [];

  const bowlingCard: LiveBowlerRow[] = Array.isArray(bowlCardRaw?.playerDetails)
    ? bowlCardRaw.playerDetails.map((p: Record<string, unknown>) => ({
        name: String(p.playerName ?? '').trim(),
        overs: String(p.overs ?? '0.0').trim(),
        maidens: String(p.maidens ?? '0').trim(),
        runs: String(p.conceded ?? '0').trim(),
        wickets: String(p.wickets ?? '0').trim(),
        economy: String(p.economyRate ?? '0.00').trim(),
      }))
    : [];

  const partnerships: LivePartnershipRow[] = Array.isArray(partCardRaw?.playerDetails)
    ? partCardRaw.playerDetails.map((p: Record<string, unknown>) => ({
        wicket: String(p.partnershipWicketName ?? '').trim(),
        runs: String(p.partnershipRuns ?? '0').trim(),
        overs: String(p.partnershipOvers ?? '0.0').trim(),
        batter1: String(p.player1Name ?? '').trim(),
        batter1Runs: String(p.player1Runs ?? '0').trim(),
        batter2: String(p.player2Name ?? '').trim(),
        batter2Runs: String(p.player2Runs ?? '0').trim(),
      }))
    : [];

  const comp = payload?.header?.competitions?.[0];
  const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];

  const latestOversOf = (c: Record<string, unknown> | undefined): string | null => {
    const ls = Array.isArray(c?.linescores) ? c.linescores : [];
    const battingInns = ls.filter((x: { isBatting?: boolean; overs?: number }) => x?.isBatting && Number(x?.overs) > 0);
    const last = battingInns.at(-1);
    return last?.overs !== undefined ? String(last.overs) : null;
  };

  const rawNotes = Array.isArray(payload?.notes) ? payload.notes : [];
  const toss = rawNotes.find((n: { type?: string }) => n?.type === 'toss')?.text;
  const matchNotes = rawNotes
    .filter((n: { type?: string; text?: string }) => n?.type === 'matchnote' && n?.text)
    .map((n: { text: string }) => n.text.replace(/\s+/g, ' ').trim());

  const statusObj = comp?.status;
  const statusDesc = statusObj?.type?.description ?? '';
  const session = statusObj?.session ?? '';
  const statusText = [statusDesc, session].filter(Boolean).join(' · ') || undefined;

  return {
    battingCard,
    bowlingCard,
    partnerships,
    matchNotes,
    teamAOvers: latestOversOf(competitors[0]),
    teamBOvers: latestOversOf(competitors[1]),
    statusText,
    summary: statusObj?.summary ? String(statusObj.summary) : undefined,
    longSummary: statusObj?.longSummary ? String(statusObj.longSummary) : undefined,
    toss: toss ? String(toss).replace(/\s+,/g, ',') : undefined,
    venue: payload?.gameInfo?.venue?.fullName
      ? String(payload.gameInfo.venue.fullName)
      : undefined,
    matchTitle: comp?.description ? String(comp.description) : undefined,
    series: payload?.header?.league?.name ? String(payload.header.league.name) : undefined,
  };
}

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface EspnPlayByPlayData {
  recentBalls: LiveCommentaryBall[];
  currentRunRate: number | null;
  thisOverPips: string[];
  activeBowlers: LiveBowlerRow[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapEspnPlayItem(item: any): LiveCommentaryBall | null {
  if (!item) return null;
  const overObj = item.over ?? {};
  const overActual = overObj.actual ?? overObj.overs;
  const overLabel =
    overActual !== undefined && overActual !== null
      ? String(overActual)
      : overObj.number
        ? `${Number(overObj.number) - 1}.${overObj.ball ?? 0}`
        : '';
  const runs = Number(item.scoreValue ?? 0);
  const playDesc = String(item.playType?.description ?? '').toLowerCase();
  const isWicket = Boolean(item.dismissal?.dismissal) || playDesc.includes('out') || playDesc.includes('wicket');
  const isWide = Number(overObj.wide ?? 0) > 0 || playDesc.includes('wide');
  const isNoBall = Number(overObj.noBall ?? 0) > 0 || playDesc.includes('no ball');
  const isSix = !isWide && runs === 6;
  const isFour = !isWide && runs === 4;

  let pip = String(runs);
  if (isWicket) pip = 'W';
  else if (isWide) pip = runs > 1 ? `${runs}wd` : 'wd';
  else if (isNoBall) pip = runs > 1 ? `${runs}nb` : 'nb';
  else if (runs === 0) pip = '0';

  const scoreText = String(item.awayScore && item.awayScore !== '0' ? item.awayScore : item.homeScore ?? '');

  return {
    id: String(item.id ?? `${overLabel}-${item.sequence ?? Math.random()}`),
    overLabel,
    overNumber: Number(overObj.number ?? 0),
    ballNumber: Number(overObj.ball ?? 0),
    periodText: String(item.periodText ?? ''),
    shortText: stripHtml(String(item.shortText ?? '')),
    text: stripHtml(String(item.text ?? '')),
    runs,
    pip,
    isFour,
    isSix,
    isWicket,
    batter: String(item.batsman?.athlete?.displayName ?? item.batsman?.athlete?.name ?? ''),
    bowler: String(item.bowler?.athlete?.displayName ?? item.bowler?.athlete?.name ?? ''),
    scoreText,
  };
}

const CATEGORY_PRIORITY: Record<LiveMatchCategory, number> = {
  international: 0,
  women: 1,
  league: 2,
  domestic: 3,
};

const INDIAN_STATE_RE =
  /\b(karnataka|uttar pradesh|keralam|kerala|odisha|puducherry|assam|tripura|bengal|railways|madhya pradesh|tamil nadu|baroda|uttarakhand|andhra|vidarbha|bihar|gujarat|mumbai|hyderabad|jharkhand|jammu|kashmir|services|saurashtra|haryana|chandigarh|maharashtra|chhattisgarh|rajasthan|himachal pradesh|delhi|punjab|goa|sikkim|meghalaya|manipur|mizoram|nagaland|arunachal)\b/i;

function classifyLiveMatch(m: LiveExternalMatch): {
  category: LiveMatchCategory;
  country: string;
  groupLabel?: string;
} {
  const series = (m.series ?? '').trim();
  const title = (m.matchTitle ?? '').trim();
  const teams = `${m.teamA} ${m.teamB}`;
  const combined = `${series} ${title} ${teams}`;

  // 1. Category classification
  let category: LiveMatchCategory = 'domestic';
  if (/\b(women|wpl|wbbl|women's)\b/i.test(combined)) {
    category = 'women';
  } else if (
    /\b(tour of|icc\b|world cup|asia cup|champions trophy|ashes|tri-series|tri nation|test championship)\b/i.test(
      series,
    ) ||
    (/\b(test|odi|t20i)\b/i.test(title) &&
      !/\b(club|sports club|recreation|domestic|trophy|shield|county)\b/i.test(combined))
  ) {
    category = 'international';
  } else if (
    /\b(big bash|bbl|ipl|indian premier|street premier|ispl|sa20|psl|pakistan super|cpl|caribbean premier|bpl|bangladesh premier|ilt20|mlc|major league cricket|the hundred|super smash|lanka premier|lpl|global t20|t10|abu dhabi t10|premier league)\b/i.test(
      series,
    )
  ) {
    category = 'league';
  } else {
    category = 'domestic';
  }

  // 2. Country / host nation classification
  let country = 'International';
  const tourMatch = /tour of ([A-Za-z\s]+?)(?:\s+\d{4}|$)/i.exec(series);
  if (tourMatch?.[1]) {
    country = tourMatch[1].trim();
  } else if (
    /\b(vijay hazare|ranji|syed mushtaq|duleep|irani|deodhar|indian|ipl|wpl|ispl)\b/i.test(
      series,
    ) ||
    INDIAN_STATE_RE.test(teams)
  ) {
    country = 'India';
  } else if (
    /\b(big bash|bbl|wbbl|sheffield shield|marsh|australia domestic|one-day cup)\b/i.test(series) ||
    /\b(sydney|melbourne|brisbane|perth|adelaide|hobart|new south wales|victoria|queensland|tasmania|western australia|south australia)\b/i.test(
      teams,
    )
  ) {
    country = 'Australia';
  } else if (
    /\b(new zealand|plunket|ford trophy|super smash)\b/i.test(series) ||
    /\b(auckland|wellington|otago|canterbury|central districts|northern districts)\b/i.test(teams)
  ) {
    country = 'New Zealand';
  } else if (
    /\b(major league 4-day|lanka premier|sri lanka)\b/i.test(series) ||
    /\b(colombo|sinhalese|burgher|badureliya|kurunegala|panadura|tamil union|bloomfield|nugegoda|colts cricket)\b/i.test(
      teams,
    )
  ) {
    country = 'Sri Lanka';
  } else if (
    /\b(county championship|vitality blast|the hundred|metro bank|england)\b/i.test(series) ||
    /\b(yorkshire|lancashire|surrey|kent|essex|somerset|warwickshire|hampshire|middlesex|nottinghamshire|sussex)\b/i.test(
      teams,
    )
  ) {
    country = 'England';
  } else if (/\b(sa20|csa|south africa)\b/i.test(series)) {
    country = 'South Africa';
  } else if (/\b(psl|pakistan|quaid-e-azam)\b/i.test(series)) {
    country = 'Pakistan';
  } else if (/\b(bpl|bangladesh|dhaka premier)\b/i.test(series)) {
    country = 'Bangladesh';
  } else if (/\b(cpl|west indies|super50)\b/i.test(series)) {
    country = 'West Indies';
  } else if (/\b(ilt20|uae|abu dhabi|dubai)\b/i.test(series)) {
    country = 'UAE';
  } else if (/\b(zimbabwe|logan cup)\b/i.test(series)) {
    country = 'Zimbabwe';
  }

  return {
    category,
    country,
    groupLabel: title || undefined,
  };
}

export class LiveCricketFeedService {
  private cached: { data: LiveScoresResponse; fetchedAt: number } | null = null;
  private inflight: Promise<LiveScoresResponse> | null = null;
  private headerMeta = new Map<string, EspnHeaderMeta>();
  private summaryCache = new Map<string, { data: EspnSummaryData; fetchedAt: number }>();
  private playByPlayCache = new Map<string, { data: EspnPlayByPlayData; fetchedAt: number }>();
  private readonly logoValidityCache = new Map<string, boolean>();
  private readonly timelines = new Map<string, LiveScoreTick[]>();

  constructor(
    private readonly options: {
      feedUrl?: string;
      headerUrl?: string;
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
        let note = prev ? 'Score updated' : 'Latest scoreline';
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

  private async fetchEspnHeader(fetchImpl: typeof fetch): Promise<Map<string, EspnHeaderMeta>> {
    try {
      const url = this.options.headerUrl ?? ESPN_HEADER_URL;
      const res = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return this.headerMeta;
      const json = await res.json();
      const parsed = parseEspnHeaderPayload(json);
      if (parsed.size > 0) this.headerMeta = parsed;
      return this.headerMeta;
    } catch {
      return this.headerMeta;
    }
  }

  private async fetchMatchSummary(
    leagueId: string,
    eventId: string,
    forceRefresh: boolean,
  ): Promise<EspnSummaryData | null> {
    const cacheKey = `${leagueId}:${eventId}`;
    const existing = this.summaryCache.get(cacheKey);
    if (!forceRefresh && existing && Date.now() - existing.fetchedAt < SUMMARY_TTL_MS) {
      return existing.data;
    }
    const fetchImpl = this.options.fetchImpl ?? fetch;
    try {
      const res = await fetchImpl(
        `${ESPN_SUMMARY_BASE}/${encodeURIComponent(leagueId)}/summary?event=${encodeURIComponent(eventId)}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      if (!res.ok) return existing?.data ?? null;
      const json = await res.json();
      const parsed = parseEspnSummaryPayload(json);
      this.summaryCache.set(cacheKey, { data: parsed, fetchedAt: Date.now() });
      return parsed;
    } catch {
      return existing?.data ?? null;
    }
  }

  private async fetchPlayByPlay(
    leagueId: string,
    eventId: string,
    forceRefresh: boolean,
  ): Promise<EspnPlayByPlayData | null> {
    const cacheKey = `${leagueId}:${eventId}`;
    const existing = this.playByPlayCache.get(cacheKey);
    if (!forceRefresh && existing && Date.now() - existing.fetchedAt < SUMMARY_TTL_MS) {
      return existing.data;
    }
    const fetchImpl = this.options.fetchImpl ?? fetch;
    try {
      const base = `${ESPN_SUMMARY_BASE}/${encodeURIComponent(leagueId)}/playbyplay?event=${encodeURIComponent(eventId)}`;
      const firstRes = await fetchImpl(`${base}&page=1`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!firstRes.ok) return existing?.data ?? null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const firstJson = (await firstRes.json()) as any;
      const pageCount = Number(firstJson?.commentary?.pageCount ?? 1);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let rawItems: any[] = [];
      if (pageCount <= 1) {
        rawItems = Array.isArray(firstJson?.commentary?.items) ? firstJson.commentary.items : [];
      } else {
        const pages = pageCount > 2 ? [pageCount - 1, pageCount] : [pageCount];
        const results = await Promise.all(
          pages.map(async (p) => {
            const r = await fetchImpl(`${base}&page=${p}`, {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (!r.ok) return [];
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const j = (await r.json()) as any;
            return Array.isArray(j?.commentary?.items) ? j.commentary.items : [];
          }),
        );
        rawItems = results.flat();
      }

      const mapped = rawItems
        .map(mapEspnPlayItem)
        .filter((b): b is LiveCommentaryBall => Boolean(b && b.shortText));
      const latestRaw = rawItems.at(-1);
      const currentRunRate =
        latestRaw?.innings?.runRate !== undefined ? Number(latestRaw.innings.runRate) : null;

      const activeBowlers: LiveBowlerRow[] = [];
      for (const bwObj of [latestRaw?.bowler, latestRaw?.otherBowler]) {
        if (bwObj?.athlete?.displayName) {
          const oversStr = String(bwObj.overs ?? '0.0');
          const oversFloat = Number(bwObj.overs ?? 0);
          const runsNum = Number(bwObj.conceded ?? 0);
          const econ = oversFloat > 0 ? (runsNum / oversFloat).toFixed(2) : '0.00';
          activeBowlers.push({
            name: String(bwObj.athlete.displayName),
            overs: oversStr,
            maidens: String(bwObj.maidens ?? '0'),
            runs: String(runsNum),
            wickets: String(bwObj.wickets ?? '0'),
            economy: econ,
          });
        }
      }

      const latestOver = mapped.at(-1)?.overNumber;
      const thisOverPips =
        latestOver !== undefined
          ? mapped.filter((b) => b.overNumber === latestOver).map((b) => b.pip)
          : [];

      const data: EspnPlayByPlayData = {
        recentBalls: [...mapped].reverse().slice(0, 36),
        currentRunRate: Number.isFinite(currentRunRate) ? currentRunRate : null,
        thisOverPips,
        activeBowlers,
      };
      this.playByPlayCache.set(cacheKey, { data, fetchedAt: Date.now() });
      return data;
    } catch {
      return existing?.data ?? null;
    }
  }

  private async isLogoValid(url: string, fetchImpl: typeof fetch): Promise<boolean> {
    const cached = this.logoValidityCache.get(url);
    if (cached !== undefined) return cached;
    try {
      const res = await fetchImpl(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(2_500),
      });
      const ok = res.ok;
      this.logoValidityCache.set(url, ok);
      return ok;
    } catch {
      this.logoValidityCache.set(url, false);
      return false;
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
        const [rssRes, metaMap] = await Promise.all([
          fetchImpl(feedUrl, {
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml',
              'User-Agent': 'KrikbuzzLive/1.0 (+https://github.com/KaranParmar19/KrikBuzz)',
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          }),
          // Only query ESPN header JSON when using default live fetch (avoid extra call in unit tests).
          this.options.fetchImpl ? Promise.resolve(new Map<string, EspnHeaderMeta>()) : this.fetchEspnHeader(fetchImpl),
        ]);
        if (!rssRes.ok) {
          throw new Error(`HTTP ${rssRes.status}`);
        }
        const xml = await rssRes.text();
        const parsed = parseCricinfoRss(xml);

        // Enrich RSS matches with official ESPN JSON metadata (logos, overs, series, venue, leagueId).
        for (const m of parsed.matches) {
          const meta = metaMap.get(m.id);
          if (!meta) continue;
          m.leagueId = meta.leagueId;
          m.series = meta.series;
          m.matchTitle = meta.matchTitle;
          m.venue = meta.venue;
          m.statusText = meta.statusText;
          if (meta.teamA) {
            m.teamACode = meta.teamA.code;
            m.teamALogo = meta.teamA.logo;
            if (meta.teamA.overs) m.teamAOvers = meta.teamA.overs;
          }
          if (meta.teamB) {
            m.teamBCode = meta.teamB.code;
            m.teamBLogo = meta.teamB.logo;
            if (meta.teamB.overs) m.teamBOvers = meta.teamB.overs;
          }
        }

        // Classify every fixture by category (international/league/domestic/women), country, and stage/group.
        for (const m of parsed.matches) {
          const info = classifyLiveMatch(m);
          m.category = info.category;
          m.country = info.country;
          m.groupLabel = info.groupLabel;
          // Domestic state/club fixtures on ESPN return 404 for teamlogos/cricket/500/*.png.
          if (m.category === 'domestic') {
            m.teamALogo = undefined;
            m.teamBLogo = undefined;
          }
        }

        // Verify remaining international/league crest URLs server-side (cached) so browsers never log 404s.
        if (!this.options.fetchImpl) {
          const urlsToCheck = new Set<string>();
          for (const m of parsed.matches) {
            if (m.teamALogo) urlsToCheck.add(m.teamALogo);
            if (m.teamBLogo) urlsToCheck.add(m.teamBLogo);
          }
          await Promise.all([...urlsToCheck].map((u) => this.isLogoValid(u, fetchImpl)));
          for (const m of parsed.matches) {
            if (m.teamALogo && !this.logoValidityCache.get(m.teamALogo)) m.teamALogo = undefined;
            if (m.teamBLogo && !this.logoValidityCache.get(m.teamBLogo)) m.teamBLogo = undefined;
          }
        }

        // Order systematically: live international & top leagues first, then domestic, then upcoming.
        parsed.matches.sort((a, b) => {
          if (a.status !== b.status) return a.status === 'live' ? -1 : 1;
          const catA = CATEGORY_PRIORITY[a.category ?? 'domestic'];
          const catB = CATEGORY_PRIORITY[b.category ?? 'domestic'];
          if (catA !== catB) return catA - catB;
          return 0;
        });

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
          source: 'ESPNcricinfo Live Feed',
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

    const meta = this.headerMeta.get(match.id);
    const leagueId = match.leagueId ?? meta?.leagueId;
    const [summaryData, pbpData] =
      leagueId && !this.options.fetchImpl
        ? await Promise.all([
            this.fetchMatchSummary(leagueId, match.id, forceRefresh),
            this.fetchPlayByPlay(leagueId, match.id, forceRefresh),
          ])
        : [null, null];

    const enrichedMatch: LiveExternalMatch = {
      ...match,
      teamAOvers: summaryData?.teamAOvers ?? match.teamAOvers ?? null,
      teamBOvers: summaryData?.teamBOvers ?? match.teamBOvers ?? null,
      venue: summaryData?.venue ?? match.venue,
      series: summaryData?.series ?? match.series,
      matchTitle: match.matchTitle ?? summaryData?.matchTitle,
      statusText: summaryData?.statusText ?? match.statusText,
    };

    const insights = computeLiveMatchInsights(enrichedMatch);
    const battingCard = summaryData?.battingCard ?? [];
    const bowlingCard = summaryData?.bowlingCard ?? [];
    const battingNow = battingCard.filter((b) => b.notOut);
    // Prefer exact active bowlers from play-by-play (matches Google live panel), falling back to scorecard leaders.
    const bowlingNow =
      pbpData && pbpData.activeBowlers.length > 0
        ? pbpData.activeBowlers
        : [...bowlingCard]
            .sort((a, b) => Number(b.wickets) - Number(a.wickets) || Number(b.overs) - Number(a.overs))
            .slice(0, 2);

    const battingTeamLabel = enrichedMatch.teamBBatting
      ? `${enrichedMatch.teamBCode ?? enrichedMatch.teamB} batting`
      : enrichedMatch.teamABatting
        ? `${enrichedMatch.teamACode ?? enrichedMatch.teamA} batting`
        : undefined;
    const bowlingTeamLabel = enrichedMatch.teamBBatting
      ? `${enrichedMatch.teamACode ?? enrichedMatch.teamA} bowling`
      : enrichedMatch.teamABatting
        ? `${enrichedMatch.teamBCode ?? enrichedMatch.teamB} bowling`
        : undefined;

    const sublineParts = [
      enrichedMatch.matchTitle,
      enrichedMatch.series,
      enrichedMatch.venue,
      enrichedMatch.statusText,
    ].filter(Boolean);

    const matchNotes = [...(summaryData?.matchNotes ?? meta?.notes ?? [])].reverse();
    const timeline = [...(this.timelines.get(match.id) ?? [])].reverse();
    const otherLive = feed.matches.filter((m) => m.id !== match.id).slice(0, 8);

    return {
      match: enrichedMatch,
      chatMatchId: `live-${match.id}`,
      updatedAt: feed.updatedAt,
      stale: feed.stale,
      summary: summaryData?.summary ?? meta?.summary ?? insights.summary,
      matchSubline: sublineParts.join(' · ') || undefined,
      toss: summaryData?.toss ?? meta?.toss,
      currentRunRate: pbpData?.currentRunRate ?? null,
      thisOverPips: pbpData?.thisOverPips ?? [],
      wicketsInHand: insights.wicketsInHand,
      leadOrTrail: summaryData?.summary ?? meta?.summary ?? insights.leadOrTrail,
      battingTeamLabel,
      bowlingTeamLabel,
      battingNow,
      bowlingNow,
      battingCard,
      bowlingCard,
      partnerships: summaryData?.partnerships ?? [],
      recentBalls: pbpData?.recentBalls ?? [],
      matchNotes,
      timeline,
      otherLive,
    };
  }
}
