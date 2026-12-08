#!/usr/bin/env node
// Local runner for the "Expert-led SEO Content (Claude) v7.0" n8n workflow.
// Code nodes live unchanged in scripts/n8n/*.js (copied from the workflow). This file only
// replaces n8n itself: the $input / $() / $execution / this.helpers globals, and the HTTP
// helper. The LLM steps are done by Claude: the runner writes the exact n8n prompt for a
// step, Claude writes the tool input as JSON, and the runner runs the n8n Parse node on it.
//
// Commands:
//   new     <runDir> <form.json> [config.json]   validate form (Validate Request node)
//   acquire <runDir> [manual-transcripts.json]   transcripts (Acquire node, or manual lines)
//   fetch   <runDir>                              supporting pages + sitemap (Fetch node)
//   serp    <runDir> [serp.json]                  Google SEO + extra pages (Google node)
//   step    <runDir>                              advance until an LLM output is needed
//   submit  <runDir> <output.json>                parse LLM output (Parse node), then step
//   status  <runDir>                              show state
//   package <runDir> <outDir>                     build the package (Build Content Package node)
'use strict';
const fs = require('fs');
const path = require('path');

const SKILL = path.resolve(__dirname, '..');
const NODES = path.join(__dirname, 'n8n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const LLM = new Set(['research', 'insights', 'brief', 'writer', 'qa', 'polish', 'revision']);
const P = (...p) => path.join(...p);
const readJ = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const writeJ = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2), 'utf8');
const first = (out) => out[0].json;
const load = (dir) => readJ(P(dir, 'state.json'));
const save = (dir, s) => writeJ(P(dir, 'state.json'), s);
const log = (dir, msg) => fs.appendFileSync(P(dir, 'log.txt'), new Date().toISOString() + ' ' + msg + '\n');

// ---- n8n helpers: $input, $(), $execution, $env, this.helpers ----
function makeHelpers(ctx) {
  return {
    async httpRequest(o) {
      const u = new URL(o.url);
      if (ctx.serp && /(^|\.)(google\.serper\.dev|serpapi\.com)$/i.test(u.hostname)) return serpReply(o, u, ctx.serp);
      for (const [k, v] of Object.entries(o.qs || {})) if (v != null) u.searchParams.set(k, String(v));
      const init = { method: o.method || 'GET', headers: o.headers || {}, signal: AbortSignal.timeout(o.timeout || 30000) };
      if (o.body !== undefined) init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
      let res, text;
      res = await fetch(u, init);
      text = await res.text();
      let body = text;
      if (o.json !== false) { try { body = JSON.parse(text); } catch (e) { /* keep text */ } }
      return o.returnFullResponse ? { statusCode: res.status, body, headers: Object.fromEntries(res.headers) } : body;
    },
    async prepareBinaryData(buf, fileName, mimeType) {
      ctx.binaries.push({ fileName, mimeType, buffer: Buffer.from(buf) });
      return { fileName, mimeType };
    },
  };
}

// Search results come from the recorded serp file (Claude's web search), never from a live SERP API.
function serpReply(o, u, serp) {
  const q = (o.body && o.body.q) || (o.qs && o.qs.q) || '';
  const r = (serp.queries && serp.queries[q]) || serp.default || {};
  const organic = (r.organic || []).map((x, i) => ({ position: x.position || i + 1, title: x.title || '', link: x.url || x.link || '', snippet: x.snippet || '' }));
  const paa = (r.peopleAlsoAsk || []).map((x) => ({ question: x.question || '', snippet: x.snippet || '', link: x.url || x.link || '' }));
  const rel = (r.relatedSearches || []).map((x) => ({ query: typeof x === 'string' ? x : x.query }));
  if (/serpapi/i.test(u.hostname)) return { statusCode: 200, body: { organic_results: organic, related_questions: paa, related_searches: rel } };
  return { statusCode: 200, body: { organic, peopleAlsoAsk: paa, relatedSearches: rel } };
}

async function runNode(name, input, nodes, ctx) {
  const code = fs.readFileSync(P(NODES, name + '.js'), 'utf8');
  const $ = (n) => {
    if (!(n in nodes)) throw new Error('node data missing: ' + n);
    return { first: () => ({ json: nodes[n] }), last: () => ({ json: nodes[n] }) };
  };
  const fn = new AsyncFunction('$input', '$', '$execution', '$env', code);
  return fn.call({ helpers: makeHelpers(ctx) }, { first: () => ({ json: input }) }, $, { id: ctx.execId }, process.env);
}

function ctxFor(dir, s) {
  const serpFile = P(dir, 'serp.json');
  return { execId: s.request ? s.request.requestId : path.basename(dir), serp: fs.existsSync(serpFile) ? readJ(serpFile) : null, binaries: [] };
}

// ---- LLM step: write the exact n8n prompt and the tool schema ----
function writePrompt(dir, build) {
  const api = build.apiBody;
  const stage = build.stage;
  const n = (build.stepNo = (build.stepNo || 0) + 1);
  const stepDir = P(dir, 'steps', String(n).padStart(2, '0') + '-' + stage);
  fs.mkdirSync(stepDir, { recursive: true });
  const submit = api.tools.find((t) => t.name === 'submit_' + stage);
  if (!submit) throw new Error('no submit tool for stage ' + stage);
  const outFile = P(stepDir, 'output.json');
  const notes = [];
  if (stage === 'research') {
    notes.push('RESEARCH STEP. Do the web search yourself with WebSearch and WebFetch (the n8n step used the web_search tool; the same rules apply). Stay within ' + (api.tools[0].max_uses || 12) + ' searches.');
    if (api.tools[0].blocked_domains && api.tools[0].blocked_domains.length) notes.push('Do not use these domains: ' + api.tools[0].blocked_domains.join(', ') + '.');
    notes.push('Add a top-level key "searchLog": {"queries": [...the queries you ran], "results": [{"url","title","page_age"}]} to output.json. The runner removes it before the schema check.');
  }
  const md = [
    '# Step ' + n + ': ' + stage,
    '',
    'Model (n8n setting, reference only): ' + api.model + ' · effort: ' + ((api.output_config || {}).effort || 'n/a') + ' · max_tokens: ' + api.max_tokens,
    '',
    ...notes.map((x) => '> ' + x),
    notes.length ? '' : null,
    '## System',
    '',
    api.system,
    '',
    '## User message',
    '',
    api.messages[0].content,
    '',
    '## Output',
    '',
    'Write the tool input (the object for ' + submit.name + ') as JSON to:',
    '',
    outFile,
    '',
    'It must match schema.json exactly: every required field present, no extra keys. Then run:',
    '',
    '    node "' + P(SKILL, 'scripts', 'run.js') + '" submit "' + dir + '" "' + outFile + '"',
  ].filter((x) => x !== null).join('\n');
  fs.writeFileSync(P(stepDir, 'prompt.md'), md, 'utf8');
  writeJ(P(stepDir, 'schema.json'), submit.input_schema);
  writeJ(P(dir, 'build.json'), build);
  return { stepDir, outFile };
}

// ---- state machine: mirrors the n8n Route AI Stage / Evaluate / Automatic revision wiring ----
async function advance(dir) {
  let s = load(dir);
  const ctx = ctxFor(dir, s);
  for (let guard = 0; guard < 100; guard++) {
    if (s.fatal && s.route === 'error') return ['ERROR', s.errorMessage];
    if (s.route === 'error') return ['ERROR', s.errorMessage || 'unknown error'];
    if (s.route === 'evaluate') {
      s = first(await runNode('evaluate_draft', s, {}, ctx));
      save(dir, s); log(dir, 'evaluate -> ' + s.route);
      continue;
    }
    if (s.route === 'review') {
      s = first(await runNode('finish', s, {}, ctx));
      save(dir, s); log(dir, 'finish -> ' + s.status);
      return ['REVIEW_DONE', s.status];
    }
    // next, retry (automatic revision), wait (rate-limit retry: no wait needed for a local run)
    if (!['next', 'retry', 'wait', undefined].includes(s.route)) return ['ERROR', 'unexpected route ' + s.route];
    if (!LLM.has(s.stage)) return ['ERROR', 'unknown stage ' + s.stage];
    const build = first(await runNode('build_ai_request', s, {}, ctx));
    const { apiBody, ...rest } = build;
    s = rest;
    save(dir, s);
    const { stepDir, outFile } = writePrompt(dir, build);
    log(dir, 'prompt ' + s.stage + ' -> ' + stepDir);
    return ['NEEDS_OUTPUT', s.stage + ' | write ' + outFile + ' then run submit (see ' + P(stepDir, 'prompt.md') + ')'];
  }
  return ['ERROR', 'step limit reached'];
}

// ---- commands ----
async function cmdNew(dir, formFile, cfgFile) {
  // Missing fields get safe defaults, so a short form (type, topic, keyword, videos) is enough.
  const form = { 'Your name': 'Content team', 'Audio transcription permission': 'Captions only', ...readJ(formFile) };
  const config = readJ(cfgFile || P(SKILL, 'config', 'configuration.json'));
  // Optional paid keys: environment only, never stored in files.
  if (process.env.SUPADATA_API_KEY) config.supadataApiKey = process.env.SUPADATA_API_KEY;
  if (process.env.SERPER_API_KEY) config.serperApiKey = process.env.SERPER_API_KEY;
  fs.mkdirSync(dir, { recursive: true });
  writeJ(P(dir, 'form.json'), form);
  writeJ(P(dir, 'config.json'), config);
  const ctx = { execId: path.basename(dir), serp: null, binaries: [] };
  const s = first(await runNode('validate_request', {}, { 'Content Request Form': form, Configuration: config }, ctx));
  save(dir, s);
  log(dir, 'new -> ' + (s.fatal ? 'FATAL ' + s.errorMessage : s.stage));
  if (s.fatal) return ['FATAL', s.errorMessage];
  return ['OK', 'request ' + s.request.requestId + ', first stage ' + s.stage + '. Next: acquire, then fetch, serp, step.'];
}

async function cmdAcquire(dir, manualFile) {
  let s = load(dir);
  const ctx = ctxFor(dir, s);
  if (manualFile) {
    const manual = readJ(manualFile);
    const videos = s.acquisition.videos.map((v) => {
      const m = manual[v.id];
      const base = { ...v, title: '', creator: '', creatorUrl: '', status: 'unavailable', method: '', language: '', segments: [], limitations: [], attempts: [], retrievedAt: new Date().toISOString() };
      if (!m) { base.limitations.push('No manual transcript supplied.'); return base; }
      const lines = m.lines || [];
      const segments = lines.map((l, i) => ({ id: v.id + '-S' + (i + 1), start: Number(l.start) || 0, end: Number(l.end ?? (lines[i + 1] ? lines[i + 1].start : l.start)) || 0, text: String(l.text) }));
      const chars = segments.reduce((n, x) => n + x.text.length, 0);
      Object.assign(base, { title: m.title || '', creator: m.creator || '', method: m.method || 'Manual transcript', language: m.language || '', segments, durationSec: segments.length ? Math.round(segments[segments.length - 1].end) : 0 });
      if (chars < 150) { base.status = 'unavailable'; base.segments = []; base.limitations.push('Transcript too short (' + chars + ' characters).'); }
      else base.status = 'usable';
      return base;
    });
    const usable = videos.filter((v) => v.status === 'usable');
    s.research = { acquiredAt: new Date().toISOString(), videos, sources: [], limitations: [], keywordMetrics: { volume: null, kd: null, cpc: null }, transcriptProvider: 'manual' };
    s.hasUsableTranscript = usable.length > 0;
    s.fatal = !usable.length;
    s.errorMessage = usable.length ? '' : 'No usable transcript in the manual file.';
  } else {
    s = first(await runNode('acquire', s, {}, ctx));
  }
  save(dir, s);
  log(dir, 'acquire -> usable ' + s.hasUsableTranscript);
  if (!s.hasUsableTranscript) return ['FATAL', s.errorMessage || 'No usable transcript. Use manual transcripts (see SKILL.md).'];
  return ['OK', s.research.videos.map((v) => v.id + ' ' + v.status + ' (' + v.method + ', ' + v.segments.length + ' lines)').join('; ')];
}

async function cmdFetch(dir) {
  let s = load(dir);
  s = first(await runNode('fetch_sources', s, {}, ctxFor(dir, s)));
  save(dir, s);
  log(dir, 'fetch -> ' + s.research.sources.length + ' sources');
  return ['OK', s.research.sources.map((x) => x.id + ' ' + x.status).join('; ') || 'no supporting URLs'];
}

async function cmdSerp(dir, serpFile) {
  let s = load(dir);
  if (serpFile) fs.copyFileSync(serpFile, P(dir, 'serp.json'));
  const ctx = ctxFor(dir, s);
  // The Google node needs a key to run its search path; the recorded serp file answers it locally.
  // Without a recorded serp file the Google node is skipped (key blanked).
  const key = ctx.serp ? readJ(P(dir, 'config.json')).serperApiKey : '';
  s.config = { ...s.config, serperApiKey: key };
  s = first(await runNode('google_seo', s, {}, ctx));
  save(dir, s);
  log(dir, 'serp -> ' + s.research.serp.status);
  return ['OK', 'serp ' + s.research.serp.status + ', ' + (s.research.serp.organic || []).length + ' results'];
}

async function cmdSubmit(dir, file) {
  const build = readJ(P(dir, 'build.json'));
  const value = readJ(file);
  const content = [];
  if (build.stage === 'research' && value.searchLog) {
    for (const q of value.searchLog.queries || []) content.push({ type: 'server_tool_use', name: 'web_search', input: { query: q } });
    content.push({ type: 'web_search_tool_result', content: (value.searchLog.results || []).map((r) => ({ type: 'web_search_result', url: r.url, title: r.title || '', page_age: r.page_age || '' })) });
    delete value.searchLog;
  }
  content.push({ type: 'tool_use', name: 'submit_' + build.stage, input: value });
  const r = { type: 'message', model: 'claude-local-session', content, stop_reason: 'tool_use' };
  const s = first(await runNode('parse_ai_response', r, { 'Build AI Request': build }, { execId: build.request.requestId, serp: null, binaries: [] }));
  save(dir, s);
  log(dir, 'submit ' + build.stage + ' -> route ' + s.route + (s.formatNote ? ' (format note: ' + s.formatNote + ')' : ''));
  if (s.fatal) return ['FATAL', s.errorMessage];
  return advance(dir);
}

async function cmdPackage(dir, outDir) {
  const s = load(dir);
  if (!s.status) return ['ERROR', 'run step until REVIEW_DONE first'];
  const ctx = ctxFor(dir, s);
  const out = first(await runNode('build_package', s, {}, ctx));
  fs.mkdirSync(outDir, { recursive: true });
  writeJ(P(outDir, 'result.json'), { requestId: out.requestId, status: out.status, publishReady: out.publishReady, metrics: out.metrics, cms: out.cms });
  const bin = ctx.binaries[0];
  const zipPath = P(outDir, bin.fileName);
  fs.writeFileSync(zipPath, bin.buffer);
  log(dir, 'package -> ' + zipPath);
  return ['OK', zipPath];
}

function cmdStatus(dir) {
  const s = load(dir);
  return ['STATUS', JSON.stringify({ stage: s.stage, route: s.route, fatal: s.fatal, draftVersion: s.draftVersion, autoRevision: s.autoRevision, status: s.status, error: s.errorMessage || '' })];
}

// Set the exit code and let the event loop drain. Calling process.exit() while an
// open HTTP socket is still closing aborts with a libuv assertion on Windows.
// The unref'd timer is a fallback: it force-exits only if something else hangs.
function finishWith(code) {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 3000).unref();
}

(async () => {
  const [cmd, dir, a, b] = process.argv.slice(2);
  const usage = 'usage: run.js doctor | new|acquire|fetch|serp|step|submit|status|package <runDir> [...]';
  if (cmd === 'doctor') {
    const major = +process.versions.node.split('.')[0];
    console.log((major >= 18 ? 'OK' : 'FATAL') + ': node ' + process.versions.node + (major >= 18 ? '' : ' (need 18+)'));
    for (const f of fs.readdirSync(NODES)) console.log('OK: ' + f);
    try { const r = await fetch('https://www.youtube.com/', { method: 'HEAD' }); console.log('OK: network, youtube ' + r.status); }
    catch (e) { console.log('FATAL: no network (' + e.message + ')'); process.exitCode = 2; return; }
    process.exitCode = major >= 18 ? 0 : 2;
    return;
  }
  if (!cmd || !dir) { console.log(usage); process.exit(64); }
  let res;
  switch (cmd) {
    case 'new': res = await cmdNew(dir, a, b); break;
    case 'acquire': res = await cmdAcquire(dir, a); break;
    case 'fetch': res = await cmdFetch(dir); break;
    case 'serp': res = await cmdSerp(dir, a); break;
    case 'step': res = await advance(dir); break;
    case 'submit': res = await cmdSubmit(dir, a); break;
    case 'status': res = cmdStatus(dir); break;
    case 'package': res = await cmdPackage(dir, a); break;
    default: console.log(usage); process.exit(64);
  }
  console.log(res[0] + ': ' + res[1]);
  finishWith(res[0] === 'ERROR' || res[0] === 'FATAL' ? 2 : 0);
})().catch((e) => { console.log('ERROR: ' + (e.stack || e.message)); finishWith(1); });
