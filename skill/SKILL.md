---
name: article-pipeline
description: Run the Expert-led content pipeline (the n8n workflow "Expert-led SEO Content (Claude) v7.0") inside Claude. Use when the user asks for a article, blog, landing, destination, attraction or tour page, gives YouTube URLs plus a topic and primary keyword, or pastes the content request form fields. Produces a reviewed content package (docx, html, md, FAQ schema, SEO report, editorial report), never publishes.
---

# Expert-led content pipeline

> **HEADLESS RUN rule.** If the request says HEADLESS RUN: skip step 0.1 (model is set by the caller), take every value from form.json, never ask questions, use the stated defaults for blank fields, and if a Tour page lacks tour details, stop with FATAL: missing tour details.
> In a headless run also: use the run folder and output folder the request names (default `./R` and `./out`); if "YouTube video URLs" is blank, search YouTube yourself for 1 to 3 videos with captions and add them to form.json before `RUN new`; there is no browser, so if a video's captions cannot be read, replace that video with another one instead of using manual transcripts. If you must stop, end the reply with a line starting `FATAL:` and the reason.

This is the n8n workflow, run by Claude. The code steps (validation, transcripts, page fetch, gate checks, package) are the workflow's own JavaScript, unchanged, in `scripts/n8n/`. The LLM steps (research, insights, brief, writer, QA, polish, revision) use the workflow's own prompts and JSON schemas. The runner writes each prompt; Claude writes each answer; the runner validates it and moves on, with the workflow's retry and revision rules.

Nothing is published. The result is a package for a human reviewer. No API key and no API spend: Claude in this session is the model.

`<skill>` below means the folder that holds this SKILL.md. `RUN` means `node "<skill>/scripts/run.js"`.

## 0. Start here (every run)

1. **Model.** This skill needs Opus-level writing. Say to the user, in one line: "For best results switch the model to Opus 5.5 now (`/model claude-opus-5-5`), then reply 'ready'." Wait for the reply. If they decline, continue and say the draft quality may be lower.
2. **Health check.** Run `RUN doctor`. It checks Node 18+, the workflow code files and network. If Node is missing, tell the user to install Node.js LTS from nodejs.org, then stop.
3. **Intake.** Get the request without an interview:
   - If the user's message already gives a topic and primary keyword, use it. Do not ask again. Fill the rest yourself and show the assumptions in one short list before starting.
   - Otherwise ask for only what is missing, using AskUserQuestion for the page type and one plain message for the free-text items. Never ask more than one round.
   - Required: **Page type** (Blog, Landing, Tour, Destination, Attraction), **Topic**, **Primary keyword**, **1 to 5 YouTube video URLs**.
   - No videos given? Search YouTube for 1 to 3 recent, relevant travel videos with captions about the topic and use them. Tell the user which ones.
   - Infer if blank: Target location (from topic), Secondary keywords (3 to 5 from search), Target audience, Tone ("Helpful and practical"), Audio transcription permission ("Captions only").
   - Tour page only: also ask for Tour price, duration, departure dates, pickup points, day-by-day itinerary, inclusions, exclusions, booking URL. Do not invent any of these.
   - Landing page: ask for the Distance reference point if the topic is a destination.
   - Optional, ask only if the user brings them up: Existing page URL, supporting source URLs, sites to exclude, target length, internal links, editorial instructions, reviewer email.
4. **Run folder.** Use `./article-runs/<short-slug>` in the user's working folder. Save the answers as `form.json` using the exact field labels in `templates/form.example.json` (blank fields may be omitted). The user's contact details never go into any web request or search.

## 1. Run

1. `RUN new R form.json`. It stops with FATAL and a message if the form is invalid. Fix and rerun.
2. `RUN acquire R`. Reads YouTube captions directly. If it prints FATAL or a video is unusable, open the video page in the browser, read the transcript panel lines and their times, write `manual.json`, then `RUN acquire R manual.json`.
   `manual.json`: `{"V1": {"title": "...", "creator": "...", "method": "Browser transcript panel", "language": "hi", "lines": [{"start": 0, "text": "..."}]}}`. Ids V1, V2 are printed by `new`. Creator names stay in run data only.
3. `RUN fetch R`. Reads supporting pages and the sitemap.
4. Google signals. Run web searches for the primary keyword and save `serp.json`:
   `{"default": {"organic": [{"position": 1, "title": "...", "url": "https://...", "snippet": "..."}], "peopleAlsoAsk": [{"question": "...", "snippet": "", "url": ""}], "relatedSearches": ["..."]}, "queries": {"<query>": {"organic": [...]}}}`
   Then `RUN serp R serp.json`. At least 8 organic results.
5. Write the article by stepping:
   - `RUN step R` prints `NEEDS_OUTPUT: <stage>` and writes `R/steps/NN-<stage>/prompt.md` and `schema.json`.
   - Read `prompt.md` in full and do exactly what its TASK says. Write the tool input as JSON to `output.json` in the same folder. It must match `schema.json`: all required fields, no extra keys.
   - Run `RUN submit R <that output.json>`. It prints the next `NEEDS_OUTPUT` or the end state.
   - On a schema or gate problem the runner re-issues the stage with the problem listed. Fix and submit again.
   - Repeat until `REVIEW_DONE: <status>`.
6. `RUN package R <outdir>`. Writes `<outdir>/<requestId>-<status>.zip` and `result.json`. Give the user the zip and say the status (`ready_to_publish` or `completed_with_notes`) and the open items from `result.json`.

Optional paid sources: set `SUPADATA_API_KEY` or `SERPER_API_KEY` as environment variables and the workflow's own Supadata and Serper code runs. Never write keys into files or chat.

## Quality bar (what makes it match n8n)

- **Research:** open every page you cite and read it. Search snippets alone are not a source. Record queries and results in `searchLog` and use at most the number of searches the prompt names. Prefer official and government sources.
- **Facts:** only from retrieved passages (C*, S*, R*, W*, F* ids). A price needs an official source or two different websites that agree; show it as approx. with month and year. Anything unsupported goes to `unresolved`, not into the text.
- **Video rule:** the article never mentions YouTube, videos, creators, channels or any name from them, and never uses reported speech. Expert tips come from the insights and are written as own advice.
- **Never name** a website, portal, phone number or competitor in article text.
- **Length:** hit the target length. Default targets: Blog 1,200 to 1,500 words, Landing 1,000 to 1,300, Destination 1,200 to 1,500, Attraction 800 to 1,100, Tour per the brief. A short page is a defect: add sourced sections, do not pad.
- **Writer and QA are two separate passes.** In QA, re-read the article against the passages as a skeptic. Do not change a verdict to make the check pass. Unsupported text is cut or reworded, then QA runs again.
- **Polish is a real edit:** tighten wording, fix rhythm, keep every fact and citation, change no meaning. Do not just copy the text.
- Revisions repeat up to the configured limit (2). If the gate still fails, the package is `completed_with_notes` and says why. Say so plainly.

## Stage order

research → insights → brief → writer → qa → evaluate (gate) → polish → evaluate → revision → qa → evaluate → … → finish → package.

## Known differences from n8n

- No API: Claude writes each stage in this session. Same prompts, schemas, gates, retry and revision counts.
- Text is never identical between runs, in n8n either. Structure, sourcing rules, gate and package files match.
- No approval form or email. A human reviews the package.
- Transcripts: direct YouTube captions, then browser transcript; Supadata only if its key is set.

## Security

Never copy API keys from any n8n export into files, prompts or chat. Rotate any key that was shared.
