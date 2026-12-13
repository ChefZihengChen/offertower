# Security and privacy

Open JobHunt keeps a job seeker's resume, work history, visa status and job choices on their own computer. A bug that
exposes that data, or that lets made-up content reach a resume, is serious to us even when it does not look like a
classic security hole.

## Please report privately

**Do not open a public issue, discussion or pull request for a security or privacy problem.**

Report it through GitHub's private reporting: on the repository page, open the **Security** tab and choose **Report a
vulnerability**. Only the maintainers can see the report.

Please include:

- what the problem is and what someone could do with it;
- the steps to reproduce it, and the version (commit) you used;
- your operating system, Node.js version and, if it involves the AI side, which AI tool (Claude Code, Codex,
  Antigravity) or the optional API key path.

**Do not send real personal data**, yours or anyone else's. Use the fictional sample jobs and a made-up profile in
your steps and screenshots.

## What to report

Anything like the following, for example:

- user data leaving the computer when the user did not choose an AI tool that sends it (a network call, a log, an
  error report, a file outside `web/.devdata/`);
- the app becoming reachable from another computer, or another site in the browser being able to read or change data
  in the app;
- personal data that can end up committed to Git (`web/.devdata/`, `.env.local`, generated resumes);
- a way to store a resume or an answer **without** the check against the user's facts, or to get made-up employers,
  titles, dates, numbers or skills past that check;
- a job posting (which is someone else's text) that can make the user's AI or the app do something the user did not
  ask for, such as sending data out or changing the user's facts;
- the optional API key being exposed, or the daily spending cap being bypassed.

## What happens next

This is a small volunteer project. We will try to acknowledge a report within a week, keep you informed while we work
on it, and credit you when the fix is published, unless you would rather stay anonymous. Please give us a reasonable
time to fix the problem before you talk about it publicly.

## Supported versions

Only the latest version on the `main` branch gets fixes.
