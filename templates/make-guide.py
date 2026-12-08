import os, zipfile
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether

NAVY = colors.HexColor("#1F2937"); GREEN = colors.HexColor("#2E7D32"); GREY = colors.HexColor("#F3F4F6"); LINE = colors.HexColor("#D1D5DB")
base = ParagraphStyle("b", fontName="Helvetica", fontSize=10.2, leading=14.5, textColor=colors.HexColor("#111827"))
title = ParagraphStyle("t", parent=base, fontName="Helvetica-Bold", fontSize=26, leading=31, textColor=NAVY, spaceAfter=6)
sub = ParagraphStyle("sub", parent=base, fontSize=12.5, leading=17, textColor=colors.HexColor("#4B5563"), spaceAfter=14)
h2 = ParagraphStyle("h2", parent=base, fontName="Helvetica-Bold", fontSize=14, leading=18, textColor=colors.white, backColor=NAVY, borderPadding=(5, 6, 5, 6), spaceBefore=16, spaceAfter=10)
h3 = ParagraphStyle("h3", parent=base, fontName="Helvetica-Bold", fontSize=11, textColor=GREEN, spaceBefore=8, spaceAfter=4)
bul = ParagraphStyle("bul", parent=base, leftIndent=16, bulletIndent=3, spaceAfter=3.5)
small = ParagraphStyle("sm", parent=base, fontSize=8.8, leading=11.5)
smallb = ParagraphStyle("smb", parent=small, fontName="Helvetica-Bold", textColor=colors.white)
note = ParagraphStyle("note", parent=base, backColor=colors.HexColor("#FEF3C7"), borderPadding=(6, 7, 6, 7), spaceBefore=8, spaceAfter=10, fontSize=9.8)
tip = ParagraphStyle("tip", parent=note, backColor=colors.HexColor("#E0F2F1"))
mono = ParagraphStyle("mono", parent=base, fontName="Courier", fontSize=9, backColor=GREY, borderPadding=(4, 5, 4, 5), spaceBefore=3, spaceAfter=6)


def P(t, s=base): return Paragraph(t, s)
def B(items): return [Paragraph(i, bul, bulletText="\u2022") for i in items]
def N(items): return [Paragraph(i, bul, bulletText=str(n) + ".") for n, i in enumerate(items, 1)]


def table(rows, widths):
    data = [[P(c, smallb if r == 0 else small) for c in row] for r, row in enumerate(rows)]
    t = Table(data, colWidths=[w * mm for w in widths], repeatRows=1)
    t.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), .4, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
        ("BACKGROUND", (0, 0), (-1, 0), GREEN), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, GREY]),
    ]))
    return t


def footer(c, d):
    c.saveState(); c.setFont("Helvetica", 8); c.setFillColor(colors.HexColor("#6B7280"))
    c.drawString(18 * mm, 10 * mm, "Sheet-to-Article Automation - Complete Setup Guide")
    c.drawRightString(192 * mm, 10 * mm, "Page " + str(d.page)); c.restoreState()


S = []
S += [Spacer(1, 18 * mm), P("Sheet-to-Article Automation", title),
      P("Complete setup guide, from unzip to your first finished article", sub)]
S += [P("<b>What you get.</b> Fill a row in a Google Sheet (content type, title, YouTube links, extra instructions). The automation reads the row, writes the article with the article-pipeline skill in Claude, saves it as a Google Doc in your Drive folder, writes the link back into the same row, and moves to the next row. If Claude's usage limit is hit, it waits and continues by itself. Nothing is published to your website; a person reviews every article.")]
S += [P("The big picture", h3), table([
    ["Step", "What you do", "Time"],
    ["1", "Unzip the pack and see what is inside", "2 min"],
    ["2", "Get the PC ready (Windows, Node.js, Claude Pro or Max)", "10 min"],
    ["3", "Create the Google Sheet from the template", "5 min"],
    ["4", "Create the Drive folder", "3 min"],
    ["5", "Google Cloud Console: project, APIs, consent screen, Desktop-app sign-in", "15 min"],
    ["6", "Download credentials.json and put it in the install folder", "2 min"],
    ["7", "Run setup.bat (installs, signs in, starts the background task)", "10 min"],
    ["8", "Test with one row", "20 to 40 min"],
], [14, 130, 30])]
S += [P("Collect these values as you go. You will type them into setup.bat in Step 7.", tip)]
S += [table([
    ["Value", "Where it comes from", "Write it here"],
    ["Sheet link or ID", "Step 3, the sheet's address bar", "&nbsp;"],
    ["Drive folder link or ID", "Step 4, the folder's address bar", "&nbsp;"],
    ["credentials.json", "Step 5 and 6, from Google Cloud", "&nbsp;"],
    ["Google account used for sign-in", "The account that owns the sheet and folder", "&nbsp;"],
    ["Claude account (Pro or Max)", "Step 2", "&nbsp;"],
], [50, 70, 54])]

S += [PageBreak(), P("Step 1 - Unzip the pack", h2)]
S += N(["Save <b>Client-Pack.zip</b> on the office PC (for example on the Desktop).",
        "Right-click it > <b>Extract All</b>. You get three items:"])
S += [table([
    ["File", "Used for"],
    ["Complete Setup Guide (this PDF)", "Follow it from top to bottom"],
    ["...TEMPLATE.xlsx", "The blank request sheet, uploaded to Google Sheets in Step 3"],
    ["...SheetToArticle-handover.zip", "The automation itself, installed in Step 7"],
], [70, 104])]
S += [P("<b>Important - Unblock the installer.</b> Right-click <b>SheetToArticle-handover.zip</b> > <b>Properties</b> > tick <b>Unblock</b> at the bottom > <b>OK</b>. Skip this and Windows blocks the background task with 'An Application Control policy has blocked this file'.", note)]
S += N(["Right-click the unblocked installer zip > Extract All. Choose <b>C:\\</b> as the destination so the result is <b>C:\\SheetToArticle</b>. Check that <b>setup.bat</b> is directly inside that folder."])

S += [P("Step 2 - Get the PC ready", h2)]
S += B(["<b>Windows 10 or 11</b>, switched on all the time and connected to the internet. The automation only works while the PC is on and you are logged in. Setup turns off sleep on mains power.",
        "<b>Node.js 18 or newer.</b> Download the LTS version from nodejs.org and install with the default options. (If missing, setup.bat opens the download page.)",
        "<b>A Claude Pro or Max account.</b> Max is recommended: one article uses a large part of a Pro usage window. Setup installs Claude Code and asks you to sign in once.",
        "<b>Admin rights are not needed</b> for normal use."])

S += [P("Step 3 - Create the Google Sheet", h2)]
S += N(["Open <b>drive.google.com</b> signed in as the account that will own the sheet.",
        "<b>New > File upload</b> > choose <b>Content-Requests-TEMPLATE.xlsx</b>.",
        "Open the uploaded file > <b>File > Save as Google Sheets</b>. Name it <b>Claude Content Requests</b>.",
        "Check the first tab is named exactly <b>Content Requests</b>. Row 1 = column names, row 2 = hints, <b>data starts on row 3</b>. You can move columns but never rename or delete the names in row 1.",
        "<b>Share</b> (top right) > add the Google account that signs in for the automation > <b>Editor</b> > Send. If that account owns the sheet, no sharing is needed.",
        "Copy the <b>Sheet ID</b>: the long text between <i>/d/</i> and <i>/edit</i> in the address bar. (Pasting the whole link also works.)"])
S += [P("What goes in the sheet", h3), table([
    ["Column", "Needed?", "What to type"],
    ["Your name", "Required", "Who is asking"],
    ["Page type", "Required", "Dropdown: Blog, Landing, Tour, Destination, Attraction"],
    ["Topic", "Required", "The content title / subject"],
    ["Primary keyword", "Required", "Main search phrase, e.g. best time to visit Jaipur"],
    ["YouTube video URLs", "Optional", "One link per line. Blank = the automation finds 1 to 3 videos"],
    ["Editorial instructions", "Optional", "Any extra instruction or detail for the writer"],
    ["Secondary keywords, Target location, Target audience, Tone, Target length, Internal links, Supporting source URLs, Existing page URL, Websites to exclude, Distance reference point, Cancellation policy", "Optional", "Only if you want to control them. Default tone: Helpful and practical"],
    ["Tour price, Tour duration, Departure dates / days, Pickup / meeting points, Day-by-day itinerary, Inclusions, Exclusions, Booking URL", "<b>Required for Tour pages</b>", "Tour facts are never invented, so fill every one for a Tour"],
    ["Status", "Required", "<b>Queued</b> = start. <b>Draft</b> = still filling, skipped"],
    ["Request ID", "Leave blank", "Filled by the automation. Never repeat an ID"],
], [70, 28, 76])]
S += [P("Filled by the automation (green headers). Do not type here.", h3), table([
    ["Column", "Content"],
    ["Final title (H1), Meta title, Meta description", "SEO title and description"],
    ["Final content (Markdown)", "Full article text (very long text is cut; the full text is in the document)"],
    ["Word count", "A formula. Never type here"],
    ["Pipeline status, Open items for reviewer", "Ready to publish, or what a reviewer must check first"],
    ["<b>Output document</b>", "<b>Link to the finished Google Doc</b>"],
    ["Package file", "Link to a zip: full package with SEO and review reports and FAQ schema"],
    ["Completed on, Runner notes", "Finish time; errors, retries and usage-limit waits"],
], [70, 104])]
S += [table([
    ["Status", "Meaning"],
    ["Queued", "Waiting its turn. One row at a time, top to bottom"],
    ["Running", "Being written (usually 20 to 90 minutes)"],
    ["Waiting for limit", "Claude usage limit reached. Nothing to do: it resumes by itself at the time in Runner notes"],
    ["Done / Done - check notes", "Open the Output document. For 'check notes' read Open items first"],
    ["Error", "Read Runner notes, fix the row, set Status to Queued again"],
], [44, 130])]

S += [P("Step 4 - Create the Drive folder", h2)]
S += N(["In Google Drive: <b>New > New folder</b> > name it <b>Generated content</b>.",
        "Right-click the folder > <b>Share</b> > add the automation's Google account as <b>Editor</b> > Send.",
        "Open the folder. Copy the <b>Folder ID</b>: the long text after <i>/folders/</i> in the address bar. (The whole link also works.)"])
S += [P("Every finished article (a Google Doc) and its zip package are saved in this folder.", tip)]

S += [P("Step 5 - Google Cloud Console", h2)]
S += [P("This is a one-time permission setup. It lets the automation read your sheet and save into your Drive, using <b>your</b> Google account. It is free for this use. Use the same Google account that owns the sheet and folder.")]
S += N(["Go to <b>console.cloud.google.com</b> and sign in. Accept the terms if asked.",
        "Click the <b>project picker</b> at the top > <b>New project</b>. Name: <b>Sheet-to-Article Runner</b>. Click <b>Create</b>, then make sure this project is selected in the picker.",
        "Left menu: <b>APIs &amp; Services > Library</b>. Search <b>Google Sheets API</b> > open it > <b>Enable</b>. Go back to Library, search <b>Google Drive API</b> > <b>Enable</b>. Both must say Enabled.",
        "Left menu: <b>APIs &amp; Services > OAuth consent screen</b> (named <b>Google Auth Platform</b> in newer consoles) > <b>Get started</b>.",
        "Fill the form: App name <b>Sheet-to-Article Runner</b>; User support email = your email; Audience = <b>External</b>; Contact email = your email; tick the policy box > <b>Create</b>.",
        "Open <b>Audience</b>. Under <b>Test users</b> click <b>Add users</b> and add the Google account that will sign in. <b>Save</b>.",
        "Still on Audience, click <b>Publish app</b> and confirm, so the status shows <b>In production</b>. <b>This matters:</b> in Testing mode the sign-in expires every 7 days and the automation stops.",
        "Open <b>Clients</b> (or <b>APIs &amp; Services > Credentials > Create credentials > OAuth client ID</b>) > <b>Create client</b>. Application type: <b>Desktop app</b>. Name: <b>Sheet-to-Article Runner</b> > <b>Create</b>."])
S += [P("Step 6 - Download credentials.json", h2)]
S += N(["In the 'OAuth client created' box click <b>Download JSON</b>. (Later: Clients > click the client > Download.)",
        "The file has a long name like client_secret_123.json. <b>Rename it to exactly credentials.json</b> (turn on View > File name extensions in Explorer so it does not become credentials.json.json).",
        "Copy it into <b>C:\\SheetToArticle</b>, next to setup.bat."])
S += [P("<b>Keep private.</b> credentials.json and the token.json created later work like passwords. Never post them in WhatsApp groups, email or shared folders. Delete the downloaded copy from Downloads once it is in the install folder.", note)]

S += [P("Step 7 - Run setup.bat", h2)]
S += [P("Double-click <b>C:\\SheetToArticle\\setup.bat</b>. A black window walks through 8 steps. Answer as follows:")]
S += [table([
    ["Window says", "You do"],
    ["[1/8] Node.js OK", "Nothing. If it opens nodejs.org, install Node.js LTS, then run setup.bat again"],
    ["[2/8] Claude Code opens", "Sign in with the Claude Pro or Max account, then type <b>/exit</b> and press Enter"],
    ["[3/8] Skill copied", "Nothing. The article-pipeline skill is installed"],
    ["[4/8] Installing packages", "Wait about a minute"],
    ["[5/8] Settings", "Paste the <b>Sheet link or ID</b>, then the <b>Drive folder link or ID</b>. The two 'API key' questions are optional (Supadata for YouTube transcripts, Serper for Google search): press <b>Enter</b> to skip"],
    ["[6/8] Google sign-in", "A browser opens. Choose the Google account that owns the sheet and folder. If you see 'Google hasn't verified this app', click <b>Advanced > Go to Sheet-to-Article Runner</b> and then <b>Allow</b>. Close the tab when it says Signed in"],
    ["[7/8] Task Scheduler job", "Nothing. The task 'Sheet-to-Article Runner' starts at every log-on and restarts itself if it stops"],
    ["[8/8] Checking", "Wait. It ends with <b>CHECK PASSED</b>. If a line says FAIL, fix that item and run <b>node runner.js --check</b>"],
], [48, 126])]

S += [P("Step 8 - Test with one row", h2)]
S += N(["Open the Google Sheet. In row 3 fill Your name, Page type, Topic and Primary keyword. Add a YouTube link if you have one.",
        "Set <b>Status = Queued</b>.",
        "Within 5 minutes Status changes to <b>Running</b>. Within about 20 to 40 minutes it becomes <b>Done</b> (or Done - check notes).",
        "Open the <b>Output document</b> link. The article is also in your Drive folder, with a zip package."])

S += [P("Daily use", h2)]
S += B(["Add rows, fill the required columns, set Status to <b>Queued</b>. Use <b>Draft</b> while a row is half-filled.",
        "Rows run one at a time from the top. You can add more rows while it works.",
        "You can move or sort rows. Never give two rows the same Request ID. To redo a row, set it back to Queued.",
        "Review every article before publishing. The automation never publishes anything.",
        "Keep the PC on and logged in during working hours."])
S += [P("Usage limit", h3), P("When Claude's usage limit is reached, the row shows <b>Waiting for limit</b> and Runner notes give the resume time. The automation waits, then continues on its own. It also waits through Wi-Fi or Claude service outages. Nothing to restart.")]

S += [P("Troubleshooting", h2), table([
    ["Problem", "What to do"],
    ["Runner notes: 'Google sign-in needed'", "Run <b>setup.bat</b> again and sign in to Google. If it happens every week, the app is still in Testing mode: do Step 5 point 7"],
    ["Nothing changes for a long time", "Check the PC is on and online, then restart it. The automation starts again at log-on and picks the row up"],
    ["Error: missing field", "Fill the field named in Runner notes, set Status to Queued"],
    ["Status stays 'Waiting for limit' for hours", "Normal until the limit resets. Check the Claude plan (Max gives more room)"],
    ["credentials.json is missing", "Redo Step 6. Check the name is not credentials.json.json"],
    ["'Application Control policy has blocked this file'", "The installer zip was not unblocked. Delete the folder, redo Step 1 (Unblock), then run setup.bat again"],
    ["Google says access blocked / 403", "Check both APIs are Enabled, the account is a Test user, and the sheet and folder are shared with it as Editor"],
    ["Need help", "Send <b>C:\\SheetToArticle\\logs\\runner.log</b> to CodeCafe Lab. It contains no passwords or keys"],
], [60, 114])]
S += [P("Stop, pause or remove", h3)]
S += B(["<b>Pause:</b> Task Scheduler > <b>Sheet-to-Article Runner</b> > End, then Disable.",
        "<b>Resume:</b> Enable it and click Run, or restart the PC.",
        "<b>Remove:</b> delete the task in Task Scheduler and delete <b>C:\\SheetToArticle</b>. In your Google account, Security > Third-party access, remove Sheet-to-Article Runner."])

doc = SimpleDocTemplate("Complete-Setup-Guide.pdf", pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                        title="Sheet-to-Article Automation - Complete Setup Guide", author="CodeCafe Lab")
doc.build(S, onFirstPage=footer, onLaterPages=footer)

os.makedirs("../dist", exist_ok=True)
with zipfile.ZipFile("../dist/Client-Pack.zip", "w", zipfile.ZIP_DEFLATED) as z:
    z.write("Complete-Setup-Guide.pdf", "1 - Read first - Complete-Setup-Guide.pdf")
    z.write("Content-Requests-TEMPLATE.xlsx", "2 - Upload to Google Sheets - Content-Requests-TEMPLATE.xlsx")
    z.write("../dist/SheetToArticle-handover.zip", "3 - Install on PC - SheetToArticle-handover.zip")
print("ok")
