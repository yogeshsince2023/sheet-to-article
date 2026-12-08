# Sheet-to-Article Runner: tester guide

You test the runner in two stages. Stage 1 needs only a Claude account. Stage 2 also needs Google.

## What you need

- A Windows 10 or 11 PC with internet access.
- Node.js 18 or newer (LTS from nodejs.org).
- A **Claude Pro or Max** account. One article uses a fair part of a Pro usage window, so Max is better.
- Microsoft Excel (only to look at the demo results).

## Stage 1: Excel demo (about 45 minutes, mostly waiting)

1. Right-click `SheetToArticle-handover.zip` > Properties > tick **Unblock** > OK. (Skip this and Windows blocks the background task with "An Application Control policy has blocked this file".) Then unzip it to `C:\`. You should then have `C:\SheetToArticle\`.
2. Double-click `C:\SheetToArticle\setup-demo.bat` and follow the window:
   - Sign in to Claude Code when it opens, then type `/exit`.
   - The window ends with **CHECK PASSED**.
3. Optional: open `C:\SheetToArticle` in a terminal and run `npm test`. It should end with **20 passed** and **11 passed**.
4. Close Excel. Then double-click `demo\run-demo.bat` and wait 20 to 40 minutes.
5. Open `demo\Content-Requests-DEMO.xlsx` and check:
   - ART-001 is **Done** or **Done – check notes**. Title, meta, content and word count are filled in. The Output document link opens the article.
   - ART-002 is still **Draft**.
   - ART-003 and ART-004 are **Error** with a reason in Runner notes.
6. To start over, run `demo\run-demo.bat reset`.

Send back `demo\logs\runner.log` and a screenshot of the workbook.

## Stage 2: Google Sheet and Drive (the real setup)

You need a Google account, plus edit access to a **copy** of the request sheet and to a test Drive folder. The project owner shares both with you.

1. Create the Google sign-in file. Full steps are in README.md, under "Go-live checklist":
   - In Google Cloud, create a project.
   - Turn on the **Google Sheets API** and the **Google Drive API**.
   - On the OAuth consent screen, choose External and add yourself as a test user.
   - Create a client of type **Desktop app**, download its JSON and save it as `C:\SheetToArticle\credentials.json`.
2. Run `setup.bat`. It asks for the sheet link and the folder link, opens the Google sign-in and creates the background task.
   - Google warns that the app is not verified. Click **Continue**; this is expected for your own test app.
   - The window ends with **CHECK PASSED**.
3. In the sheet copy, fill one row and set Status to **Queued**. Within 5 minutes it changes to **Running**. Within about 40 minutes it changes to **Done**, and the Google Doc appears in the Drive folder.
4. Run the hand tests from the build guide, page 9:
   - Restart the PC while a row is Running: it goes back to Queued and then reaches Done.
   - Turn Wi-Fi off during the upload: the upload retries and Claude does not run again.
   - Insert a row above a Running row: the output still lands in the right row.

To stop the background runner: Task Scheduler → **Sheet-to-Article Runner** → End, or Disable.

## Rules

- Never send `.env`, `token.json` or `credentials.json` to anyone. They stay on your PC.
- Test only on a **copy** of the client sheet.
- If something fails, send `logs\runner.log`. It holds no keys or passwords.
