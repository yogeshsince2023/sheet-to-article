# Sheet-to-Article (developer notes)

This implements *Sheet to Article Automation* v1.0 (CodeCafe Lab, 20 November 2026).
For the client team's one-page guide, see `../HOW-TO-USE.md`.

```
Google Sheet row (Status = Queued)
  -> runs\<RequestID>\form.json
  -> claude -p "HEADLESS RUN ..." (article-pipeline skill), cwd = runs\<RequestID>
  -> runs\<RequestID>\out\result.json + <id>-<status>.zip
  -> Drive: content.docx converted to a Google Doc, plus the zip
  -> output columns written back in one batchUpdate (row found again by Request ID)
```

## Files

| File | Job |
|---|---|
| `runner.js` | Main loop, `--check`, `--login`, `--once` |
| `sheet.js` | Google Sheets: header-name column map, read, one-call writes, retries after 1/2/4/8 min |
| `drive.js` | Google Drive: docx converted to a Google Doc, zip upload |
| `claude.js` | `claude -p` call, timeout with process-tree kill, usage-limit detection and reset time, `reply OK` probe |
| `google-auth.js` | OAuth Desktop-app sign-in (loopback), `token.json` |
| `excel-sheet.js`, `local-drive.js` | `BACKEND=excel`: the same interfaces on a local .xlsx file and output folder (demo and testing) |
| `config.js` | `.env` loader, paths, log |
| `setup.bat`, `setup-env.js`, `install-task.js`, `start-runner.bat`, `run-hidden.vbs` | Client install, Task Scheduler job, restart loop |
| `make-handover.js` | Builds `dist\SheetToArticle-handover.zip`. Keys, tokens and test data are never included |
| `demo\` | Excel demo workbook builder and `run-demo.bat` |
| `tests\` | `npm test`: offline acceptance tests with a fake Claude (`fake-claude.js`) |

## Commands

```
npm test                       offline tests: guide tests 1-10 + Excel end-to-end (fake Claude, no accounts)
node runner.js --check         checks header map, dropdown, test write, output folder, a real Claude call, the skill
node runner.js --login         Google sign-in (writes token.json)
node runner.js --once          process the Queued rows, then exit
node runner.js                 loop (what Task Scheduler runs)
demo\run-demo.bat [reset|loop] Excel demo with the real Claude
node make-handover.js          builds the client zip
```

## Behaviour beyond the guide

- **Status spelling** is read from the sheet's dropdown, so "Done – check notes" with an en dash or a hyphen both work.
- **Cancellation policy:** `validate_request.js` has no field for it, so the runner adds it to *Editorial instructions* ("use exactly as given").
- **Finished packages are reused.** If `runs\<id>\out` already holds a finished package (for example after a reboot or a failed upload), it is uploaded and Claude is not run again. `drive.json` stops double uploads. A row set back to Queued after Done starts fresh, and the old folder is kept as `<id>.prevN`.
- **Old attempts are kept.** Failed attempts and limit reruns keep their folder as `<id>.attemptN`.
- **Limit detection:** a limit only counts when the Claude call failed. The first real limit text is saved in `logs\limit-messages.log`. Reset times are read in these forms: an epoch time, "resets 3pm", "resets Nov 22, 5am" and "resets in 2h 15m". Without one, the runner waits `LIMIT_FALLBACK_WAIT_MINUTES` and then sends `reply OK`.
- **Network or Claude service errors** (Wi-Fi drop, TLS-inspecting proxy, "Unable to connect to API", overloaded) do not use up attempts. The row shows *Waiting for limit* with a "Network or Claude service problem" note, waits `NETWORK_WAIT_MINUTES` (doubling to 30 min), sends `reply OK`, and reruns once Claude answers. After `NETWORK_MAX_WAIT_HOURS` of failures it counts one attempt. A skill `FATAL:` stop is never treated as a network error.
- **Restarts:** `start-runner.bat` restarts the runner 5 minutes after any exit. Task Scheduler's own restart-on-failure does not fire on a program's exit code. Each pass also resets rows left *Running* or *Waiting for limit* to Queued, which is safe because the lock allows only one runner.
- **Expired Google sign-in:** the runner logs "Google sign-in needed: run setup.bat" and checks again every 30 minutes. It does not exit.
- **Google permissions:** the runner asks for the Sheets scope and the full Drive scope. The narrower `drive.file` scope cannot see a folder that a person created.
- **Excel backend:** every read and write opens the file fresh. While Excel has the workbook open, writes wait and retry every `EXCEL_RETRY_SECONDS`.

## Excel demo

```
cd demo
run-demo.bat reset      fresh workbook (4 rows: real Blog, Draft, missing keyword, Tour missing Inclusions)
```

Close the workbook in Excel while the runner is writing. Results appear in the workbook. The docx and zip go to `demo\output`, and the log is `demo\logs\runner.log`.

## Go-live checklist (guide pages 7-9)

1. Copy the client sheet (File > Make a copy) and create a test Drive folder.
2. In Google Cloud: create a project, enable the Sheets API and Drive API, then create an OAuth client of type *Desktop app*. Save it as `credentials.json`. Put the app "In production", or add yourself as a test user.
3. Write `.env` (`SHEET_ID`, `DRIVE_FOLDER_ID`), then run `node runner.js --login` and `node runner.js --check`.
4. Queue one row and confirm it reaches Done. Then run tests 7 (reboot), 8 (Wi-Fi off) and 9 (insert a row) by hand.
5. In Google Cloud > Audience, click **Publish app**. In Testing mode the sign-in expires after 7 days.
6. Run `node make-handover.js` and install at the client with `setup.bat`, using the client's own Cloud project.
7. Before unzipping at the client: right-click the zip > Properties > tick **Unblock** > OK. Otherwise Windows blocks `start-runner.bat` ("An Application Control policy has blocked this file") and the background task never starts.
8. Get the client's written OK on the subscription terms (guide page 6).
