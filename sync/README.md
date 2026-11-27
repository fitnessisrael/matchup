# MATCHUP - IFA sync

What it reads (public pages of football.org.il, robots.txt = Allow: /):
- `/leagues/league/?league_id=ID&season_id=28` - list of rounds and the current round
- `/Components.asmx/LeagueGamesList?league_id=ID&season_id=28&box=10|20&round_id=R&componentTitle=x` - games of a round (date, teams by IFA id, field, time, score as "away - home")
- `/Components.asmx/LeagueTable?league_id=ID&season_id=28&box=50&round_id=R&componentTitle=x` - official table (only where IFA keeps one)

Sends everything to Supabase via `matchup_ingest(secret, payload)`.

**Do not run at scale until the Israel Football Association approves it.** From cloud servers the site answers 403; the script stops at the first 403 and must not be changed to get around it.
