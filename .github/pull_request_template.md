## What this changes

<!-- One change per pull request. Link the issue if there is one: "Closes #12". -->

## How I checked it

<!-- Commands you ran and what you looked at in the app. -->

- [ ] `npm test`, `npm run typecheck`, `npm run lint` and `npm run privacy` pass
- [ ] If the AI side changed (`oj.mjs`, skills, `web/src/lib/agent.ts`): tried with <!-- Claude Code / Codex / Antigravity -->

## Checklist

- [ ] The check against the user's facts is not loosened or bypassed
- [ ] No new network call carries user data; the app still listens on 127.0.0.1 only
- [ ] No real personal data in code, tests, fixtures or screenshots (fictional data and `example.com` only)
- [ ] New user-facing text has both Chinese and English
- [ ] Skills edited in `.agents/skills/` and synced with `node tools/sync-skills.mjs`
- [ ] `README.md` and `README.zh-CN.md` still match what the code does
