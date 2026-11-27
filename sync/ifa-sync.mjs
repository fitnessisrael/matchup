// MATCHUP - IFA sync
// Reads the public fixtures/results/tables that football.org.il publishes and sends them to the MATCHUP server.
// Rules we keep: honest User-Agent, one request at a time, a pause between requests, stop at the first 403.
// Run: SUPABASE_URL=... SUPABASE_KEY=... MATCHUP_SECRET=... node sync/ifa-sync.mjs [full|recent] [leagueId,...]
import { readFileSync } from 'node:fs';

const BASE = 'https://www.football.org.il';
const UA = 'MatchupBot/1.0 (+https://matchup-ivory.vercel.app)';
const SEASON = Number(process.env.SEASON || 28);
const DELAY = Number(process.env.DELAY_MS || 2500);
const SB = process.env.SUPABASE_URL, KEY = process.env.SUPABASE_KEY, SECRET = process.env.MATCHUP_SECRET;
const MODE = process.argv[2] || 'recent';
const ONLY = process.argv[3] ? process.argv[3].split(',').map(Number) : null;

const sleep = ms => new Promise(r => setTimeout(r, ms));
class Blocked extends Error {}

async function get(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await sleep(DELAY);
    const r = await fetch(BASE + path, { headers: { 'User-Agent': UA, 'Accept-Language': 'he-IL' } });
    if (r.status === 403) throw new Blocked('403 from IFA - stopping. We do not work around blocks.');
    if (r.ok) return r.text();
    await sleep(DELAY * (attempt + 2) * 2);
  }
  throw new Error('failed ' + path);
}

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => unesc(h.replace(/<span class=["']sr-only["']>[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const htmlData = xml => { const m = xml.match(/<HtmlData>([\s\S]*?)<\/HtmlData>/); return m ? unesc(m[1]) : ''; };
const rows = html => [...html.matchAll(/<a class=['"]table_row link_url[^>]*>([\s\S]*?)<\/a>/g)].map(m => ({ tag: m[0].slice(0, m[0].indexOf('>') + 1), body: m[1] }));
const cols = body => body.split(/<div class=['"]table_col/).slice(1).map(c => text('<x' + c));
const attr = (tag, name) => (tag.match(new RegExp(name + `=['"]([^'"]*)['"]`)) || [])[1];
const cleanName = s => s.replace(/"צו פיוס"/g, '').replace(/\s+/g, ' ').trim();

export function parseGames(xml, round) {
  return rows(htmlData(xml)).map(({ tag, body }) => {
    const c = cols(body);
    const names = [...body.matchAll(/team-name-text["']>([\s\S]*?)<\/span>/g)].map(m => cleanName(text(m[1]).replace(/-\s*$/, '')));
    const sc = (c[4] || '').match(/(\d+)\s*-\s*(\d+)/); // IFA list shows "away - home"
    return {
      gid: Number((attr(tag, 'href') || '').match(/game_id=(\d+)/)?.[1]) || null,
      h: Number(attr(tag, 'data-team1')), a: Number(attr(tag, 'data-team2')),
      hn: names[0], an: names[1], round,
      date: (c[0] || '').match(/\d\d\/\d\d\/\d{4}/)?.[0], venue: c[2] || null,
      time: /^\d\d:\d\d$/.test(c[3] || '') ? c[3] : null,
      hs: sc ? Number(sc[2]) : null, as: sc ? Number(sc[1]) : null,
    };
  }).filter(g => g.h && g.a && g.date);
}

export function parseTable(xml) {
  return rows(htmlData(xml)).map(({ tag, body }) => {
    const c = cols(body);
    return { id: Number((attr(tag, 'href') || '').match(/team_id=(\d+)/)?.[1]), place: Number(c[0]), name: cleanName(c[1] || ''),
      p: Number(c[2]), w: Number(c[3]), d: Number(c[4]), l: Number(c[5]), goals: c[6], pts: Number(c[7]) };
  }).filter(r => r.id);
}

async function syncLeague(id, name) {
  const page = await get(`/leagues/league/?league_id=${id}&season_id=${SEASON}`);
  const sel = page.match(/<select[^>]*id=["']ddlRounds["'][\s\S]*?<\/select>/)?.[0] || '';
  const rounds = [...sel.matchAll(/value=["'](\d+)["']/g)].map(m => Number(m[1]));
  const current = Number(sel.match(/<option[^>]*selected[^>]*value=["'](\d+)["']|value=["'](\d+)["'][^>]*selected/)?.slice(1).find(Boolean)) || rounds.at(-1) || 1;
  let want = rounds;
  if (MODE === 'recent') want = rounds.filter(r => r >= current - 1 && r <= current + 2);
  const games = [];
  let box = null;
  for (const r of want) {
    for (const b of box ? [box] : [10, 20]) {
      const g = parseGames(await get(`/Components.asmx/LeagueGamesList?league_id=${id}&season_id=${SEASON}&box=${b}&round_id=${r}&componentTitle=x`), r);
      if (g.length) { box = b; games.push(...g); break; }
    }
  }
  let table = null;
  try { const t = parseTable(await get(`/Components.asmx/LeagueTable?league_id=${id}&season_id=${SEASON}&box=50&round_id=${current}&componentTitle=x`)); if (t.length) table = t; }
  catch (e) { if (e instanceof Blocked) throw e; }
  const teams = new Map();
  games.forEach(g => { teams.set(g.h, g.hn); teams.set(g.a, g.an); });
  table?.forEach(r => teams.has(r.id) || teams.set(r.id, r.name));
  const m = name.match(/(טרום [אבג]'?|ילדים [אבג]'?|נערים [אבג]'?|נוער)/);
  const payload = {
    league: { id, season: SEASON, name, age: m?.[1] || null, region: name.replace(/^(ליגת )?/, '').replace(m?.[1] || '', '').replace(/^\s*ילדים\s*/, '').trim(),
      parents: !games.some(g => g.hs !== null) },
    teams: [...teams].map(([tid, tn]) => ({ id: tid, name: tn })),
    games: games.map(({ hn, an, ...g }) => g), table, note: MODE,
  };
  if (!SB) { console.log(JSON.stringify(payload).slice(0, 600)); return; }
  const res = await fetch(`${SB}/rest/v1/rpc/matchup_ingest`, { method: 'POST',
    headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_secret: SECRET, p: payload }) });
  console.log(id, name, res.status, await res.text());
}

const leagues = JSON.parse(readFileSync(new URL('./leagues.json', import.meta.url)));
try {
  for (const [id, name] of leagues) {
    if (ONLY && !ONLY.includes(Number(id))) continue;
    try { await syncLeague(Number(id), name); } catch (e) { if (e instanceof Blocked) throw e; console.error(id, e.message); }
  }
} catch (e) { console.error(e.message); process.exit(2); }
