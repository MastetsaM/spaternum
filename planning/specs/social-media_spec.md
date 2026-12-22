# Spec — Social media workspace (draft)

Status: **draft**. What's decided is below. The open questions and a spike come before building.

## What and why
A top-level workspace for posting automatically to several platforms. Mihail has almost no social presence today, so this is mainly **a place to try things**: automated posts across platforms, and what the platforms' APIs can and can't do (Mihail, 2026-12-22). His professional LinkedIn presence belongs to the **ME** workspace ([[tasks]], Ideas), which uses this workspace's posting and stats rather than building its own.

## Platforms
- **First:** Instagram, LinkedIn, YouTube.
- **Later:** others as they become important. Each platform plugs in behind one interface (connect an account, publish, read stats), so adding one doesn't touch the rest.

## What it does (all wanted, Mihail 2026-12-22)
- **Ideas:** quick entries to turn into posts later.
- **Drafts:** text, pictures or video, and which platforms it's for. One draft can go to several platforms, with a different text for each if needed (e.g. a LinkedIn caption is longer than an Instagram one).
- **Content calendar:** when each post goes out. It could be the existing calendar with a "posts" layer, or a view of its own. Open question.
- **Publishing through the APIs:** at the planned time, the server publishes the post on each platform, then shows the result (a link to the post, or the error).
- **Stats:** per post and per account (views, reach, likes, comments, followers), read from the platforms on a schedule.

## API realities (from memory, to confirm in the spike)
Claude wrote these from memory on 2026-12-22. Each one must be checked against the platform's current docs before it goes into the design.
- **Instagram:** publishing only works for a **professional (business or creator) account**, through Meta's Graph API. An app used only by its own developer can probably stay in development mode without app review. Pictures and videos are probably **fetched by Instagram from a public URL**. That clashes with a server reachable only over Tailscale. A possible fix is publishing just the media folder through Tailscale Funnel, or a temporary public link. There's a daily publishing limit. Tokens last about 60 days and must be refreshed.
- **YouTube:** uploads go through the YouTube Data API with Google sign-in. The daily quota is small, and an upload costs a large part of it. Videos uploaded by an **app Google hasn't audited are kept private** until the app passes an audit. While a Google app is in "testing", its sign-in tokens expire after about 7 days.
- **LinkedIn:** posting to your own profile is available to any developer app ("Share on LinkedIn"). Stats for a personal profile and refresh tokens are limited to approved partners, so expect signing in again about every 60 days and few stats. Company pages need LinkedIn's approval.
- **Sign-in (OAuth):** the redirect only has to reach Mihail's browser, not the internet. So the server's Tailscale HTTPS address (`*.ts.net`) or `localhost` on the PC can work. Each platform's rules must be checked.
- **Keys and tokens** are kept on the server in `ops/.env` or the database, never in the public repo.

## Before the design: a spike
Like the sync spike ([[sync-spike_spec]]): a throwaway that, for each of the three platforms, connects Mihail's account, publishes one test post (with a picture, or a short video for YouTube), and reads that post's stats. It writes down what really works: account type needed, review or audit, the media URL problem, token lifetime, stats available. The design is fixed after that.

## Open questions
- **Clients and Projects:** linked or not? For example, posts made for a client, or a project's launch posts. Mihail is thinking about it (2026-12-22).
- **Calendar:** posts in the existing calendar as a layer, or a calendar of its own in this workspace?
- **Accounts:** only Mihail's own, or also accounts he runs for others? This decides whether one platform can have several accounts connected.
- **Media:** where pictures and videos live (the server's data folder, like recordings?), and the size limit on the Pi.
- **AI help:** a chat drafting posts or captions from an idea, later through the board-style MCP access?
- **After the spike:** which platform first, and what to do about the limits it finds (e.g. YouTube uploads staying private).

## Out of scope (for now)
- Platforms beyond the three first ones.
- Replying to comments and messages from the app.
- Ads and paid promotion.
- Managing other people's accounts with permissions (one user only).

## Related
[[tasks]] · [[PRD]] · [[calendar_spec]] · [[clients_spec]] · [[projects_spec]] · [[sync-spike_spec]] · [[2026-10-20-auth-tailscale-api-token]]
