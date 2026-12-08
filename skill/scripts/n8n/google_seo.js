// ===== Google SEO Research (Serper.dev / SerpApi) — OPTIONAL in v7 =====
// Adds Google SEO signals (top-10 titles, People-also-ask, related searches, competitor headings) and a few
// extra reputable pages + price pages. Claude's own web research (next stage) is the main content source.
// Never blocks the run: if no key or the search fails, the article is still written and the report says so.
const helpers=this.helpers;
const s=JSON.parse(JSON.stringify($input.first().json));
const cfg=s.config||{},acq=s.acquisition||{};
let key='';
try{key=String($env.SERPER_API_KEY||'').trim();}catch(e){}
if(!key)key=String(cfg.serperApiKey||'').trim();
if(/PASTE|YOUR_|^x+$/i.test(key))key='';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const exclude=(acq.excludeDomains||[]).map(d=>d.toLowerCase());
const host=u=>{const m=String(u||'').match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@\/?#]*@)?([^\/?#:]+)/i);return m?m[1].toLowerCase().replace(/^www\./,''):'';};
const isExcluded=u=>{const h=host(u);return exclude.some(d=>h===d||h.endsWith('.'+d));};
const own=new Set((s.research.sources||[]).map(x=>String(x.url).replace(/[#?].*$/,'').replace(/\/$/,'')));
function decode(t){return String(t).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&rsquo;|&lsquo;/g,"'").replace(/&rdquo;|&ldquo;/g,'"').replace(/&ndash;|&mdash;/g,'-').replace(/&amp;/g,'&');}
function strip(html){return String(html).replace(/<(script|style|noscript|svg|iframe|template|form|nav|footer)[\s\S]*?<\/\1>/gi,' ');}
function toText(html){
 return decode(strip(html).replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article|td|th|dd|dt)>/gi,'\n').replace(/<li[^>]*>/gi,'\n• ').replace(/<[^>]+>/g,' '))
  .split('\n').map(x=>x.replace(/\s+/g,' ').trim()).filter(x=>x.length>=25&&((x.match(/[{}\[\]|<>\\"=]/g)||[]).length/x.length)<0.03&&!/\{\{|\}\}|\[\[|wt\":|data-mw|class=/.test(x)).join('\n');
}
function headings(html){const out=[];const re=/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi;let m;while((m=re.exec(strip(html)))&&out.length<40){const t=decode(m[2].replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim();if(t&&t.length<160)out.push('H'+m[1]+': '+t);}return out;}
function chunk(text,id,max){const out=[];let cur='';for(const p of text.split('\n')){if((cur+' '+p).length>700&&cur){out.push(cur.trim());cur='';}cur+=' '+p;}if(cur.trim())out.push(cur.trim());return out.slice(0,max).map((t,i)=>({id:id+'-P'+(i+1),text:t}));}
const SOCIAL=/(^|\.)(youtube\.com|youtu\.be|instagram\.com|facebook\.com|x\.com|twitter\.com|reddit\.com|quora\.com|pinterest\.com|linkedin\.com|tiktok\.com)$/i;
const serp={status:'skipped',provider:'serper.dev',query:'',country:cfg.googleCountry||'in',language:cfg.googleLanguage||'en',excludedDomains:exclude,organic:[],excludedResults:[],peopleAlsoAsk:[],relatedSearches:[],competitors:[],medianWordCount:null,notes:[]};
async function search(q){
 const serperFirst=!/^[a-f0-9]{64}$/i.test(key);
 for(const which of serperFirst?['serper','serpapi']:['serpapi','serper']){
  try{
   if(which==='serper'){const r=await helpers.httpRequest({method:'POST',url:'https://google.serper.dev/search',json:true,returnFullResponse:true,ignoreHttpStatusErrors:true,timeout:30000,headers:{'X-API-KEY':key,'Content-Type':'application/json'},body:{q,gl:serp.country,hl:serp.language,num:10}});if(r.statusCode===200)return (r.body.organic||[]).map(o=>({title:o.title,url:o.link,position:o.position}));}
   else{const r=await helpers.httpRequest({method:'GET',url:'https://serpapi.com/search.json',qs:{engine:'google',q,gl:serp.country,hl:serp.language,num:10,api_key:key},json:true,returnFullResponse:true,ignoreHttpStatusErrors:true,timeout:45000});if(r.statusCode===200&&!r.body.error)return (r.body.organic_results||[]).map(o=>({title:o.title,url:o.link,position:o.position}));}
  }catch(e){}
 }
 return null;
}
if(!key){serp.notes.push('Google research skipped: no Serper/SerpApi key. Claude web research still runs; only Google SEO signals (People-also-ask, competitor headings) are missing.');}
else{
 const base=s.request.primaryKeyword.trim();
 const q=(base+' '+exclude.slice(0,10).map(d=>'-site:'+d).join(' ')).trim();
 serp.query=q;
 try{
  const pushOrganic=list=>{for(const o of list||[]){const row={position:o.position,title:o.title||'',url:o.link||'',domain:host(o.link||''),snippet:o.snippet||''};if(isExcluded(row.url))serp.excludedResults.push(row);else serp.organic.push(row);}};
  async function viaSerper(){
   const r=await helpers.httpRequest({method:'POST',url:'https://google.serper.dev/search',json:true,returnFullResponse:true,ignoreHttpStatusErrors:true,timeout:30000,headers:{'X-API-KEY':key,'Content-Type':'application/json'},body:{q,gl:serp.country,hl:serp.language,num:10}});
   const b=typeof r.body==='string'?JSON.parse(r.body):r.body;
   if(r.statusCode!==200)return {ok:false,code:r.statusCode,msg:'Serper HTTP '+r.statusCode+': '+JSON.stringify(b||'').slice(0,200)};
   pushOrganic(b.organic);
   serp.peopleAlsoAsk=(b.peopleAlsoAsk||[]).map(x=>({question:x.question||'',snippet:x.snippet||'',url:x.link||''}));
   serp.relatedSearches=(b.relatedSearches||[]).map(x=>x.query).filter(Boolean);
   serp.provider='serper.dev';return {ok:true};
  }
  async function viaSerpApi(){
   const r=await helpers.httpRequest({method:'GET',url:'https://serpapi.com/search.json',qs:{engine:'google',q,gl:serp.country,hl:serp.language,num:10,api_key:key},json:true,returnFullResponse:true,ignoreHttpStatusErrors:true,timeout:45000});
   const b=typeof r.body==='string'?JSON.parse(r.body):r.body;
   if(r.statusCode!==200||b?.error)return {ok:false,code:r.statusCode,msg:'SerpApi HTTP '+r.statusCode+': '+String(b?.error||JSON.stringify(b||'')).slice(0,200)};
   pushOrganic(b.organic_results);
   serp.peopleAlsoAsk=(b.related_questions||[]).map(x=>({question:x.question||'',snippet:x.snippet||'',url:x.link||''}));
   serp.relatedSearches=(b.related_searches||[]).map(x=>x.query).filter(Boolean);
   serp.provider='serpapi.com';return {ok:true};
  }
  const order=/^[a-f0-9]{64}$/i.test(key)?[viaSerpApi,viaSerper]:[viaSerper,viaSerpApi];
  const errs=[];let done=false;
  for(const fn of order){const res=await fn();if(res.ok){done=true;break;}errs.push(res.msg);if(res.code===429)break;}
  if(!done)throw Error(errs.join(' | ')+' — check that serperApiKey is a valid key from serper.dev or serpapi.com, has no spaces, and still has credits.');
  serp.peopleAlsoAsk=serp.peopleAlsoAsk.filter(x=>x.question&&!isExcluded(x.url));
  serp.status='ok';
 }catch(e){serp.status='failed';serp.notes.push('Google research failed: '+e.message+' Claude web research still runs.');}
}
if(serp.status==='ok'){
 const want=Math.min(Math.max(Number(cfg.competitorPagesToRead)||3,1),5);
 const candidates=serp.organic.filter(o=>o.url&&o.domain&&!SOCIAL.test(o.domain)&&!own.has(o.url.replace(/[#?].*$/,'').replace(/\/$/,'')));
 const counts=[];let n=0;
 for(const o of candidates){
  if(counts.length>=want||n>=want+4)break;
  n++;const id='G'+n,comp={id,position:o.position,title:o.title,url:o.url,domain:o.domain,status:'unavailable',headings:[],wordCount:null};
  const src={id,url:o.url,reference:o.title+' — '+o.url+' (Google #'+o.position+')',kind:'serp',status:'unavailable',retrievedAt:new Date().toISOString(),passages:[],limitations:['Third-party page ranking #'+o.position+' on Google for "'+s.request.primaryKeyword+'". Use only to check facts and topic coverage — never copy its wording, and never mention it in the article.']};
  try{
   const r=await helpers.httpRequest({method:'GET',url:o.url,timeout:20000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:false,headers:{'User-Agent':UA,'Accept':'text/html','Accept-Language':'en-IN,en;q=0.9'}});
   const html=typeof r.body==='string'?r.body:(r.body&&r.body.toString)?r.body.toString('utf8'):'';
   if(r.statusCode===200&&html){
    const text=toText(html),words=(text.match(/\S+/g)||[]).length;
    comp.headings=headings(html);comp.wordCount=words;
    const tt=(s.request.topic+' '+s.request.primaryKeyword).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>=4);
    if(words>150&&tt.length&&!tt.some(w=>text.toLowerCase().includes(w))){src.limitations.push('Off-topic page — not used.');}
    else if(words>150){comp.status='usable';src.status='usable';src.passages=chunk(text,id,25);counts.push(words);}
    else src.limitations.push('Very little readable text (page may need JavaScript).');
   }else src.limitations.push('HTTP '+r.statusCode+' — not read.');
  }catch(e){src.limitations.push('Fetch failed: '+e.message);}
  serp.competitors.push(comp);
 }
 if(counts.length){counts.sort((a,b)=>a-b);serp.medianWordCount=counts[Math.floor(counts.length/2)];serp.notes.push('Competitor word counts include menus/sidebars, so treat the median as a rough guide.');}
}
// ===== Extra reputable pages (S*) — supplements Claude's own web research =====
const webResearch={status:'skipped',queries:[],pages:[],notes:[]};
const TIER=d=>/(\.gov|\.nic\.in|\.gov\.in|\.gouv\.|\.go\.)|unesco\.org|asi\.nic|incredibleindia|tourism/.test(d)?{tier:1,label:'Official / government'}:
 /wikipedia\.org|britannica\.com|wikivoyage\.org/.test(d)?{tier:2,label:'Reference'}:
 /lonelyplanet|nationalgeographic|cntraveller|cntraveler|bbc\.|theguardian|nytimes|thehindu|hindustantimes|indianexpress|timesofindia|indiatimes|ndtv|news18|outlookindia|outlooktraveller|travelandleisure|fodors|roughguides|smithsonianmag|reuters/.test(d)?{tier:3,label:'Major publisher / travel guide'}:{tier:4,label:'Other website'};
const wantPages=Math.min(Math.max(Number(cfg.webPagesToRead)||0,0),12);
if(key&&serp.status==='ok'&&wantPages>0){
 const kw=s.request.primaryKeyword.trim(),t=s.request.pageType,topic=(s.request.topic||kw).trim();
 const sub={attraction:[topic+' timings tickets how to reach',topic+' history architecture facts',topic+' visitor guide tips rules'],
  destination:[topic+' how to reach best time to visit',topic+' places to visit itinerary days',topic+' where to stay food local tips'],
  tour:[topic+' itinerary days package inclusions',topic+' how to reach route',topic+' things to carry safety'],
  landing:[topic+' list distance timings',topic+' how to reach best time'],
  blog:[topic+' complete guide',topic+' how to reach best time tips']}[t]||[topic+' guide'];
 const nQ=Math.min(Math.max(Number(cfg.webResearchQueries)||2,1),4);
 webResearch.queries=sub.slice(0,nQ).map(q=>(q+' '+exclude.slice(0,8).map(d=>'-site:'+d).join(' ')).trim());
 const pool=new Map();
 const addAll=(list,qi)=>{for(const o of list||[]){const url=String(o.url||o.link||'').replace(/#.*$/,'');const d=host(url);if(!url||!d||isExcluded(url)||own.has(url.replace(/[?].*$/,'').replace(/\/$/,''))||SOCIAL.test(d))continue;const k=url.replace(/[?].*$/,'').replace(/\/$/,'');const prev=pool.get(k);const score=TIER(d).tier*10+(o.position||10)+qi;if(!prev||score<prev.score)pool.set(k,{url,domain:d,title:o.title||'',position:o.position||10,score,...TIER(d)});}};
 addAll(serp.organic,0);
 const extra=await Promise.all(webResearch.queries.map(search));
 extra.forEach((l,i)=>addAll(l,i+1));
 const perDomain=new Map(),cands=[...pool.values()].sort((a,b)=>a.score-b.score).filter(c=>{const n=perDomain.get(c.domain)||0;if(n>=2)return false;perDomain.set(c.domain,n+1);return true;});
 const STOPW=new Set(['the','and','for','with','near','from','best','guide','visit','places','place','complete','tips','india','about','your','what','when','where','which']);
 const topicTok=[...new Set((topic+' '+kw+' '+(s.request.targetLocation||'')).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>=4&&!STOPW.has(w)))];
 const needTok=[...new Set((sub.join(' ')+' '+(s.request.secondaryKeywords||[]).join(' ')).toLowerCase().replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>=4&&!STOPW.has(w)))];
 const read=[];
 for(let i=0;i<cands.length&&read.filter(r=>r.status==='usable').length<wantPages;i+=4){
  const batch=cands.slice(i,i+4);
  read.push(...await Promise.all(batch.map(async c=>{
   const page={...c,status:'unavailable',passages:[]};
   try{
    const r=await helpers.httpRequest({method:'GET',url:c.url,timeout:15000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:false,headers:{'User-Agent':UA,'Accept':'text/html','Accept-Language':'en-IN,en;q=0.9'}});
    const html=typeof r.body==='string'?r.body:(r.body&&r.body.toString)?r.body.toString('utf8'):'';
    if(r.statusCode!==200||!html){page.status='HTTP '+r.statusCode;return page;}
    const text=toText(html),low=text.toLowerCase();
    if((text.match(/\S+/g)||[]).length<150){page.status='too little text';return page;}
    if(topicTok.length&&!topicTok.some(w=>low.includes(w))){page.status='off-topic';return page;}
    const ps=chunk(text,'x',60).map(p=>{const l=p.text.toLowerCase();let sc=0;for(const w of topicTok)if(l.includes(w))sc+=3;for(const w of needTok)if(l.includes(w))sc+=1;if(/\d/.test(l))sc+=1;return {text:p.text,sc};}).filter(p=>p.sc>=3).sort((a,b)=>b.sc-a.sc).slice(0,8);
    if(!ps.length){page.status='no relevant passages';return page;}
    page.status='usable';page.passages=ps;return page;
   }catch(e){page.status='not readable';return page;}
  })));
 }
 const usable=read.filter(r=>r.status==='usable').slice(0,wantPages),budget=Math.max(Number(cfg.maxWebResearchChars)||25000,5000);
 let used=0;
 usable.forEach((p,i)=>{
  const id='S'+(i+1),keep=[];
  for(const q of p.passages){if(used+q.text.length>budget)break;used+=q.text.length;keep.push(q);}
  p.id=id;p.kept=keep.length;
  if(keep.length)s.research.sources.push({id,url:p.url,reference:p.title+' — '+p.url,kind:'research',tier:p.tier,tierLabel:p.label,status:'usable',retrievedAt:new Date().toISOString(),passages:keep.map((q,j)=>({id:id+'-P'+(j+1),text:q.text})),limitations:[p.label+' source (reputation tier '+p.tier+' of 4). Use for facts and content in our own words — never copy its sentences and never name or link it unless it is an official source.']});
 });
 webResearch.pages=read.map(p=>({id:p.id||'',domain:p.domain,title:p.title,tier:p.tier,tierLabel:p.label,status:p.status,passagesUsed:p.kept||0}));
 webResearch.status='ok';
 webResearch.notes.push(usable.length+' Google-ranked pages added ('+Math.round(used/1000)+'k characters).');
}
s.research.webResearch=webResearch;
// ===== Price research: search Google for prices and read the top pages =====
const priceResearch={status:'skipped',query:'',pages:[],notes:[]};
const wantPrice=Math.min(Math.max(Number(cfg.priceSourcesToRead)||0,0),10);
if(key&&serp.status==='ok'&&wantPrice>0){
 const yr=new Date().getFullYear(),t=s.request.pageType,kw=s.request.primaryKeyword.trim();
 priceResearch.query=((t==='attraction'?kw+' ticket price entry fee '+yr:t==='tour'?(s.request.topic||kw)+' package price per person days itinerary '+yr:kw+' entry fee ticket price '+yr)+' '+exclude.slice(0,10).map(d=>'-site:'+d).join(' ')).trim();
 const res=await search(priceResearch.query);
 if(!res){priceResearch.status='failed';priceResearch.notes.push('Price search failed.');}
 else{
  priceResearch.status='ok';
  const PRICE=/(₹|rs\.?\s?|inr\s?|usd\s?|\$)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*\s?(?:rupees|rs\b|inr\b|\/-)/i;
  const tt=(s.request.topic+' '+kw).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>=4);
  const cands=res.map(o=>({...o,domain:host(o.url)})).filter(o=>o.url&&o.domain&&!isExcluded(o.url)&&!SOCIAL.test(o.domain)).slice(0,Math.max(wantPrice,3));
  let n=0;
  await Promise.all(cands.map(async(o,i)=>{
   const id='R'+(i+1),page={id,domain:o.domain,url:o.url,title:o.title,position:o.position,status:'unavailable',priceLines:[]};
   try{
    const r=await helpers.httpRequest({method:'GET',url:o.url,timeout:15000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:false,headers:{'User-Agent':UA,'Accept':'text/html','Accept-Language':'en-IN,en;q=0.9'}});
    const html=typeof r.body==='string'?r.body:(r.body&&r.body.toString)?r.body.toString('utf8'):'';
    if(r.statusCode===200&&html){
     const text=toText(html),low=text.toLowerCase();
     if(tt.length&&!tt.some(w=>low.includes(w)))page.status='off-topic';
     else{
      const lines=text.split(/\n|(?<=[.!?])\s+/).map(x=>x.trim()).filter(x=>x.length>=15&&x.length<=320&&PRICE.test(x)&&/ticket|entry|fee|price|cost|charge|adult|child|indian|foreign|saarc|per person|package|permit|camera|parking/i.test(x));
      page.priceLines=[...new Set(lines)].slice(0,12);
      if(page.priceLines.length){page.status='usable';n++;
       s.research.sources.push({id,url:o.url,reference:o.title+' — '+o.url+' (price research, Google #'+o.position+')',kind:'price',status:'usable',retrievedAt:new Date().toISOString(),passages:page.priceLines.map((t2,j)=>({id:id+'-P'+(j+1),text:t2})),limitations:['Third-party page used ONLY for price consensus. Never name or link it. A price is usable only if at least two different websites (or an official source) agree.']});}
      else page.status='no prices found';
     }
    }else page.status='HTTP '+r.statusCode;
   }catch(e){page.status='not readable';}
   priceResearch.pages.push(page);
  }));
  priceResearch.pages.sort((a,b)=>a.position-b.position);
  priceResearch.notes.push(n+' of '+cands.length+' top pages contained price information.');
 }
}
s.research.priceResearch=priceResearch;
s.research.serp=serp;
delete s.acquisition;
return [{json:s}];
