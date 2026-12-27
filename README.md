<p align="center"><img src="docs/images/banner.en.png" width="100%" alt="OfferTower. Find US jobs that fit, apply with a resume that is true. Screens of the job library and of an application form filled in by the browser extension."></p>

<p align="center">
  <a href="LICENSE"><img alt="AGPL-3.0 license" src="https://img.shields.io/badge/license-AGPL--3.0-1447e6"></a>
  <img alt="Runs on macOS" src="https://img.shields.io/badge/platform-macOS-1447e6">
  <img alt="Node.js 20.9+" src="https://img.shields.io/badge/Node.js-20.9%2B-1447e6">
  <img alt="Works with Claude Code, Codex and Antigravity" src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Antigravity-1447e6">
</p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

# OfferTower

**A job search assistant for international students and new grads looking for work in the US.** It finds the jobs that fit
you and shows what is known about sponsorship, has your own AI write a resume for each one, fills in the application
form, and keeps track of the replies. It runs on your own computer, on the AI plan you already pay for.

[Quick start](#quick-start) · [How it works](#how-it-works) · [User guide](docs/guide.md) ·
[Your data](#your-data) · [What it supports](#what-it-supports-today)

## Why OfferTower

- **Sponsorship is checked up front.** Every job is tagged with what its posting says about sponsorship and the
  employer's past H-1B record. If you need sponsorship, jobs that rule it out are left out of your list.
- **Nothing on your resume is made up.** Your experience is kept as single facts, each traced to your own words. A line
  with a number, employer, title, date or skill you never stated is sent back for a rewrite.
- **You stay in charge.** The app never submits an application: you check the form and press Submit. You can stop all AI
  work with one button, undo what it changed, and read a log of what it did.
- **Your data stays with you.** No account and no server of ours. Your profile and resumes sit in a database on your computer, and the
  code is open for you to read.
- **No extra bill.** The writing is done by Claude Code, Codex or Antigravity on your existing plan. No API key needed.

## How it works

The person, companies and jobs in these pictures are fictional.

### 1. Tell it about yourself, once

Hand in your old resume and answer one question at a time, in a chat with your AI or on the web page. You get a set of
facts, a one-page base resume, and saved answers to what almost every form asks. The small grey numbers show which fact
each line rests on; they do not print.

<img src="docs/images/resume.en.png" width="100%" alt="The base resume on the Profile page, checked against the facts, with a small number after each line for the fact it rests on">

### 2. See the jobs that fit, best match first

Your computer reads the public job boards of 6,700+ companies and ranks the jobs by your roles, level, skills, places and
major. Each job says why it fits, what the posting says about sponsorship, and what the employer filed before.

<img src="docs/images/job.en.png" width="100%" alt="A job's details: the match score, the employer's H-1B approvals by year, what the posting asks for, and what the score looks at">

### 3. Press one button for the materials

**Tailor materials** starts your own AI in the background. It writes a resume for that posting, the written answers on its
form, and a cover letter when the form has a place for one. A second pass reviews the draft, then the app checks it
against your facts. One job usually takes a minute or two.

<img src="docs/images/ready.en.png" width="100%" alt="Finished jobs on the Ready to apply page, each with Open link and Auto-fill application">

### 4. Let the form fill itself in, then submit it yourself

The Chrome extension uploads the resume and fills in the form. Yellow marks what to check, red marks what only you can
answer. **You press Submit, always.**

<img src="docs/images/fill.en.png" width="100%" alt="An application form filled in by the extension: answers to check are marked in yellow, one question left to the user in red, and a panel lists them all">

### 5. Know where every application stands

Connect Gmail if you like (optional, off by default): your AI reads the replies, and the app moves each job to assessment,
interview or rejected. It can only read your email, and you can undo every change.

<img src="docs/images/track.en.png" width="100%" alt="Applications whose status was changed from an email, each with the email's subject and an Undo link">

## Quick start

You need a Mac, [Node.js](https://nodejs.org/) 20.9 or newer, and one AI tool signed in with your plan:
[Claude Code](https://code.claude.com/docs/en/quickstart), [Codex](https://developers.openai.com/codex/cli) or Antigravity.

**1. Start the app.** In a terminal:

<pre lang="bash">git clone https://github.com/ChefZihengChen/offertower.git<!-- privacy-scan: allow -->
cd offertower
npm install
npm run dev</pre>

Open the address shown after `Local:` (usually `http://127.0.0.1:3000`) and keep the terminal open. You see 50 fictional
sample jobs first, so you can look around.

**2. Set up your profile.** Open the `offertower` folder in your AI tool and say **start**. Rather click? Press **Set up your
profile** on the page (with Claude Code or Codex).

**3. Get real jobs.** Tell your AI **refresh jobs**. This step needs Python 3.9 or newer.

**4. Add the extension** (optional): in Chrome, open `chrome://extensions`, turn on Developer mode, press **Load unpacked**
and pick the `extension` folder.

No Git, or something looks different? [Installation and setup](docs/install.md) has every step, the notes for each AI tool,
and fixes for common problems.

### Things to say to your AI

| Say | What happens |
| --- | --- |
| **start** | Sets up your profile and base resume; **go on setting up** picks it up later |
| **refresh jobs** | Reads the job boards and updates your library |
| **apply to 5 jobs** | Suggests a list, asks you once, then writes the materials |
| *paste a job posting* | Writes the resume and answers for that job |
| **keep "why this company" to two or three sentences** | Remembers how you want things written |

## What it supports today

This is an early version.

- **Computer:** macOS. Windows support is planned; Linux is not tested.
- **AI tools:** Claude Code and Codex, in a chat or from the page. Antigravity, in a chat only.
- **Job sources:** Public boards of 6,700+ companies, mostly on Greenhouse, Lever and Ashby. 48 big companies such as NVIDIA, Amazon and Google come from [public data](#data-sources). You can add any other job by pasting it.
- **Form filling:** Greenhouse, Lever and Ashby, in desktop Chrome. Workday in beta: basic fields only.
- **Email tracking:** Gmail, on a Mac, with Claude Code or Codex.
- **Language:** The app and extension are in English and Chinese. Resumes and answers are written in English.

## Cost

The app is free. Each **Tailor materials** uses some of the Claude, ChatGPT or Antigravity plan you already have; browsing
and saving jobs use none. If your plan runs out, work pauses and goes on when you press **Resume**. Paying by API is off
unless you turn it on yourself: read [Before you pay by API](docs/api-billing.md) first.

## Your data

- **On your computer:** your profile, facts, resumes and applications. The project has no server and collects nothing.
- **What your AI tool sees:** the text it needs for the job you give it, sent to its own provider under that tool's terms.
  For **Tailor materials** that is the posting, the form's questions, your facts and your base resume, without the name,
  email and phone in your resume header and without your visa answers. In a chat, it can read your whole profile.
- **What a company sees:** what is filled into its form. Some hiring systems receive your resume as soon as it is uploaded,
  before you press Submit.
- **Voluntary answers** (gender, race and the like): the saved ones are never shown to your AI, and every one can be declined.

The guide lists [every place your data is kept](docs/guide.md#where-your-data-is) and
[how to delete everything](docs/guide.md#how-to-delete-everything). Found a privacy or security problem? Please report it
privately, as described in [SECURITY.md](SECURITY.md).

## Data sources

- **Job boards:** read directly from each company's public board by your computer. When a site shows a bot check, this
  program skips it.
- **Big companies:** from the public job data that [Stapply](https://stapply.ai) collects and publishes. On by default; you
  are asked before the first download (about 200 MB) and can turn it off. Stapply uses browser-simulating tools on Workday,
  Meta and Tesla to get past those sites' bot checks; this program does not, it only downloads the files Stapply already
  published. [More about these jobs](docs/guide.md#big-company-jobs-on-by-default-you-can-turn-this-off).
- **Sponsorship records:** the public USCIS H-1B Employer Data Hub, FY2021–FY2023. They show that an employer sponsored
  before, not that this job will. [How the tags are decided](docs/guide.md#how-the-sponsorship-and-opt-tags-are-decided).

## Learn more

- [Installation and setup](docs/install.md): every step in detail, for each AI tool
- [User guide](docs/guide.md): a typical week, limits on accuracy, updating, troubleshooting
- [How the pieces fit together](docs/architecture.md): for contributors
- [Changelog](CHANGELOG.md)

## Contributing

Bug reports and ideas are welcome in English or Chinese: open an [issue](../../issues). To work on the code, start with
[CONTRIBUTING.md](CONTRIBUTING.md); everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). The web app is
Next.js with an embedded database (`web/`, `db/`), the job reader is plain Python (`pipeline/`), and the extension is plain
JavaScript (`extension/`).

## Disclaimer

- OfferTower is an independent open-source project. It is not affiliated with, endorsed by or sponsored by
  Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Stapply, or any employer whose jobs it shows. Their names are used
  only to say which sites the app works with, and they belong to their owners.
- The browser extension is a tool for filling in forms by hand, faster. You choose the jobs and start applying yourself;
  the extension types answers from your profile and your AI's drafts into the fields you would fill anyway, so you do
  not have to type the same details again and again. That also makes long, repetitive forms easier for people who find
  them hard to type out. It never clicks Submit, Next or an agreement. Voluntary self-identification questions (gender,
  race and the like) are filled only with the fixed answers you set in your profile (by default "Prefer not to say")
  and are marked for you to check; on Workday they are always left to you. Filling a form uploads your resume first,
  and some hiring systems receive it before you click Submit. You check every field and send the form yourself.
- The app reads public job listings and fills in forms on your own computer, when you ask it to. You are responsible
  for using each site within its own terms of use.
- Workday support in the extension is a beta that fills only basic fields, and you can switch it off in the extension's
  settings. If Workday, or any other job site or hiring system, asks us to stop supporting it, we switch that support
  off in the next release. Site owners can reach the maintainers through this repository's issues.
- You are responsible for what you submit. Your AI writes from the facts you gave and the app checks every line against
  them, but you must read every resume and answer before you send it.
- Job listings are collected automatically and may be out of date, duplicated or wrong. Check the company's own site
  before you apply.
- Your profile, facts and resumes stay on your computer. This project has no server and collects nothing. When you ask
  your AI tool to work, it handles what it reads under that tool's own terms.
- Nothing here is legal, immigration or career advice.

## License

Copyright (C) 2026 Zane (@ChefZihengChen). OfferTower is under the [GNU AGPL, version 3 only](LICENSE).

- You may use it, change it and share it, also commercially.
- If you give your version to others, or let people use a modified version over a network, offer them its full source code under
  the same license, and keep the credit in [NOTICE](NOTICE).
- The name and logo are not part of the license. "Based on OfferTower" is fine; looking like the official project is
  not: [TRADEMARKS.md](TRADEMARKS.md).
- Version 0.1.0 and earlier were released under the MIT License and stay available under it.

This is a summary; the license text is what counts. Provided as is, with no promise about job search results; you are
responsible for what your resume says and what you submit. Data and software from others, and their terms: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
