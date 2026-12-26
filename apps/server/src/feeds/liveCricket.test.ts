import { describe, expect, it } from 'vitest';
import { LiveCricketFeedService, parseCricinfoRss } from './liveCricket.js';

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0">
<channel>
<title>Cricinfo Live Scores</title>
<pubDate>Sat, 26 Dec 2026 20:04:03 +0000</pubDate>
<item>
<title>Karnataka v Uttar Pradesh</title>
<link>http://www.cricinfo.com/ci/engine/match/1546910.html?CMP=OTC-RSS</link>
</item>
<item>
<title>Australia 81/3 * v New Zealand</title>
<link>http://www.cricinfo.com/ci/engine/match/1528713.html?CMP=OTC-RSS</link>
</item>
<item>
<title>South Africa 247/10  v England 8 *</title>
<link>http://www.cricinfo.com/ci/engine/match/1525672.html?CMP=OTC-RSS</link>
</item>
</channel>
</rss>`;

describe('ESPNcricinfo RSS live feed parser', () => {
  it('parses teams, scores, batting flags, and sorts live matches first', () => {
    const res = parseCricinfoRss(SAMPLE_RSS);
    expect(res.stale).toBe(false);
    expect(res.matches).toHaveLength(3);

    expect(res.matches[0]).toMatchObject({
      id: '1528713',
      teamA: 'Australia',
      teamAScore: '81/3',
      teamABatting: true,
      teamB: 'New Zealand',
      teamBScore: null,
      teamBBatting: false,
      status: 'live',
      url: 'https://www.espncricinfo.com/ci/engine/match/1528713.html?CMP=OTC-RSS',
    });

    expect(res.matches[1]).toMatchObject({
      id: '1525672',
      teamA: 'South Africa',
      teamAScore: '247/10',
      teamABatting: false,
      teamB: 'England',
      teamBScore: '8',
      teamBBatting: true,
      status: 'live',
    });

    expect(res.matches[2]).toMatchObject({
      id: '1546910',
      teamA: 'Karnataka',
      teamAScore: null,
      teamB: 'Uttar Pradesh',
      status: 'upcoming',
    });
  });

  it('serves cached data marked stale if upstream fetch subsequently fails', async () => {
    let calls = 0;
    const svc = new LiveCricketFeedService({
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response(SAMPLE_RSS, { status: 200 });
        throw new Error('network down');
      },
    });

    const first = await svc.getLiveScores(true);
    expect(first.stale).toBe(false);
    expect(first.matches).toHaveLength(3);

    const fallback = await svc.getLiveScores(true);
    expect(fallback.stale).toBe(true);
    expect(fallback.matches).toHaveLength(3);
  });
});
