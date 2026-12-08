# Sheet-to-Article

**Fill in a Google Sheet row. Walk away. Get a fact-checked article in Google Drive.**

Sheet-to-Article is a hands-off content automation for **Windows, macOS and Linux**. It reads rows from a Google Sheet, runs the bundled `article-pipeline` skill in [Claude Code](https://claude.com/claude-code) (YouTube research, web research, fact-checking, SEO), saves a Google Doc and a review package in Drive, and writes the links back into the same row.

> Nothing is ever published to a website. A person reviews every article.

![Sheet-to-Article demo: a row goes from Queued to Running to Done](docs/demo.svg)

`claude` · `google-sheets` · `google-drive` · `content-automation` · `seo` · `blog-automation` · `ai-writing`

---

## Why it is different

| | |
|---|---|
| **Hands-off** | Add a row, set Status to `Queued`. Rows run one at a time, top to bottom. |
| **Self-healing** | If a run fails for a real reason, a second Claude Code session reads the logs, fixes the cause and finishes the run. |
| **Survives limits** | Claude usage limit hit? The row shows *Waiting for limit* and resumes at the reset time. |
| **Survives outages** | Wi-Fi or Claude service drop? Waits, retries, wastes no attempts. |
| **Survives restarts** | Runs as a background service (Task Scheduler, launchd or systemd) and picks the row up again. |
| **Alerts** | Optional Slack, Discord or Teams message when a row is Done or Error. |
| **Fact-checked** | Claims are tied to sources; open items are listed for the reviewer. |

---

## How it works

```mermaid
flowchart LR
    A[Row added<br/>Status = Queued] --> B[Runner reads the row]
    B --> C[Claude Code runs the article-pipeline skill]
    C -->|ok| D[Google Doc + zip saved to Drive]
    C -->|failed| H[Self-heal:<br/>Claude Code reads logs, fixes, reruns]
    H -->|fixed| D
    H -->|not fixed| R[Retry, then Error with the reason]
    C -. usage limit .-> W[Waits, resumes by itself]
    W --> C
    D --> E[Links written back into the row]
```

### Self-heal in detail

When an attempt ends without a package (timeout, skill error, crash) and it is not a usage limit or a network drop, the runner starts a **self-heal run**:

1. Claude Code opens the run folder and reads `claude-stdout.txt`, `claude-stderr.txt`, `runner-row.log`, `R/log.txt`.
2. It finds the root cause and fixes it. It may edit the run folder and the installed skill. It never touches `credentials.json`, `token.json`, `.env`, or the meaning of your request.
3. It reruns the pipeline and writes the package.
4. It leaves `HEAL_REPORT.md` in the run folder: cause, change, result.

If the heal does not produce a package, the normal retry logic continues, then the row goes to **Error** with the last output. Control it in `.env`:

```ini
HEAL_ENABLED=true      # false turns self-heal off
HEAL_MAX_PER_ROW=2     # heal runs per row
```

---

## Before you start: cost, terms, defaults

- **Claude usage.** It needs a Claude Pro or Max plan. One article runs 20 to 90 minutes and uses a large share of your usage limit. When the limit is hit, rows wait and resume by themselves.
- **Terms.** Check Anthropic's usage terms for running Claude Code unattended on your plan before you leave it running 24/7.
- **Drafts, not facts.** Every article needs a human review. The software is provided as is, with no warranty on accuracy (see [LICENSE](LICENSE)).
- **Travel-flavoured defaults.** Page types (Blog, Landing, Tour, Destination, Attraction) and the writing style are written for travel and SEO content. Edit `skill/SKILL.md` and `skill/config/configuration.json` for another niche.
- **Region defaults.** `googleCountry` is `in` and `transcriptLanguages` is `en,hi` in `skill/config/configuration.json`. Change them for your market.
- **YouTube.** Some videos have no transcript. The optional `SUPADATA_API_KEY` helps.

---

## Quick start (about 1 hour)

**You need**

- [ ] A PC or Mac that stays on: Windows 10/11, macOS, or Linux with systemd
- [ ] [Node.js](https://nodejs.org) 18 or newer
- [ ] A Claude **Pro or Max** account
- [ ] A Google Sheet made from [`templates/Content-Requests-TEMPLATE.xlsx`](templates/Content-Requests-TEMPLATE.xlsx) (upload, then *Save as Google Sheets*; first tab named `Content Requests`)
- [ ] A Google Drive folder for the output
- [ ] Sheet and folder shared as **Editor** with the Google account that signs in
- [ ] Google Cloud project with **Sheets API** and **Drive API** enabled
- [ ] OAuth client of type **Desktop app**, downloaded as `credentials.json`
- [ ] OAuth app set to **In production** (Testing mode expires every 7 days)

**Install**

**Windows**

```powershell
git clone https://github.com/yogeshsince2023/sheet-to-article.git C:\SheetToArticle
cd C:\SheetToArticle
# put credentials.json in this folder, then:
.\setup.bat
```

**macOS / Linux**

```bash
git clone https://github.com/yogeshsince2023/sheet-to-article.git ~/sheet-to-article
cd ~/sheet-to-article
# put credentials.json in this folder, then:
./setup.sh
```

The installer installs dependencies and Claude Code, copies the `skill/` folder to `~/.claude/skills/article-pipeline`, asks for the sheet and folder link, signs you in to Google, creates the background service (Task Scheduler on Windows, launchd on Mac, systemd on Linux) and ends with **CHECK PASSED**.

---

## After install: setup checklist

Do these in order. `setup.bat` checks each one and prints **CHECK PASSED** when all are done.

- [ ] **1. Google Cloud project.** [console.cloud.google.com](https://console.cloud.google.com) > project picker > **New project**.
- [ ] **2. Enable two APIs.** *APIs & Services > Library*: enable **Google Sheets API** and **Google Drive API**.
- [ ] **3. OAuth consent screen.** *Google Auth Platform > Branding*: app name, your email. Audience = **External**.
- [ ] **4. Publish the app.** *Audience > Publish app* (status **In production**). Testing mode makes the sign-in expire every 7 days.
- [ ] **5. Create `credentials.json`.** *Clients > Create client > Application type **Desktop app*** > **Download JSON**. Rename it to `credentials.json` and put it in the runner folder (next to `runner.js`). Never share or commit it.
- [ ] **6. Google Sheet.** Upload `templates/Content-Requests-TEMPLATE.xlsx` to Drive > *Save as Google Sheets*. Keep the first tab named `Content Requests`. Copy the sheet ID from its URL (`/d/<SHEET_ID>/edit`).
- [ ] **7. Drive output folder.** Create a folder. Copy its ID from the URL (`/folders/<FOLDER_ID>`).
- [ ] **8. Share both** (sheet and folder) as **Editor** with the Google account that will sign in.
- [ ] **9. Claude Code signed in.** Run `claude` once and log in with a Pro or Max account.
- [ ] **10. `.env` filled.** `setup.bat` asks for the sheet and folder links and writes `SHEET_ID` and `DRIVE_FOLDER_ID`. Or copy `.env.example` to `.env` by hand.
- [ ] **11. Google sign-in.** A browser opens during setup. Choose the account from step 8. If you see *Google hasn't verified this app*, click **Advanced > Go to app > Allow**. This creates `token.json`.
- [ ] **12. Optional settings** in `.env`: `SUPADATA_API_KEY` (better YouTube transcripts), `SERPER_API_KEY` (Google results), `ALERT_WEBHOOK_URL` (Slack/Discord/Teams message when a row is Done or Error).
- [ ] **13. Brand settings.** Edit `skill/config/configuration.json` (`brandName`, `brandDomain`, `sitemapUrl`), then run `setup.bat` again to copy the skill.
- [ ] **14. Verify.** `node runner.js --check` shows all **OK**.
- [ ] **15. First test row.** Add a Blog row with Status `Queued`. Expect *Running*, then *Done* with a Doc link.
- [ ] **16. Keep the machine on.** The service starts at log-in. On Linux, `setup.sh` runs `loginctl enable-linger` so it also survives log-out. On Mac it uses `caffeinate` so the Mac does not idle-sleep.

Files you create yourself, all git-ignored: `credentials.json`, `token.json`, `.env`.

---

## Using the sheet

Add a row, fill the columns, set **Status** to `Queued`.

| Column | Needed? | What to type |
|---|---|---|
| Your name | Required | Who is asking |
| Page type | Required | Blog, Landing, Tour, Destination or Attraction |
| Topic | Required | The content title |
| Primary keyword | Required | Main search phrase |
| YouTube video URLs | Optional | One per line. Blank = it finds 1 to 3 videos |
| Editorial instructions | Optional | Extra detail for the writer |
| Tour price, duration, dates, pickup, itinerary, inclusions, exclusions, booking URL | **Required for Tour pages** | Tour facts are never invented |
| Status | Required | `Queued` to start, `Draft` while filling |

The runner fills: final title, meta title and description, article text, open items for the reviewer, **Output document** (Google Doc link) and **Package file** (zip with SEO and review reports).

| Status | Meaning | Your action |
|---|---|---|
| Draft | Still being filled | Set to Queued when ready |
| Queued | Waiting its turn | None |
| Running | Being written, 20 to 90 minutes | None |
| Waiting for limit | Usage limit or network problem | None, it resumes itself |
| Done | Ready for review | Open the Output document |
| Done – check notes | Finished, with things to check | Read **Open items** before publishing |
| Error | Missing field or failed | Read **Runner notes**, fix, set to Queued |

Rules: never type in **Word count** (formula). Never give two rows the same **Request ID**. To redo a row, set Status back to `Queued`.

---

## Customise it for your brand

Edit `skill/config/configuration.json` (`brandName`, `brandDomain`, `sitemapUrl`) and re-run `setup.bat` to copy the skill. The pipeline uses these for brand claims and internal links.

---

## Developers

```powershell
npm install
npm test                  # offline tests with a fake Claude, no accounts needed
node runner.js --login    # Google sign-in, writes token.json
node runner.js --check    # checks sheet, Drive folder, Claude and the skill
node runner.js --once     # process Queued rows, then exit
node runner.js            # loop (what the background task runs)
npm run handover          # build dist/SheetToArticle-handover.zip
```

No Google account? Set `BACKEND=excel` (see `demo/`). Internals: [docs/DEVELOPER.md](docs/DEVELOPER.md).

### Repo layout

| Path | What |
|---|---|
| `runner.js`, `sheet.js`, `drive.js`, `claude.js`, `google-auth.js`, `config.js` | The automation |
| `skill/` | The `article-pipeline` Claude skill (copied to `~\.claude\skills\article-pipeline`) |
| `templates/` | Sheet template and generators for the setup guide |
| `setup.bat`, `install-task.js` | Windows install and Task Scheduler job |
| `setup.sh`, `install-service.js` | macOS and Linux install (launchd / systemd) |
| `alert.js` | Optional webhook alerts |
| `tests/`, `demo/` | Offline tests and an Excel demo |
| `.env.example` | All settings, documented |

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "Google sign-in needed" | Run `setup.bat` again. If weekly, set the Google app to **In production**. |
| Nothing changes for a long time | Check the PC is on and online; restart it. The runner resumes at log-on. |
| "Application Control policy has blocked this file" | Right-click the zip > Properties > **Unblock**, unzip again, run `setup.bat`. |
| Google 403 / access blocked | Enable both APIs, add your account as Test user, share sheet and folder as **Editor**. |
| Error: missing field | Fill the field named in **Runner notes**, set Status to `Queued`. |

Send `logs\runner.log` when asking for help. It contains no passwords or keys.

## Security

`credentials.json`, `token.json` and `.env` work like passwords. They are git-ignored. Never post them in chat, email or a shared folder.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). CI runs the tests on Windows, macOS and Linux.

## License

Open source under the [MIT License](LICENSE).
