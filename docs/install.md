# Installation and setup

[中文](install.zh-CN.md) · [README](../README.md) · [User guide](guide.md)

The long version of the README's quick start: each step, what you should see, and what to do when it differs.

## 1. Run the web app

You need a Mac and [Node.js](https://nodejs.org/) 20.9 or newer. This version is made and tested on macOS; Windows
support is planned, and Linux is not tested.

**Get the code**, one of two ways:

- **With Git** (updating later is one command). Run the commands below, one at a time.
- **Without Git**: press the green **Code** button, then **Download ZIP**, and double-click the file to unpack it. Move the
  unpacked folder to where you want to keep it. In a terminal, type `cd ` (with the space), drag the folder in, and press
  Enter. Then go on from `npm install`.

<pre lang="bash">git clone https://github.com/ChefZihengChen/offertower.git<!-- privacy-scan: allow --></pre>

```bash
cd offertower
```

```bash
npm install
```

A few yellow `npm warn` lines may show up during the install (for example `ERESOLVE overriding peer dependency`).
They are fine; only `npm error` means the install failed.

```bash
npm run dev
```

When the terminal shows `Local: http://127.0.0.1:3000`, open that address in your browser. It opens straight into
the app; there is no sign-in page. Keep this terminal window open: closing it stops the app. Use a second terminal for
the next steps.

- **Jobs** (the job library) first shows **50 fictional sample jobs** (the companies are made up and every link points to
  `example.com`), so you can learn how it works.
- The app only listens on 127.0.0.1, this computer's own address. No other computer can reach it.
- To stop it, press `Ctrl+C` in the terminal. To erase all your data, follow
  [How to delete everything](guide.md#how-to-delete-everything).
- If another program is using port 3000, the app moves to 3001 or the next free port by itself, and the terminal says
  `Port 3000 is in use ... using available port 3001`. Open the address shown after `Local:`; your AI finds it on its
  own too. To pick a fixed port: `npm run dev -- --port 3100`.

## 2. Connect your own AI

Reading your old resume, recording your experience and writing resumes need AI. That work goes to the AI coding tool
you already use on this computer, on your existing subscription, so the app needs no API key. **Keep the web app
running** (`npm run dev` from step 1) the whole time.

No AI tool on this computer yet? Install [Claude Code](https://code.claude.com/docs/en/quickstart) or
[Codex](https://developers.openai.com/codex/cli) and sign in with your subscription.

There are two ways to put your AI to work:

- **In a chat** (Claude Code, Codex or Antigravity). You open the tool in this folder and talk to it. It talks to the
  app only through one small command in the repository root, `node oj.mjs`. You can set up your profile this way from
  start to finish.
- **From the page** (Claude Code or Codex). You press **Tailor materials** on a job, and the app starts that tool on
  your computer in the background. The tool gets text and gives back text: in these runs it cannot read files, go
  online or run commands. The page looks for the `claude` or `codex` command, or the Codex inside the ChatGPT desktop
  app on a Mac. It must be signed in with your subscription. If both are there, choose one on the **Settings** page
  under **AI for tailoring**.

Either way, the app checks every resume and answer against your facts: anything with a number, employer, title, date
or tool you never stated is sent back for a rewrite and never shows up on the page.

To check the connection yourself first: with the app running, open a second terminal in the project folder and run

```bash
node oj.mjs doctor
```

`"web": "running"` means it is connected; `NOT DONE (web_not_running)` means the app is not running.

You can talk to your AI in English or Chinese.

### Claude Code

1. Open Claude Code **in this project folder** (`cd offertower`, then run `claude` in the terminal, or open the
   folder in the desktop app).
2. The first time, it asks whether you trust the folder: choose to trust it. The repository's `.claude/settings.json`
   then lets `node oj.mjs` run without asking each time, and stops the AI from changing the app's code and database
   files.
3. Say **start**. Give it your old resume (drop the file in, give its path, or paste the text), and answer one question
   at a time: what you look for, the detail your resume leaves out, and what almost every form asks. You can stop any time
   and say **go on setting up** later.
4. The base resume that passed the check is shown in the chat, and on the **Profile** page, under **Resume**.

Rather click than chat? The same setup is on the web page, under **Set up your profile** (it uses Claude Code or Codex in
the background). Both share one progress, so you can change over in the middle.

### Codex

1. Open Codex in this project folder (Codex in the ChatGPT desktop app, or `cd offertower` then `codex` in the
   terminal). It reads `AGENTS.md` in the repository root and the steps in `.agents/skills/`.
2. Say **start**, then as above.
3. The first time it runs `node oj.mjs ...`, Codex may ask for permission: allow it. To stop the prompts, trust this
   project (the repository's `.codex/rules/oj.rules` only takes effect once the project is trusted, and lets
   `node oj.mjs` run without asking).
4. If it says it cannot reach the app (`web_not_running`) while `npm run dev` is clearly running, Codex's sandbox is
   blocking the network: let that command run outside the sandbox, or turn on network access for the workspace in
   Codex's settings.
5. **Refresh jobs** needs the internet to read the job boards, and Codex's default sandbox has none: when it asks
   whether to allow `python3 pipeline/run.py`, allow it (outside the sandbox), or run that command yourself in a
   terminal and then ask it to import.

### Antigravity

1. Start a new conversation in Antigravity and choose **New Project → Add Folder**, then pick this project folder.
2. Say **start**, then as above. Antigravity reads the steps in `.agents/skills/`.
3. In the default Auto mode, commands like `node oj.mjs` run directly. If it stops to ask for permission, allow it.
4. The page cannot start Antigravity, so **Tailor materials** needs Claude Code or Codex. With Antigravity alone, do
   the tailoring in the chat: say **apply to 5 jobs**, or paste a posting and ask for the application materials.

## 3. Get real jobs

Tell your AI: **refresh jobs**. It runs these two steps (you can also run them yourself in the project folder):

```bash
python3 pipeline/run.py --limit 300
```

```bash
node oj.mjs jobs import
```

- You need Python 3.9 or newer: run `python3 --version` in a terminal to check. If you have none, install it from
  [python.org](https://www.python.org/) (macOS may also offer to install its command line tools: accept). On Windows
  the command is `py`, not `python3`: `py pipeline/run.py --limit 300`.
- Fetching jobs needs the internet. If the run ends with `boards read 0/...` (not one job board answered), this
  computer (or the AI tool's sandbox) cannot reach the internet: check the network, proxy or VPN and run it again.
  There is nothing to import from that run.
- `--limit 300` reads 300 job boards first, which takes a few minutes. Without it, it reads all of them: about ten
  minutes the first time, depending on your connection. If it stops half way, run it again and it carries on; later
  runs are much faster.
- After the first import of real jobs, the fictional sample jobs are removed (the ones you saved stay). Sample jobs are
  for practice: no materials are made for them.
- It costs nothing: postings are read by rules on your computer. See `pipeline/README.md`.

## 4. Add the browser extension (optional, 1 minute)

1. Open `chrome://extensions` in desktop Chrome.
2. Turn on **Developer mode** (top right).
3. Press **Load unpacked** and pick the `extension` folder of this project.

Then press **Auto-fill application** on a finished job: the company's form opens, the extension fills it in, you check it,
and you press Submit yourself. What it fills and what each mark means: [`extension/README.md`](../extension/README.md).

## If something goes wrong

More in the [user guide's troubleshooting](guide.md#troubleshooting).

- **The AI says `web_not_running`**: the app is not running, or it is on another port. Run `npm run dev` in the
  project folder and keep it running.
- **The AI's resume keeps being sent back**: read the error it got. Usually it wrote something that is not in your
  facts. Add the real experience on the **Profile** page, then ask it to try again.
- **Start over**: stop the app, delete `web/.devdata/` and `.oj/`, then `npm run dev` again.
- **`git status` shows changes to `package-lock.json` after `npm install`**: different npm versions write the lock
  file slightly differently. It does not affect anything.
