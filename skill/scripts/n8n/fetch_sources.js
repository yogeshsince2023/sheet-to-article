// ===== Fetch Supporting Sources =====
// Downloads each supporting URL, strips the HTML and splits it into passages (W1-P1…) so the QA step
// can verify facts against real text. Pages that render only with JavaScript may return little text.
const helpers=this.helpers;
const s=JSON.parse(JSON.stringify($input.first().json));
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
function decode(t){return String(t).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&rsquo;|&lsquo;/g,"'").replace(/&rdquo;|&ldquo;/g,'"').replace(/&ndash;|&mdash;/g,'-').replace(/&amp;/g,'&');}
function toText(html){
 return decode(String(html)
  .replace(/<(script|style|noscript|svg|iframe|template|form)[\s\S]*?<\/\1>/gi,' ')
  .replace(/<(nav|footer)[\s\S]*?<\/\1>/gi,' ')
  .replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article|td|th|dd|dt)>/gi,'\n')
  .replace(/<li[^>]*>/gi,'\n• ').replace(/<[^>]+>/g,' '))
  .split('\n').map(x=>x.replace(/\s+/g,' ').trim()).filter(x=>x.length>=25&&((x.match(/[{}\[\]|<>\\"=]/g)||[]).length/x.length)<0.03&&!/\{\{|\}\}|\[\[|wt\":|data-mw|class=/.test(x)).join('\n');
}
function chunk(text,id){
 const paras=text.split('\n'),out=[];let cur='';
 for(const p of paras){if((cur+' '+p).length>700&&cur){out.push(cur.trim());cur='';}cur+=' '+p;}
 if(cur.trim())out.push(cur.trim());
 return out.slice(0,60).map((t,i)=>({id:id+'-P'+(i+1),text:t}));
}
const sources=[];
const STOPW=new Set(['the','and','for','with','near','from','best','guide','trek','tour','travel','visit','places','place','within','india','camping','complete']);
const topicTok=[...new Set((s.request.topic+' '+s.request.primaryKeyword+' '+(s.request.targetLocation||'')).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g,' ').split(' ').filter(w=>w.length>=4&&!STOPW.has(w)))];
const onTopic=text=>{const t=String(text).toLowerCase();return !topicTok.length||topicTok.some(w=>t.includes(w));};
const hostOf=u=>{const m=String(u||'').match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@\/?#]*@)?([^\/?#:]+)/i);return m?m[1].toLowerCase().replace(/^www\./,''):'';};
const brandHost=String(s.config.brandDomain||'example.com').toLowerCase();
for(const [i,url] of (s.acquisition.sourceUrls||[]).entries()){
 const id='W'+(i+1),src={id,url,reference:url,status:'unavailable',retrievedAt:new Date().toISOString(),passages:[],limitations:[]};
 try{
  const r=await helpers.httpRequest({method:'GET',url,timeout:30000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:false,headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml','Accept-Language':'en-IN,en;q=0.9'}});
  const html=typeof r.body==='string'?r.body:Buffer.isBuffer(r.body)?r.body.toString('utf8'):JSON.stringify(r.body);
  if(r.statusCode!==200){src.limitations.push('HTTP '+r.statusCode+' — page text not obtained.');}
  else{
   const title=(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1];if(title)src.reference=decode(title).replace(/\s+/g,' ').trim()+' — '+url;
   const text=toText(html);src.passages=chunk(text,id);
   if(text.length<300)src.limitations.push('Very little readable text (page may need JavaScript). Facts from this page cannot be verified.');
   else if(!onTopic(text)){src.limitations.push('Page does not appear to be about this topic — not used for fact checks.');src.passages=[];}
   else src.status='usable';
   if(hostOf(url)===brandHost)src.kind='brand';
   if(src.passages.length===60)src.limitations.push('Long page: only the first 60 passages were kept.');
  }
 }catch(e){src.limitations.push('Fetch failed: '+e.message);}
 src.limitations.push('Retrieved automatically; content may change after the retrieval date.');
 sources.push(src);
}
// Form facts become a "brand" source so QA can verify package details against them.
const F=s.request.formFacts;
if(F){const labels={price:'Price',duration:'Duration',dates:'Departure dates / days',pickup:'Pickup / meeting points',itinerary:'Day-by-day itinerary',inclusions:'Inclusions',exclusions:'Exclusions',bookingUrl:'Booking URL'};
 sources.unshift({id:'F1',url:'',reference:'Form inputs supplied by the brand team',kind:'brand',status:'usable',retrievedAt:new Date().toISOString(),passages:Object.entries(F).filter(([,v])=>v).map(([k,v],i)=>({id:'F1-P'+(i+1),text:labels[k]+': '+v})),limitations:['Business facts supplied by the brand team in the request form.']});}
// Internal links: from the form + relevant pages in the site sitemap.
const internal=(s.request.internalLinkUrls||[]).map(u=>({url:u,title:u.replace(/^https?:\/\/[^/]+\/?/,'').replace(/[-_/]+/g,' ').trim()||'Home',source:'form'}));
const siteNote=[];
try{
 const get=async u=>{const r=await helpers.httpRequest({method:'GET',url:u,timeout:20000,returnFullResponse:true,ignoreHttpStatusErrors:true,json:false,headers:{'User-Agent':UA}});return r.statusCode===200?(typeof r.body==='string'?r.body:String(r.body)):'';};
 const root=String(s.config.sitemapUrl||'').trim();
 if(root){
  let xml=await get(root),locs=[...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m=>m[1].replace(/&amp;/g,'&'));
  if(/<sitemapindex/i.test(xml)){const kids=locs.sort((a,b)=>(/tour|destination|attraction|blog|trek|activit/i.test(b)?1:0)-(/tour|destination|attraction|blog|trek|activit/i.test(a)?1:0)).slice(0,6);locs=[];for(const k of kids){const x=await get(k);locs.push(...[...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m=>m[1].replace(/&amp;/g,'&')));}}
  locs=[...new Set(locs)].filter(u=>hostOf(u)===brandHost||hostOf(u).endsWith('.'+brandHost)).slice(0,20000);
  const words=topicTok.concat((s.request.secondaryKeywords||[]).join(' ').toLowerCase().split(/\W+/).filter(w=>w.length>=4&&!STOPW.has(w)));
  const scored=locs.map(u=>{const slug=u.toLowerCase().replace(/^https?:\/\/[^/]+/,'');let sc=0;for(const w of new Set(words))if(slug.includes(w))sc+=2;if(/\/tours?\//.test(slug))sc+=1;return {u,sc,slug};}).filter(x=>x.sc>=2).sort((a,b)=>b.sc-a.sc).slice(0,12);
  for(const x of scored)if(!internal.some(i=>i.url===x.u))internal.push({url:x.u,title:x.slug.split('/').filter(Boolean).pop().replace(/[-_]+/g,' '),source:'sitemap'});
  siteNote.push(locs.length?'Sitemap read: '+locs.length+' site URLs, '+scored.length+' relevant.':'Sitemap could not be read ('+root+').');
 }
}catch(e){siteNote.push('Sitemap error: '+e.message);}
s.research.internalLinks=internal;
s.research.limitations.push(...siteNote);
if(!internal.length)s.research.limitations.push('No internal links found — add some in the form field "Internal links to include".');
s.research.sources=sources;
return [{json:s}];
