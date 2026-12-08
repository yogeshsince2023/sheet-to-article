// ===== Acquire YouTube Transcripts =====
// Order of attempts per video (videos are processed one after another):
//   1) Supadata "native" captions (reliable from cloud servers; needs API key)
//   2) Direct YouTube captions (free; may be blocked on some cloud IPs)
//   3) Supadata AI transcription — ONLY if the requester gave transcription permission
// Every attempt is logged on the video so the reviewer can see exactly what happened.
const helpers=this.helpers;
const s=JSON.parse(JSON.stringify($input.first().json));
const cfg=s.config||{},acq=s.acquisition;
let key='';
try{key=String($env.SUPADATA_API_KEY||'').trim();}catch(e){}
if(!key)key=String(cfg.supadataApiKey||'').trim();
if(/PASTE|YOUR_|^x+$/i.test(key))key='';
const langs=acq.languages.length?acq.languages:['en'];
const waitMs=Math.min(Math.max(Number(cfg.maxTranscriptWaitSeconds)||240,30),280)*1000;
const maxChars=Math.max(Number(cfg.maxTranscriptCharsPerVideo)||120000,10000);
const UA_WEB='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep=ms=>new Promise(r=>{if(typeof setTimeout==='function')setTimeout(r,ms);else r();});
const asText=b=>typeof b==='string'?b:(b&&typeof b.toString==='function'&&!(b.constructor===Object))?b.toString('utf8'):JSON.stringify(b);
function decode(t){
 let x=String(t??'');
 for(let i=0;i<2;i++)x=x.replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&quot;/g,'"').replace(/&apos;|&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&');
 return x;
}
function clean(t){
 return decode(t).replace(/<[^>]+>/g,' ')
  .replace(/\[(?:music|applause|laughter|laughs|silence|background noise|noise|cheering|संगीत|सगीत)[^\]]*\]/gi,' ')
  .replace(/\((?:music|applause|laughter)\)/gi,' ').replace(/[♪♫]+/g,' ').replace(/^\s*>>\s*|\s>>\s/g,' ')
  .replace(/\s+/g,' ').trim();
}
// Merge tiny caption lines into ~30-second readable passages with stable ids (V1-S1, V1-S2…)
function merge(raw,vid){
 const items=raw.map(r=>({start:Number(r.start)||0,end:(Number(r.start)||0)+(Number(r.dur)||0),text:clean(r.text)})).filter(r=>r.text).sort((a,b)=>a.start-b.start);
 const out=[];let cur=null,total=0,truncated=false;
 for(const it of items){
  if(total>maxChars){truncated=true;break;}
  if(!cur)cur={start:it.start,end:it.end,text:it.text};
  else{
   if(cur.text.endsWith(it.text))continue; // rolling auto-caption duplicates
   cur.text+=' '+it.text;cur.end=Math.max(cur.end,it.end);
  }
  const len=cur.end-cur.start;
  if((len>=30&&/[.!?।]$/.test(cur.text))||len>=45||cur.text.length>=650){total+=cur.text.length;out.push(cur);cur=null;}
 }
 if(cur&&!truncated)out.push(cur);
 return {segments:out.map((x,i)=>({id:vid+'-S'+(i+1),start:Math.round(x.start*10)/10,end:Math.round(x.end*10)/10,text:x.text})),truncated};
}
async function get(url,opts={}){
 return helpers.httpRequest({method:'GET',url,timeout:opts.timeout||60000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:opts.json!==false,headers:opts.headers||{},qs:opts.qs,...(opts.extra||{})});
}
async function oembed(v){
 try{const r=await get('https://www.youtube.com/oembed',{qs:{url:v.url,format:'json'},timeout:20000});
  const b=typeof r.body==='string'?JSON.parse(r.body):r.body;if(r.statusCode===200&&b)return {title:b.title||'',creator:b.author_name||'',creatorUrl:b.author_url||''};
  return {error:'oEmbed HTTP '+r.statusCode+(r.statusCode===401||r.statusCode===403?' (embedding disabled, private or restricted video)':r.statusCode===404?' (video not found or private)':'')};
 }catch(e){return {error:'oEmbed failed: '+e.message};}
}
function errMsg(r){const b=r.body||{};return 'HTTP '+r.statusCode+(b.message||b.error||b.details?': '+[b.error,b.message,b.details].filter(Boolean).join(' — '):'');}
function fromSupadata(body){
 const content=Array.isArray(body?.content)?body.content:Array.isArray(body?.result?.content)?body.result.content:null;
 if(!content)return null;
 return {raw:content.map(c=>({start:(c.offset||0)/1000,dur:(c.duration||0)/1000,text:c.text})),lang:body.lang||body.result?.lang||'',available:body.availableLangs||body.result?.availableLangs||[]};
}
let lastSupadataCall=0;
// Free plan = 1 request/second: space calls ~1.3s apart and retry politely on HTTP 429.
async function supaGet(url,opts){
 for(let attempt=0;attempt<4;attempt++){
  const gap=Date.now()-lastSupadataCall;if(gap<1300)await sleep(1300-gap);
  lastSupadataCall=Date.now();
  const r=await get(url,opts);
  if(r.statusCode!==429)return r;
  await sleep(2000*(attempt+1));
 }
 throw Error('Supadata rate limit or monthly credits exhausted (HTTP 429). Check your Supadata dashboard.');
}
async function supadata(v,mode,lang){
 const r=await supaGet('https://api.supadata.ai/v1/transcript',{qs:{url:v.url,lang,text:'false',mode},headers:{'x-api-key':key},timeout:mode==='native'?60000:120000});
 if(r.statusCode===206)return {none:true,note:'Supadata: this video has no captions/transcript ('+mode+').'};
 if(r.statusCode===401||r.statusCode===403&&/key|auth/i.test(JSON.stringify(r.body||'')))throw Error('Supadata API key rejected — check SUPADATA_API_KEY / Configuration.');
 if(r.statusCode===202||r.body?.jobId){
  const jobId=r.body?.jobId;if(!jobId)throw Error('Supadata returned 202 without a job id.');
  const deadline=Date.now()+waitMs;
  while(Date.now()<deadline){
   await sleep(3000);
   const j=await supaGet('https://api.supadata.ai/v1/transcript/'+encodeURIComponent(jobId),{headers:{'x-api-key':key},timeout:30000});
   const st=j.body?.status;
   if(st==='completed'){const t=fromSupadata(j.body);if(t)return t;throw Error('Supadata job completed without transcript content.');}
   if(st==='failed')throw Error('Supadata AI transcription failed: '+JSON.stringify(j.body?.error||'unknown error'));
   if(j.statusCode>=400&&j.statusCode!==404)throw Error('Supadata job polling '+errMsg(j));
  }
  throw Error('AI transcription still running after '+Math.round(waitMs/1000)+'s (job '+jobId+'). Resubmit later or use a shorter video.');
 }
 if(r.statusCode!==200)throw Error('Supadata '+errMsg(r));
 const t=fromSupadata(r.body);if(!t)throw Error('Supadata returned an unexpected response.');
 return t;
}
async function supadataBest(v,mode){
 let t=await supadata(v,mode,langs[0]);
 if(t.none)return t;
 // If Supadata fell back to a language we don't want but a preferred one exists, re-request it.
 if(mode==='native'&&t.lang&&!langs.some(l=>t.lang.toLowerCase().startsWith(l))){
  const alt=langs.find(l=>(t.available||[]).some(a=>String(a).toLowerCase().startsWith(l)));
  if(alt){const t2=await supadata(v,mode,alt);if(!t2.none)t=t2;}
 }
 return t;
}
function parseCaptions(body){
 const txt=asText(body).trim(),raw=[];
 if(txt.startsWith('{')){const j=JSON.parse(txt);for(const e of j.events||[])if(e.segs)raw.push({start:(e.tStartMs||0)/1000,dur:(e.dDurationMs||0)/1000,text:e.segs.map(x=>x.utf8||'').join('')});return raw;}
 let m,re=/<text[^>]*\bstart="([\d.]+)"(?:[^>]*\bdur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
 while((m=re.exec(txt)))raw.push({start:+m[1],dur:+(m[2]||0),text:m[3]});
 if(!raw.length){re=/<p[^>]*\bt="(\d+)"(?:[^>]*\bd="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;while((m=re.exec(txt)))raw.push({start:+m[1]/1000,dur:+(m[2]||0)/1000,text:m[3]});}
 return raw;
}
function pickTrack(tracks){
 const manual=tracks.filter(t=>t.kind!=='asr'),asr=tracks.filter(t=>t.kind==='asr');
 for(const l of langs){const t=manual.find(x=>String(x.languageCode).toLowerCase().startsWith(l));if(t)return t;}
 for(const l of langs){const t=asr.find(x=>String(x.languageCode).toLowerCase().startsWith(l));if(t)return t;}
 return manual[0]||asr[0]||null;
}
async function directYouTube(v){
 const notes=[];let tracks=[],details={};
 // A) Android innertube player (usually works without PO tokens)
 try{
  const r=await helpers.httpRequest({method:'POST',url:'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',json:true,timeout:30000,returnFullResponse:true,ignoreHttpStatusErrors:true,
   headers:{'Content-Type':'application/json','User-Agent':'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip','X-YouTube-Client-Name':'3','X-YouTube-Client-Version':'20.10.38'},
   body:{context:{client:{clientName:'ANDROID',clientVersion:'20.10.38',androidSdkVersion:30,hl:'en',gl:'IN'}},videoId:v.videoId,contentCheckOk:true,racyCheckOk:true}});
  const b=typeof r.body==='string'?JSON.parse(r.body):r.body;
  details=b?.videoDetails||{};
  const ps=b?.playabilityStatus;
  if(ps&&ps.status!=='OK')notes.push('YouTube player: '+ps.status+(ps.reason?' — '+ps.reason:''));
  tracks=b?.captions?.playerCaptionsTracklistRenderer?.captionTracks||[];
 }catch(e){notes.push('YouTube player request failed: '+e.message);}
 // B) Watch-page fallback
 if(!tracks.length){
  try{
   const r=await get('https://www.youtube.com/watch',{qs:{v:v.videoId,hl:'en',bpctr:'9999999999',has_verified:'1'},json:false,timeout:30000,headers:{'User-Agent':UA_WEB,'Accept-Language':'en-US,en;q=0.9','Cookie':'CONSENT=YES+cb; SOCS=CAI'}});
   const html=asText(r.body);
   if(/g-recaptcha|unusual traffic|confirm you.re not a bot/i.test(html))notes.push('YouTube is asking this server to prove it is not a bot (server IP blocked).');
   const m=html.match(/"captionTracks":(\[.*?\])\s*,\s*"audioTracks"/s)||html.match(/"captionTracks":(\[.*?\])/s);
   if(m){try{tracks=JSON.parse(m[1]);}catch(e){}}
   if(!details.title){const t=html.match(/"title":"((?:[^"\\]|\\.)*)","lengthSeconds"/);if(t)details.title=JSON.parse('"'+t[1]+'"');}
  }catch(e){notes.push('YouTube watch page failed: '+e.message);}
 }
 if(!tracks.length)return {none:true,note:'Direct YouTube: no caption tracks returned. '+notes.join(' ')};
 const track=pickTrack(tracks);
 const base=String(track.baseUrl||'').replace(/\\u0026/g,'&');
 let raw=[];
 for(const url of [base.replace(/&fmt=[^&]*/,''),base.replace(/&fmt=[^&]*/,'')+'&fmt=json3']){
  try{const r=await get(url,{json:false,timeout:30000,headers:{'User-Agent':UA_WEB,'Accept-Language':'en-US,en;q=0.9'}});
   if(r.statusCode===200){raw=parseCaptions(r.body);if(raw.length)break;}else notes.push('Caption download HTTP '+r.statusCode);
  }catch(e){notes.push('Caption download failed: '+e.message);}
 }
 if(!raw.length)return {none:false,error:'Direct YouTube: caption track found but download was empty/blocked. '+notes.join(' ')};
 return {raw,lang:track.languageCode||'',asr:track.kind==='asr',details};
}
async function acquire(v){
 const out={...v,title:'',creator:'',creatorUrl:'',status:'unavailable',method:'',language:'',segments:[],limitations:[],attempts:[],retrievedAt:new Date().toISOString()};
 const meta=await oembed(v);
 if(meta.error)out.attempts.push(meta.error);else Object.assign(out,meta);
 let got=null,noCaptions=false;
 const tryIt=async(label,fn)=>{if(got)return;try{const t=await fn();if(t.none){noCaptions=noCaptions||/no captions|no caption tracks/i.test(t.note);out.attempts.push(label+': '+t.note);return;}if(t.error){out.attempts.push(label+': '+t.error);return;}got={...t,label};out.attempts.push(label+': success ('+(t.raw||[]).length+' caption lines)');}catch(e){out.attempts.push(label+': '+e.message);}};
 const order=cfg.preferFreeYouTubeFirst?['direct','native']:['native','direct'];
 for(const o of order){
  if(o==='native'&&key)await tryIt('Supadata captions',()=>supadataBest(v,'native'));
  if(o==='direct')await tryIt('Direct YouTube captions',()=>directYouTube(v));
 }
 if(!key)out.attempts.push('Supadata skipped: no API key configured (set SUPADATA_API_KEY).');
 if(!got&&acq.allowAiTranscription&&key)await tryIt('Supadata AI transcription',()=>supadata(v,'generate',langs[0]));
 if(!got&&!acq.allowAiTranscription)out.attempts.push('AI transcription not attempted: requester chose "Captions only".');
 if(!got){out.limitations.push('No usable transcript could be obtained. This video was NOT used as evidence.');return out;}
 const {segments,truncated}=merge(got.raw,v.id);
 const chars=segments.reduce((n,x)=>n+x.text.length,0);
 if(got.details&&!out.title)out.title=got.details.title||'';
 if(got.details&&!out.creator)out.creator=got.details.author||'';
 out.language=got.lang||'';
 out.method=got.label==='Supadata AI transcription'?'AI speech-to-text (Supadata)':got.label==='Direct YouTube captions'?(got.asr?'YouTube auto-generated captions':'YouTube creator captions'):'YouTube captions via Supadata';
 out.durationSec=segments.length?Math.round(segments[segments.length-1].end):0;
 out.segments=segments;
 if(chars<150){out.status='unavailable';out.limitations.push('Transcript too short to be meaningful ('+chars+' characters). Not used as evidence.');out.segments=[];return out;}
 out.status='usable';
 if(/auto-generated|AI speech|Supadata/i.test(out.method))out.limitations.push('Machine-generated or unverified captions may mis-hear place names, numbers and prices; check them against the video.');
 if(out.language&&!langs.some(l=>out.language.toLowerCase().startsWith(l)))out.limitations.push('Transcript language is "'+out.language+'", not one of the preferred languages ('+langs.join(', ')+').');
 if(truncated)out.limitations.push('Very long transcript: only the first ~'+maxChars+' characters were analysed.');
 out.limitations.push('Speaker identity is taken from the YouTube channel name ('+(out.creator||'unknown')+'); it has not been verified as an expert credential.');
 return out;
}
const videos=[];
for(const v of acq.videos)videos.push(await acquire(v)); // one at a time (free-plan safe)
const usable=videos.filter(v=>v.status==='usable');
s.research={acquiredAt:new Date().toISOString(),videos,sources:[],limitations:[],keywordMetrics:{volume:null,kd:null,cpc:null},transcriptProvider:key?'supadata+direct':'direct-only'};
s.hasUsableTranscript=usable.length>0;
if(!usable.length){
 s.fatal=true;
 s.errorMessage='No usable transcript could be obtained from any of the YouTube videos, so no expert-led article was generated. '+videos.map(v=>v.id+' ('+v.url+'): '+v.attempts.join(' | ')).join('   ')+(key?'':'   FIX: add a Supadata API key (free tier at supadata.ai) — direct YouTube access is often blocked on cloud servers.')+(acq.allowAiTranscription?'':'   If the videos have no captions, resubmit choosing "I have permission to transcribe…".');
}else{s.fatal=false;s.errorMessage='';}
return [{json:s}];
