# Spec — Social media workspace (draft)

Status: **draft**. The design questions were answered on 2026-12-22 (see "Decided 2026-12-22"). The spike comes before building, and its results settle the last question.

## What and why
A top-level workspace for posting automatically to several platforms. Mihail has almost no social presence today, so this is mainly **a place to try things**: automated posts across platforms, and what the platforms' APIs can and can't do (Mihail, 2026-12-22). His professional LinkedIn presence belongs to the **ME** workspace ([[me_spec]]), which uses this workspace's posting and stats rather than building its own.

## Platforms
- **First:** Instagram, LinkedIn, YouTube.
- **Later:** others as they become important. Each platform plugs in behind one interface (connect an account, publish, read stats), so adding one doesn't touch the rest.

## Menus (Mihail, 2026-12-23)
- **Social media** is a rail section. Its side panel has **one entry per platform**: Instagram and YouTube (work and content creation). Each platform's page holds that platform's ideas, drafts, planned posts and stats.
- **LinkedIn is personal**, so its page is in the **ME** section ([[me_spec]]), not here. It's the same kind of page, built on the same posting and stats code.
- A new platform adds one entry to whichever section it belongs to.

## What it does (all wanted, Mihail 2026-12-22)
- **Ideas:** quick entries to turn into posts later.
- **Drafts:** text, pictures or video, and which platforms it's for. One draft can go to several platforms, with a different text for each if needed (e.g. a LinkedIn caption is longer than an Instagram one).
- **Content calendar:** when each post goes out, shown as a **posts layer** in the existing calendar ([[calendar_spec]]) that can be switched off, plus a simple list in this workspace.
- **Publishing through the APIs:** at the planned time, the server publishes the post on each platform, then shows the result (a link to the post, or the error).
- **Stats:** per post and per account (views, reach, likes, comments, followers), read from the platforms on a schedule.

## API realities (checked against the official docs, 2026-12-22)
- **Instagram** ([content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)):
  - Needs an Instagram **professional account**. With "Instagram Login" (permissions `instagram_business_basic`, `instagram_business_content_publish`) the docs list no Facebook Page requirement, but they don't say so outright.
  - **Media must be at a public URL:** "the media must be hosted on a publicly accessible server at the time of the attempt." Pictures are **JPEG only**. A resumable direct upload exists for video, but only with Facebook Login for Business, not with Instagram Login. Our server is Tailscale-only, so publishing needs the media reachable from the internet for a moment. Options: Tailscale Funnel on the media path only, or a temporary public host. To decide in the spike.
  - Limit: 100 API posts per rolling 24 hours (a carousel counts as one). The carousel section of the same page says 50. Either is far more than needed. Usage can be checked at `GET /<IG_ID>/content_publishing_limit`.
  - Free. Whether using it on your own account needs app review isn't stated (the docs only name "Standard" and "Advanced" access). Check in the spike.
- **YouTube** ([videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert), [quota](https://developers.google.com/youtube/v3/determine_quota_cost), [revision history](https://developers.google.com/youtube/v3/revision_history)):
  - Since 2 November 2026, uploads from unverified (unaudited) projects are **no longer kept private**. The old 2020 rule is gone. A video is public unless set otherwise, though "certain uploads might default to private based on creator account settings."
  - Quota: since 1 June 2026, uploads have their own bucket of **100 uploads a day** (1 unit each), separate from the 10,000 daily units for everything else. Enough.
  - Sign-in is through Google OAuth. Not yet checked: how long tokens last while the Google app is in "testing", and whether the upload scope needs Google's verification. Check in the spike.
- **LinkedIn** ([Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin), [refresh tokens](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens), [post statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics)):
  - Posting to your own profile, with pictures and video, is a **self-serve** product (`w_member_social`).
  - Access tokens last **60 days**. Refresh tokens are only for approved Marketing Developer Platform partners, so expect to **sign in again every 60 days**. The app can warn before the token runs out.
  - Stats for your own posts exist (`memberCreatorPostAnalytics`: impressions, members reached, reactions, comments, reshares). The docs don't say whether a self-serve app can get its permission (`r_member_postAnalytics`). Check in the spike. Without it, LinkedIn has publishing but no stats.
- **Sign-in (OAuth):** the redirect only has to reach Mihail's browser, not the internet. So the server's Tailscale HTTPS address (`*.ts.net`) or `localhost` on the PC can work. Each platform's rules must be checked.
- **Keys and tokens** are kept on the server in `ops/.env` or the database, never in the public repo.

## Before the design: a spike
Spec: [[social-spike_spec]]. Like the sync spike ([[sync-spike_spec]]): a throwaway that, for each of the three platforms, connects Mihail's account, publishes one test post (with a picture, or a short video for YouTube), and reads that post's stats. It writes down what really works, mainly the points the docs leave open: Instagram app review for your own account and the public media URL, Google token lifetime and verification, and LinkedIn stats for a self-serve app. The design is fixed after that.

## Decided 2026-12-22 (Mihail followed the recommendations)
- **Clients and Projects:** a post can optionally link to a client and a project, by ID ([[2026-10-20-architecture-modular-monolith]]). The project page lists its posts. Both empty when not used.
- **Calendar:** planned posts are a switchable **layer in the existing calendar**, not a calendar of their own. Money's subscription renewals use the same kind of layer ([[money_spec]]).
- **Accounts:** several content accounts per platform (Mihail, 2026-12-23: "multiple for content"), each signed in separately under the same developer app. His personal Instagram is not part of this workspace (Mihail, 2026-12-23). Originally (2026-12-22): only his own accounts for now, data allowing several per platform.
- **Media:** pictures and videos live in the server's data folder, like recordings, with a **cap per file (2 GB**, enough for YouTube videos). The workspace shows how much space media uses.
- **AI help:** not in the first build. Later, a Claude chat reads ideas and writes drafts through MCP, like the agile board ([[2026-12-22-tasks-on-board-via-mcp]]).

## Open questions
- **After the spike:** which platform first, and what to do about the limits it finds (e.g. no LinkedIn stats).

## Out of scope (for now)
- Mihail's personal Instagram account (2026-12-23).
- Platforms beyond the three first ones.
- Replying to comments and messages from the app.
- Ads and paid promotion.
- Managing other people's accounts with permissions (one user only).

## Related
[[tasks]] · [[PRD]] · [[me_spec]] · [[calendar_spec]] · [[social-spike_spec]] · [[clients_spec]] · [[projects_spec]] · [[sync-spike_spec]] · [[2026-10-20-auth-tailscale-api-token]] · [[money_spec]] · [[2026-10-20-architecture-modular-monolith]] · [[2026-12-22-tasks-on-board-via-mcp]]
