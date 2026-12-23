# Spec — Social media API spike

## What and why
A throwaway test of the three platforms' APIs before the Social media workspace is designed ([[social-media_spec]], "Before the design: a spike"). The docs leave points open that only a real account can answer; the design is fixed after this. Code is not reused.

Location: `projects/spaternum/src/prototypes/social-spike/`. Runs on the PC; nothing changes on the Pi (Mihail, 2026-12-23).

## Decided 2026-12-23 (Mihail)
- **Runs on the PC**, as a Python script, like [[sync-spike_spec]].
- **Instagram:** a **separate test account**, switched to professional (Creator), so test posts stay off Mihail's real profile.
- **Test posts as hidden as possible:** YouTube `private`; LinkedIn visible to connections only, deleted through the API after the stats are read; Instagram goes to the test account.
- **Instagram's public media URL:** **Tailscale Funnel**, on one folder of the PC only, on while posting and off right after.

## How it works
One script, `spike.py`, run with `uv run`:

```
uv run spike.py <instagram|linkedin|youtube> connect   # sign in in the browser, keep the token
uv run spike.py <platform> post                       # publish the test post, print its link
uv run spike.py <platform> stats                      # read that post's and the account's stats
uv run spike.py linkedin delete                       # remove the LinkedIn test post
```

- **Dependencies:** `httpx` (pinned to the server's version, 0.28.1) and the standard library. The sign-in redirect is caught by a small local `http.server`.
- **Redirect address:** `http://localhost:<port>/callback` where a platform accepts it; otherwise the PC's Tailscale HTTPS address via `tailscale serve`. Which one each platform accepts is a finding.
- **Secrets:** app IDs and secrets in `social-spike/.env`, tokens in `social-spike/.tokens.json`. Both git-ignored, never committed.
- **Test media:** a JPEG picture and a ~5-second MP4 made with ffmpeg (already on the PC), in `social-spike/media/`. That folder is what Funnel serves.
- **Each call's raw answer** (status and body, tokens blanked out) is written to `social-spike/log/` so the findings can quote it.

## Setup (Mihail, once)
1. **Instagram:** make the test account and switch it to Creator. Create a Meta developer app with the Instagram API ("Instagram Login"), add the test account as an Instagram tester and accept the invite in Instagram.
2. **YouTube:** a Google Cloud project with the YouTube Data API v3 turned on, an OAuth client (Desktop app), the consent screen in Testing with Mihail's Google account as a test user. A YouTube channel on that account.
3. **LinkedIn:** a LinkedIn developer app (it needs a LinkedIn Page to attach to; any Page Mihail owns), with the products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn".
4. **Tailscale Funnel:** allowed for the PC in the tailnet's admin console (a node attribute in the access policy).
5. Put each app's ID and secret in `social-spike/.env` (an `.env.example` lists the names).

Claude walks through each step when it comes up; the exact screens are checked then, not guessed here.

## Acceptance criteria (done when…)
For each of Instagram, LinkedIn and YouTube:
1. `connect` gets a working token for Mihail's (or the test) account.
2. `post` publishes the test post: a picture on Instagram and LinkedIn, the short video on YouTube; the script prints the post's link.
3. `stats` returns that post's numbers and the account's, or the exact error saying why not. Read once right away and once at least a day later (new posts can take time to have stats).

And:
4. The Results section answers each open point below, quoting the logged answers.
5. Funnel is off and the LinkedIn test post is deleted at the end; YouTube video left private (or deleted by Mihail).

## Open points the spike answers
- **Instagram:** does posting to your own account need app review, or is a tester role in development mode enough? Does Funnel work as the public media URL? Can the post be deleted through the API? Do insights work on a new Creator account with few followers?
- **YouTube:** how long the sign-in lasts while the consent screen is in Testing; does the upload scope need Google's verification for this use; does a `private` upload stay private; can the API delete it with the upload scope alone?
- **LinkedIn:** can a self-serve app get `r_member_postAnalytics` (post stats)? Does the 60-day token hold, with no refresh token?
- **All:** which redirect address each accepts (localhost or Tailscale HTTPS).

## Edge cases and failure modes
- Funnel not allowed in the tailnet → Instagram `post` fails with Meta's "media URL not reachable" error; noted, Funnel set up, retried.
- A platform refuses `localhost` redirects → switch to the `tailscale serve` address for that one.
- Instagram's container isn't ready yet (video or slow fetch) → poll its status before publishing, note how long it took.
- A token expires mid-spike → `connect` again; note when it happened.
- Stats empty right after posting → not a failure; read again the next day.

## Out of scope
- The real data model, the workspace UI, the calendar layer, scheduling.
- Carousels, Stories, Reels beyond what one test needs, YouTube thumbnails or playlists.
- Running on the Pi, Docker, storing tokens in Postgres.
- Any platform beyond the three.

## Results
_Filled in during the spike._

## Related
[[social-media_spec]] · [[sync-spike_spec]] · [[risks]] · [[2026-10-20-auth-tailscale-api-token]]
