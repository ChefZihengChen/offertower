# User guide

[中文](guide.zh-CN.md) · [README](../README.md)

For people who already have the web app running and their own AI connected, as in the [README](../README.md). It only
describes what the code does today.

## A typical week

**The first time (about half an hour)**

1. In the project folder, run `npm run dev` and keep that terminal open.
2. Open this folder in Claude Code, Codex or Antigravity and say "start". Give it your old resume and answer the few
   questions only you can answer: sponsorship, your current status, graduation date, the roles and places you want,
   and your resume header. It turns your experience into "facts" and writes a base resume. See it on the Resume page.
3. Tell your AI "refresh jobs". It runs `python3 pipeline/run.py` to read the job boards, then `node oj.mjs jobs
   import` to load them into the app. The first import of real jobs removes the fictional sample jobs (samples you
   already marked "Want" stay).

**Every day after that (10 to 20 minutes)**

1. Refresh jobs: tell your AI "refresh jobs"; once a day is enough. Boards read in the last 20 hours are skipped, so a
   second run is quick.
2. Open "Today": at most 10 jobs a day, at most 2 from one company. Each says why it was picked for you (role, place,
   skills, sponsorship record and so on). Swipe the cards or use the list. A job you have not decided on stays 7 days.
3. Press "Want" or "Pass". Each job you want is queued for your AI. Past your daily goal (10 unless you change it) the
   app asks before adding one more; you can tell it not to ask again today.
4. Send your AI the sentence the page shows, "tailor all my jobs". It tailors the resume to each posting, writes the
   written answers of the form, and hands each job to the app, which checks it. The pages update themselves.
   Rather not pick yourself? Tell your AI "apply to 5 jobs today" (1 to 30). It shows you a list and asks once, then
   writes the resumes and answers; this uses some of your AI plan.
5. On "To apply", check the resume and answers and press "Start applying". With the extension, up to 5 forms open at
   once and each is filled when you switch to it; without it, you go one job at a time and copy the answers with the
   Copy buttons. Filling in a form uploads your resume first; some hiring systems receive that file before you click
   Submit.
6. Check what is yellow (filled from your profile, or chosen by your AI) and answer what is red. Signatures, dates,
   agreements, captchas and sign-ins are left to you as well.
7. You press Submit yourself. Then mark the job as applied in the app (the extension records it for you when it sees
   the success page). You can undo a wrong mark.

To keep the extension from filling forms, choose "Prepare materials only" under "What you let us do" on the Profile
page: the app then hands it nothing. Only you can change this, not your AI.

For a job you found elsewhere, use "Add a job" at the top: public links on Greenhouse, Lever and Ashby are read
directly; for other sites, paste the whole posting.

## Updating to a new version

1. Stop the app (`Ctrl+C`), run `git pull` in the project folder, then `npm install` and `npm run dev`.
2. If you added the extension, open `chrome://extensions` and press the reload button on Open JobHunt; the version
   should read 0.4.0 or newer.
3. Refresh any Open JobHunt page that is already open.

## How the sponsorship and OPT tags are decided

Each job gets one sponsorship tag, decided in this order (the first that applies wins):

1. **Citizens or clearance only**: the posting asks for US citizens or green card holders, a security clearance, or US
   person status under export control (for example ITAR). This wins over any filing history.
2. **Posting says no sponsorship**: a sentence such as "we do not sponsor visas" or "candidates who now or in the
   future require sponsorship will not be considered".
3. **Posting says it sponsors**: a sentence such as "visa sponsorship is available" or "we will consider sponsoring".
4. When the posting says neither, the employer's past H-1B record (USCIS H-1B Employer Data Hub, public data,
   FY2021 to FY2023):
   - **Many H-1B approvals on record**: 10 or more in the two latest fiscal years on record.
   - **H-1B approvals on record**: 1 to 9 in those two years.
   - **Older H-1B approvals on record**: approvals, but not in those two years.
   - **Possible match, check the name**: a company with a similar name filed, but it may not be this one. Ordered as
     if there were no record.
   - **No sponsorship record found**: the company is not in the public data.
5. **Posting welcomes OPT/CPT** is a separate tag: one sentence of the posting names OPT, CPT or F-1 and says such
   students are welcome, eligible or accepted. It means you can start on OPT or CPT, not that the company will sponsor an
   H-1B later. Search can show only jobs with this tag.

The postings are read by rules (regular expressions) on your computer, for free.

If you said you need sponsorship, "Today" leaves out jobs tagged "Posting says no sponsorship" and "Citizens or
clearance only", and puts jobs with no record after the others.

## The "authorized to work in the US" question for F-1 students
If your status in the profile is "F-1 student", the profile asks one more thing: has your CPT or OPT been approved?
Choose Approved, Not yet or Not sure. Only "Approved" lets the app answer Yes to "Are you legally authorized to work in
the US?" on application forms. With Not yet, Not sure, or no answer, that question is left blank and marked red for
you to answer yourself; the app never fills a No for you. CPT is approved by your school; OPT counts only once USCIS
has approved it and the start date on your EAD has come. If you are not sure, choose Not sure and ask your school's
international student office. This is not legal advice. Your AI can read this answer but cannot set it. Changing your
status to anything other than "F-1 student" clears it.

## Limits on accuracy

- **Rules misread.** Postings are written in many ways: the rules can miss a "no sponsorship" sentence or take
  another sentence for one. Open the job and read the sentence the tag rests on (the job page quotes it).
- **The sponsorship record is old.** The public data ends at FY2023 and covers the whole company, not one job. Many
  approvals does not mean this job sponsors.
- **Company names often do not match.** Companies often file under another legal name, so "no record" does not mean
  "does not sponsor".
- **Three job systems only.** Only the public boards of 6,700+ companies on Greenhouse, Lever and Ashby are read.
  Companies on Workday and other systems are not in the list; add their jobs with "Add a job", or add a company's
  Workday or SmartRecruiters board to `pipeline/boards.json` yourself (`pipeline/README.md` says how).
- **Filters can be wrong.** Senior roles are judged by the title, degree and years by the posting's text: a job that
  fits you can be left out, and one that does not can stay.
- **Resumes use only your facts.** The app refuses numbers, employers, titles, dates and tools that are not in your
  facts, so what a posting asks for and you do not have goes into the "gaps", never into the resume.
- **This is not legal advice.** Ask your school's international student office (DSO) or an immigration lawyer about
  status and sponsorship.

## Where your data is

All of it is in the project folder on this computer, and none of it goes into Git:

| Where | What |
|---|---|
| `web/.devdata/` | The local database: profile, facts, resumes, wanted jobs, form answers, imported jobs; also the AI's token `agent-token` and the app's address `agent-url`. |
| `.oj/` | Drafts (JSON) your AI writes before handing them to the app; they can hold your old resume's text. |
| `pipeline/out/` | The fetched jobs, which the app imports. |
| `pipeline/.work/` | The fetch cache. Delete it to read every board again. |
| The browser extension | Application packs stay in the browser session only, at most 6 hours, cleared when the browser closes. |

When an AI is involved, your AI tool reads your profile, facts and the postings, under that tool's own terms. The app
itself never sends them to an AI service.

## How to delete everything

1. Press `Ctrl+C` in the terminal running the app.
2. Delete the folders `web/.devdata/`, `.oj/`, `pipeline/out/` and `pipeline/.work/`.
3. If you added the extension, remove "Open JobHunt" in `chrome://extensions`.
4. Your conversations with the AI are kept by Claude Code, Codex or Antigravity; delete them there.
5. To remove the program too, delete the whole project folder.

To start over instead, do steps 1 and 2, then run `npm run dev` again.

## Notes for each AI tool

**Claude Code**

- Choose "trust" the first time you open the folder. The repository's `.claude/settings.json` lets `node oj.mjs` run
  without asking, and stops the AI from editing the app, database, pipeline and extension code.
- It asks before running `python3 pipeline/run.py`; allow it (it reads the job boards online).

**Codex**

- It reads `AGENTS.md` and `.agents/skills/`. Once you trust the project, `.codex/rules/oj.rules` lets `node oj.mjs`
  run without asking.
- Codex's default sandbox has no network. If it says `web_not_running` while the app is running, that is why: let the
  command run outside the sandbox, or turn on network access for the workspace in its settings.
- "Refresh jobs" needs the internet too. Allow `python3 pipeline/run.py` when it asks, or run that one command in your
  own terminal and then let it import.

**Antigravity**

- Start a conversation with **New Project → Add Folder** and pick this folder. It reads `.agents/skills/`.
- In its default Auto mode it runs commands directly; when it stops to ask, allow it.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| The AI says `web_not_running` | The app is not running: run `npm run dev` in the project folder and keep it open. If it is running, see the Codex sandbox note above. |
| `npm install` prints yellow `npm warn` lines | Fine. Only `npm error` means it failed. |
| The terminal says `Port 3000 is in use ... using 3001` | The app moved to another port. Open the address after `Local:`; your AI finds it on its own. |
| The fetch ends with `boards read 0/...` and says it could not reach the job boards | This computer (or your AI tool's sandbox) has no internet: offline, a proxy or VPN, or the Codex sandbox. Nothing was written; do not import. Run it again once you are online. |
| A few dozen boards fail during a fetch | Normal: timeouts, or companies that moved to another system. The next run tries them again. |
| `python3: command not found`, or Windows opens the Store | Install Python 3.9 or newer from python.org. On Windows, use `py pipeline/run.py`. |
| `node oj.mjs jobs import` says `no_file` | No fetch yet. Run `python3 pipeline/run.py --limit 300` first. |
| The AI's resume keeps being refused (`check_failed`) | It wrote something your facts do not say. If it is true, add the fact in your profile and let it try again; if not, it must change the wording. |
| "Want" asks whether to add one more | You reached your daily goal (10 unless you change it on the Profile page). Go on if you want to, or tell it not to ask again today. |
| "Download PDF" does not work | The resume header has no name or email, or the resume runs over one page. Follow the note on the page. |
| The extension does nothing | Check it is on in `chrome://extensions` and reload the application page. It works in desktop Chrome on Greenhouse, Ashby and Lever forms (Workday only when its experimental option is on, see `extension/README.md`). |
