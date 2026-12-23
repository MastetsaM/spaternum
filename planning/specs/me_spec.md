# Spec — ME workspace (draft)

Status: **draft, spec only for now** (Mihail, 2026-12-23). Only the LinkedIn page is decided; the rest of the content is an open question.

## What and why
A rail section for Mihail himself: personal things tied to his work. Personal and ME are one workspace (Mihail, 2026-12-22). It exists so his professional presence (starting with LinkedIn) has a home apart from the content-creation platforms in [[social-media_spec]].

## Menus
- **ME** is a rail section with its own side panel.
- **LinkedIn** (decided 2026-12-23): one entry, one page with LinkedIn's ideas, drafts, planned posts and stats. It's the same kind of page as a platform in Social media and uses the same posting and stats code, not its own ([[social-media_spec]], Menus).
- Other entries: open, see below.

## Inputs and outputs
- **LinkedIn:** the same as a Social media platform page: ideas and drafts in, posts published through the LinkedIn API out, stats read back. What the API allows is settled by [[social-spike_spec]].
- **The rest:** depends on the open questions.

## Acceptance criteria (LinkedIn page only, so far)
1. ME appears in the rail (PC) and the bottom bar (phone), with LinkedIn in its side panel.
2. The LinkedIn page does what a Social media platform page does, for Mihail's personal LinkedIn.
3. No second copy of the posting or stats code: ME's LinkedIn page uses Social media's.

## Edge cases and failure modes
- LinkedIn sign-in runs out after 60 days with no refresh ([[social-media_spec]]): the page warns before, and says plainly when it has expired.
- Social media isn't built yet: ME's LinkedIn page can't come before the shared posting code.

## Out of scope (for now)
- Anything besides LinkedIn until the open questions are answered.
- Posting to LinkedIn company Pages.

## Open questions
- What else goes in ME: CV, portfolio (from the projects' `docs/portfolio.md`), certificates, job or client leads, goals, habits, learning…? ([[tasks]], Ideas)
- How ME differs from notes and the calendar, so nothing is kept in two places.
- Build order: with Social media, or after it?

## Related
[[social-media_spec]] · [[social-spike_spec]] · [[tasks]] · [[PRD]]
