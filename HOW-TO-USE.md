# Sheet-to-Article runner: how to use

The runner lives on the office PC. It writes articles from the Google Sheet on its own.

## Ask for an article

1. Open the sheet **Claude Content Requests**, tab **Content Requests**.
2. Fill a new row: Your name, Page type, Topic and Primary keyword are required. For a **Tour** page, fill every tour detail too, because the runner does not invent tour facts.
3. YouTube video URLs: one per line. You can leave this blank and the runner finds 1 to 3 videos itself.
4. Set **Status** to **Queued**. Use **Draft** while the row is still half-filled; the runner skips Draft rows.

The runner checks the sheet every 5 minutes and does one row at a time, from the top down.

## What the Status means

| Status | Meaning |
|---|---|
| Running | The article is being written (this often takes 30 to 90 minutes). |
| Waiting for limit | The Claude plan hit its usage limit. Runner notes say when it resumes. Nothing to do. |
| Done | Ready for review. Open the **Output document** link. |
| Done – check notes | Finished, but read **Open items for reviewer** before you publish. |
| Error | Read **Runner notes**, fix the row, then set Status to Queued again. |

## Results in the row

Final title, Meta title, Meta description, Final content, Pipeline status, Open items, **Package file** (zip in Drive), Completed on and **Output document** (the Google Doc). All files are in the Drive folder *Generated content*.

Nothing is published to the website. A person reviews every page.

## Rules

- Do not type in the Word count column; it is a formula.
- You can move or sort rows; the runner finds its row by Request ID. Do not give two rows the same Request ID.
- To write a row again, set its Status back to Queued.
- Keep the office PC switched on and logged in during working hours.

## If something looks stuck

- Runner notes say **"Google sign-in needed"**: run `setup.bat` in `C:\SheetToArticle` again and sign in.
- Nothing has changed for a long time: restart the PC. The runner starts again at log on and picks the row up.
- The full log is `C:\SheetToArticle\logs\runner.log`. Send it to CodeCafe Lab if you need help (it holds no passwords or keys).
