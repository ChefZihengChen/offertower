# User guide

[中文](guide.zh-CN.md) · [README](../README.md)

For people who already have the web app running and their own AI connected, as in the [README](../README.md). It only
describes what the code does today.

## A typical week

**The first time (about half an hour)**

1. In the project folder, run `npm run dev` and keep that terminal open.
2. Set up in one of two places; each does all of it, and you can change over at any point and go on where you were:
   - **In a chat**: open this folder in Claude Code, Codex or Antigravity and say "start". Drop your old resume in, or
     paste it, and answer one question at a time.
   - **On the web page**: open the app and press "Set up your profile", then upload your old resume and click through.

   Either way your experience becomes "facts", you are asked for the detail your resume left out, a base resume is
   written, and the questions almost every form asks (pay, start date, relocating and so on) are answered once. See the
   resume on the Profile page, under "Resume".
3. Tell your AI "refresh jobs". It runs `python3 pipeline/run.py` to read the job boards, then `node oj.mjs jobs
   import` to load them into the app. The first import of real jobs removes the fictional sample jobs (samples you
   saved stay).

**Whenever you look for jobs (10 to 20 minutes)**

1. Refresh jobs: tell your AI "refresh jobs"; once a day is enough. Boards read in the last 20 hours are skipped, so a
   second run is quick.
2. Open "Jobs" (the job library). It holds every open job that fits what you look for (your roles, places, kind of
   job and sponsorship answer), best match first, 30 to a page. There is no daily limit and no daily goal. Each job
   says why it fits (role, place, skills, sponsorship record and so on). Type a job title or a company to search, or
   change the place, sponsorship, direction or level to look wider than your profile. "Only jobs I haven't handled"
   hides the ones you already saved, tailored, applied to or marked "Not a fit".
   The match score (out of 100, an estimate used only for the order) looks at direction most, then level,
   then skills, then place and major. A job in a direction near one you chose counts in part. Jobs like the ones you marked "Not a fit",
   and older postings, score lower. "Details" › "What the score looks at" shows how well each part fits.
3. For each job, press one of three:
   - "Tailor materials": you want to apply. Your AI starts writing at once (see the next section).
   - "Save": not sure yet. The job goes to "Saved" and uses none of your plan. Come back later and tailor one, or press
     "Tailor all".
   - "Not a fit": it leaves the list. "Not a fit (N)" at the top of the list shows them again, and you can undo.
4. Finished jobs show up in "Ready to apply". "See materials" shows the resume and the answers. Each job has two ways to
   go on:
   - "Open link" opens the posting, and you fill in the form yourself, with the Copy buttons next to the answers.
   - "Auto-fill application" opens the company's form and the extension fills it in. "Start auto-fill (N jobs)" lines up
     every job it can fill; 5 forms are open in the browser at a time, and when you send or close one, the next opens by
     itself. Each form is filled when you switch to it.

   Before anything is written, the app works out what the application asks for, and the job's page says it ("This application
   asks for: ..."). Only that is written: the form's own questions, and a cover letter only when the form has a place for one
   (read it, change it and download it with your materials; the extension uploads it). When the form can't be read ahead
   (Workday, a pasted posting), the usual set is made: the resume, "Why this company" and "Why you fit", and a cover letter
   when the posting asks for one or the job is on Workday. A transcript or portfolio the posting asks for is named there for you
   to bring; the AI never writes it.

   Filling in a form uploads your resume first (and the cover letter); some hiring systems receive these files before you click Submit.
5. If the extension cannot fill a form (it is not installed, or the company wants an account first), the page says why
   and what to do instead.
6. Check what is yellow (filled from your profile, or chosen by your AI) and answer what is red. Signatures, dates,
   agreements, captchas and sign-ins are left to you as well.
7. You press Submit yourself. Then press "I applied" in the app (the extension records it for you when it sees the
   success page). You can undo a wrong mark. The job moves to "Applications".

To keep the extension from filling forms, choose "Prepare materials only" under "What you let it do" on the Settings
page, or tell your AI: the app then hands it nothing. The other way round, when your AI asks to go from materials only to
filling forms, a small window opens on your Mac and only your own click on "Allow" counts; if no window can be shown,
change it in Settings.

For a job you found elsewhere, use "Add a job" at the top: public links on Greenhouse, Lever and Ashby are read
directly; when another site cannot be read, paste the whole posting. LinkedIn links are never read: always paste. Then
press "Tailor materials" or "Save".

## What "Tailor materials" does

- The app starts the Claude Code or Codex on your computer, in the background, on your own plan. You do not need to
  open it. If neither is found, the page says so and the job stays where it was. If you have both, pick one on the
  Settings page, under "AI for tailoring".
- The AI gets text and gives back text. In these runs it cannot read files, go online or run commands. If it tries, it
  is stopped and nothing is kept.
- It writes a draft, a second call to the AI reviews the draft against your facts without seeing how it was written,
  and the app runs its own check. Lines that do not pass are rewritten. After 4 rounds without passing, the job says
  "Not finished" and nothing is kept.
- One job usually takes a minute or two. Two are written at the same time; the rest wait in line.
- You are in charge: "Pause" stops at once and keeps the draft, "Resume" goes on from there, "Undo" stops it and puts
  the job back where it was (Saved, or undecided). "Pause all" and "Resume all" are on "Ready to apply".
- If you stop the app, unfinished jobs go on when you start it again. Paused ones stay paused.
- If your plan runs out or your AI tool is signed out, everything pauses, and the page says why. Press "Resume" when it
  is fixed.

**In a chat instead.** This works with Claude Code, Codex and Antigravity, opened in this folder:

- "apply to 5 jobs today" (1 to 30): your AI shows you a list, asks once, then writes the materials.
- Paste a posting and ask for the application materials.
- "tailor #12": one job. The number is at the end of the address of that job's materials page (`/apply/12`).
- "tailor all my jobs": the jobs already picked in a chat and not written yet, and those the page did not finish. Saved
  jobs are not included; for those, press "Tailor all" on the page.

A job the page is working on is left alone by the AI in the chat. To do it in the chat, press "Pause" on the page first.

## Changing how your materials are written

The resume and the short answers each follow a short writing list, under "Writing" on the Settings page. Click an item
to change it; you can also add, delete, or go back to the defaults. Or tell your AI, for example "keep why company to
two or three sentences", and it adds that to the list. The page marks what your AI added.

- The lists only say how to write: how much, in what order, how long, what to keep. The grey box under each list holds
  the rules that keep the AI from making things up. They cannot be changed, and they win when the two disagree.
- The lists apply to materials written from then on. Finished materials do not change by themselves; to rewrite one,
  press "Tailor again" on it.
- To add experience, papers, certificates and other facts, go to "Profile". Papers go under "Publications"; if no kind
  fits, give it a name of your own.

## Following up by email (optional, on a Mac)

The Applications page works without email: change each status yourself. If you want help, your own Claude Code or Codex can
read your Gmail for replies about jobs you applied to.

- **Connect**: first connect Gmail in Claude Code or Codex itself (its own connector settings). Then press "Sync email" on
  Applications. The first sync reads the last 30 days; later ones read only what came since the last one.
- **Every day by itself**: off until you turn on "Check email in the background" in Settings, under "Email tracking". It
  runs at 7:00 unless you pick another time, also when the app is closed. If you do not open the app for 30 days, it stops
  reading until you do.
- **What changes**: a job it can match is updated and marked "Changed from email", with an Undo. When it cannot tell which
  job an email is about, it asks you to pick.
- **What it may do**: read only. It cannot send, delete or change email. It uses your own AI plan.
- **Stop**: "Disconnect email" in Settings turns the daily check off and deletes what this computer keeps for syncing. Gmail
  stays connected in your AI tool; disconnect it there too if you want.

## Updating to a new version

1. Stop the app (`Ctrl+C`), run `git pull` in the project folder, then `npm install` and `npm run dev`. If you downloaded
   the ZIP, see below.
2. If you added the extension, open `chrome://extensions` and press the reload button on Open JobHunt; the version
   should read 0.6.4 or newer.
3. Refresh any Open JobHunt page that is already open.

**If you downloaded the ZIP**, `git pull` does not work. Your data is inside the old folder, so do not delete it or let the
new one replace it.

1. Stop the app (`Ctrl+C`). Download the new ZIP, unpack it, and put the new folder next to the old one under another name.
2. In a terminal, go into the **new** folder and copy your data over, with the old folder's real path in place of
   `/path/to/old-folder`:

   ```bash
   cp -R "/path/to/old-folder/web/.devdata" web/
   ```

   ```bash
   cp -R "/path/to/old-folder/.oj" .
   ```

   If the second one says `No such file or directory`, you have no drafts there; go on.
3. Run `npm install` and `npm run dev` in the new folder, and check that your profile and jobs are there. Open your AI tool
   in the new folder from now on.
4. If you added the extension, remove the old one in `chrome://extensions` and load the `extension` folder of the new one.
5. Delete the old folder only when all of this works.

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
   H-1B later. In the job library, the sponsorship filter can show only jobs with this tag.

The postings are read by rules (regular expressions) on your computer, for free.

If you said you need sponsorship, the job library leaves out jobs tagged "Posting says no sponsorship" and "Citizens or
clearance only". You can lift this with the sponsorship filter above the list.

## Sponsorship on F-1
On F-1 (in school, OPT or STEM OPT) a form that asks whether you need sponsorship now or in the future is always
answered Yes, whatever your profile says under sponsorship: OPT and CPT end, and staying in the job after that usually
takes an employer's sponsorship. A question about today only is answered by whether you have permission to work today.
Not planning on an H-1B, or on staying long, is your own plan: it is written on no form, and a question about how long
you mean to stay is left to you. For you, the answer in the profile only decides whether the job library leaves out
jobs that do not sponsor.

## The "authorized to work in the US" question for F-1 students
If your status in the profile is "F-1 student", the profile asks one more thing: has your CPT or OPT been approved?
Choose Approved, Not yet or Not sure. Only "Approved" lets the app answer Yes to "Are you legally authorized to work in
the US?" on application forms. With Not yet, Not sure, or no answer, that question is left blank and marked red for
you to answer yourself; the app never fills a No for you. CPT is approved by your school; OPT counts only once USCIS
has approved it and the start date on your EAD has come. If you are not sure, choose Not sure and ask your school's
international student office. This is not legal advice. You can pick it on the page, or just tell your AI (for example "my CPT is
approved"): it records what you said and tells you what it recorded; if you have not said, it asks you and never
guesses. Changing your
status to anything other than "F-1 student" clears it.

## Limits on accuracy

- **Rules misread.** Postings are written in many ways: the rules can miss a "no sponsorship" sentence or take
  another sentence for one. Open the job and read the sentence the tag rests on (the job page quotes it).
- **The sponsorship record is old.** The public data ends at FY2023 and covers the whole company, not one job. Many
  approvals does not mean this job sponsors.
- **Company names often do not match.** Companies often file under another legal name, so "no record" does not mean
  "does not sponsor".
- **Three job systems by default.** Only the public boards of 6,700+ companies on Greenhouse, Lever and Ashby are read.
  Companies on Workday and other systems are not in the list. Some big ones, such as NVIDIA, Amazon and Google, are
  added from public data (next section); for the rest, use "Add a job", or add a company's
  Workday or SmartRecruiters board to `pipeline/boards.json` yourself (`pipeline/README.md` says how).
- **Filters can be wrong.** Senior roles are judged by the title, degree and years by the posting's text: a job that
  fits you can be left out, and one that does not can stay.
- **Resumes use only your facts.** The app refuses numbers, employers, titles, dates and tools that are not in your
  facts, so what a posting asks for and you do not have goes into the "gaps", never into the resume.
- **This is not legal advice.** Ask your school's international student office (DSO) or an immigration lawyer about
  status and sponsorship.

## Big-company jobs (on by default, you can turn this off)

Some big companies cannot be read by this program. They are added from the public job data that Stapply collects and
publishes. No Stapply account or key is needed.

- **When**: once your profile is set up and the first real jobs are in, the first time you open the job library each day. The app looks
  at a small list file. If there is something new, a pop-up asks whether to download it and nothing downloads until you press "Download"; if not, you see nothing. No
  download starts while no page is open. Telling your AI "refresh jobs" does not download it, and neither does the app when
  automatic updates are off (`OJ_AUTO_REFRESH=0`).
- **The pop-up**: first it asks, with the size, the reason and about how long; "Download" (the default button) starts it. After that, "Continue in the background" (Esc or a click outside does the same) leaves a small progress bar at the top of the job library. "Not
  today" (Esc or a click outside, in the question) stops until tomorrow. "Never download" stops for good. Tick "Update automatically from now on, without this pop-up" to see only the small bar from then
  on; Settings brings the pop-up back.
- **How long**: about 200 MB the first time, usually less later. The download takes a few minutes; then the jobs are sorted and
  added to your library, which takes a few more. The page shows which of the three steps it is at. Leave the terminal window
  that runs the app open. When it is done you can search the jobs right away; a green line in the library says how many came in, and a button sorts the list again.
- **Which jobs**: 48 companies; press "See all companies" for the list. US jobs only, and the first time only those posted in
  the last 30 days or with no date.
- **What is different**:
  - The job's details say "From Stapply's public data" with the date of the
    data; check on the company site that the job is still there before you apply. When a posting has no date, the page does
    not say how long ago it was posted.
  - You can read these jobs and tailor a resume to them, but you fill in most of the application forms yourself. On Workday the
    extension fills basic fields only (in beta, on by default; you can switch it off in the extension's settings). The extension does not
    support the companies' own sites, such as Amazon and Google.
- **Your information**: your profile and resume are never sent. The jobs are filtered on your computer only, and this project
  does not pass them on.
- **How Stapply collects it**: it uses browser-simulating tools on Workday, Meta and Tesla to get past those sites' bot
  checks. This program does not do that: it only downloads the files Stapply already published, and when it meets a bot
  check while reading a job board itself, it skips the board.
- **Turning it off**: press "Never download" in the pop-up, or "Turn off" under "Big-company jobs" in Settings. The page first
  says how many jobs go and how many stay, and a second press does it; with nothing to remove it is off at once. Jobs you
  marked Want, Applied or Not a fit stay but are no longer updated. Turning it back on downloads the data again.

## Where your data is

All of it is on this computer, and none of it goes into Git. Everything but email tracking is in the project folder:

| Where | What |
|---|---|
| `web/.devdata/` | The local database: profile, facts, resumes, saved jobs, half-written drafts, finished materials, form answers, imported jobs; also the AI's token `agent-token` and the app's address `agent-url`. |
| `.oj/` | Drafts (JSON) your AI writes in a chat before handing them to the app; they can hold your old resume's text. |
| `pipeline/out/` | The fetched jobs, which the app imports. |
| `pipeline/.work/` | The fetch cache. Delete it to read every board again. |
| The browser extension | Application packs stay in the browser session only, at most 6 hours, cleared when the browser closes. |
| `~/Library/Application Support/open-jobhunt/mail/` | Only after you connect email, and **outside the project folder**: the sync settings, the jobs you applied to (company, title, date, status) and a record of the runs. No email text. |
| `~/Library/LaunchAgents/com.open-jobhunt.mail.plist` | Only while the daily email check is on, also outside the project folder: it tells the Mac when to run the check. |

The app does not connect to any AI service and asks for no key. What your AI sees depends on how you use it:

- **You press "Tailor materials".** The app starts your AI tool and gives it the posting (with the company, title and
  link), the form's written questions, your facts and the text of your base resume. Your tool sends this to its own
  provider, under its own terms. The app does not give it the name, email and phone in your resume header, your answers
  about visa and sponsorship, or your voluntary answers (gender, race and the like).
- **You work in a chat.** Your AI can read your whole profile, including the resume header and visa status. This, and what
  you type in the chat, also goes to its provider. The voluntary answers on file are never shown to it; if you give them in
  the chat while setting up, that message passes through it (it says so first, and every question can be declined).
- **You set up on the web page.** The app starts your AI tool to read your old resume, ask about your experience and
  write the base resume. It gets the resume's text (with whatever contact details are on it), what you type about your
  experience, your facts and the kinds of work you look for. It does not get your status, sponsorship, pay or voluntary
  answers: you click those, and they stay in the local database.

- **You connect email.** Your AI tool searches and reads your Gmail, so what it reads goes to its provider, together with the
  list of jobs you applied to. The app keeps one sentence about what happened, the email's subject and date, and the
  company, job title and key day (an interview, say) it names; never the text of the email.

Your facts are sent as they are written. If a fact holds your name or an email address, for example in a paper's author
list, it goes along. Keep contact details in the resume header, not in the facts.

## How to delete everything

1. If you connected email, press "Disconnect email" in Settings, under "Email tracking", **first**. The daily check runs
   outside the project folder, so deleting the project alone does not stop it. Already deleted the project? Run this in a
   terminal:

   ```bash
   launchctl bootout gui/$(id -u)/com.open-jobhunt.mail; rm -f ~/Library/LaunchAgents/com.open-jobhunt.mail.plist; rm -rf ~/Library/"Application Support"/open-jobhunt
   ```

2. Press `Ctrl+C` in the terminal running the app.
3. Delete the folders `web/.devdata/`, `.oj/`, `pipeline/out/` and `pipeline/.work/`.
4. If you added the extension, remove "Open JobHunt" in `chrome://extensions`.
5. Your conversations with the AI are kept by Claude Code, Codex or Antigravity; delete them there. For jobs started
   with "Tailor materials", the app tells the tool not to save the conversation on this computer.
6. To remove the program too, delete the whole project folder.

To start over instead, do steps 1 to 3, then run `npm run dev` again.

## Notes for each AI tool

**Claude Code**

- Choose "trust" the first time you open the folder. The repository's `.claude/settings.json` lets `node oj.mjs` run
  without asking, and stops the AI from editing the app, database, pipeline and extension code.
- It asks before running `python3 pipeline/run.py`; allow it (it reads the job boards online).
- "Tailor materials" uses the `claude` command, signed in with your subscription.

**Codex**

- It reads `AGENTS.md` and `.agents/skills/`. Once you trust the project, `.codex/rules/oj.rules` lets `node oj.mjs`
  run without asking.
- Codex's default sandbox has no network. If it says `web_not_running` while the app is running, that is why: let the
  command run outside the sandbox, or turn on network access for the workspace in its settings.
- "Refresh jobs" needs the internet too. Allow `python3 pipeline/run.py` when it asks, or run that one command in your
  own terminal and then let it import.
- "Tailor materials" uses the `codex` command, or on a Mac the Codex inside the ChatGPT desktop app, signed in with your
  ChatGPT account.

**Antigravity**

- Start a conversation with **New Project → Add Folder** and pick this folder. It reads `.agents/skills/`.
- In its default Auto mode it runs commands directly; when it stops to ask, allow it.
- The page cannot start it. With Antigravity alone, do the tailoring in the chat.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| The AI says `web_not_running` | The app is not running: run `npm run dev` in the project folder and keep it open. If it is running, see the Codex sandbox note above. |
| You want the new version, or the page says "Please update Open JobHunt" | Stop the app (`Ctrl+C` in its terminal), then run `git pull`, `npm install` and `npm run dev` in the project folder, in that order. If you downloaded the ZIP, see [Updating to a new version](#updating-to-a-new-version). |
| `npm install` prints yellow `npm warn` lines | Fine. Only `npm error` means it failed. |
| The terminal says `Port 3000 is in use ... using 3001` | The app moved to another port. Open the address after `Local:`; your AI finds it on its own. |
| The fetch ends with `boards read 0/...` and says it could not reach the job boards | This computer (or your AI tool's sandbox) has no internet: offline, a proxy or VPN, or the Codex sandbox. Nothing was written; do not import. Run it again once you are online. |
| A few dozen boards fail during a fetch | Normal: timeouts, or companies that moved to another system. The next run tries them again. |
| `python3: command not found`, or Windows opens the Store | Install Python 3.9 or newer from python.org. On Windows, use `py pipeline/run.py`. |
| `node oj.mjs jobs import` says `no_file` | No fetch yet. Run `python3 pipeline/run.py --limit 300` first. |
| The AI's resume keeps being refused (`check_failed`) | It wrote something your facts do not say. If it is true, add the fact in your profile and let it try again; if not, it must change the wording. |
| "Tailor materials" says Claude Code or Codex was not found | Install one of them, sign in with your subscription, and press again. In a terminal, `claude --version` or `codex --version` shows whether it is there. |
| Everything is paused and you did not press "Pause" | Your plan ran out, or your AI tool is signed out or not signed in with a subscription. The page says which. Fix it, then press "Resume". |
| A job says "Not finished" | The page gives the reason. If lines did not match your facts, add what is missing on the Profile page and try again. |
| The AI in a chat says a job is `in_progress` | The page is tailoring it. Let it finish, or press "Pause" on the page and ask again. |
| The job library looks short, or a job you expected is missing | The library only shows jobs that fit what you look for. Change the place, sponsorship, direction or level above the list to look wider, or "Clear all" to go back to your own conditions. |
| "Download PDF" does not work | The resume header has no name or email, or the resume runs over one page. Follow the note on the page. |
| The extension does nothing | Check it is on in `chrome://extensions` and reload the application page. It works in desktop Chrome on Greenhouse, Ashby and Lever forms, and on Workday forms (basic fields only, in beta, on unless you switched it off in the extension's settings; see `extension/README.md`). |
