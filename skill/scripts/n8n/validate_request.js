const f=$('Content Request Form').first().json,config=$('Configuration').first().json;
const errors=[];
const text=(k,max=2000)=>{const v=String(f[k]??'').trim();if(v.length>max)errors.push(k+' is too long');return v;};
const lines=k=>text(k,12000).split(/[\r\n,\s]+/).map(x=>x.trim()).filter(Boolean);
function ytId(u){
 const m=String(u).match(/^https?:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([\w-]{11})(?:[?&#\/][^\s]*)?$/i);
 return m?m[1]:null;
}
const rawVideos=[...new Set(lines('YouTube video URLs'))],videos=[],seen=new Set();
for(const u of rawVideos){const id=ytId(u);if(!id){errors.push('Not a single-video YouTube URL: '+u);continue;}if(seen.has(id))continue;seen.add(id);videos.push({id:'V'+(videos.length+1),videoId:id,url:'https://www.youtube.com/watch?v='+id});}
const request={requestId:'ART-'+$execution.id,submittedAt:new Date().toISOString(),requestedBy:text('Your name',120),pageType:text('Page type').toLowerCase(),topic:text('Topic',200),primaryKeyword:text('Primary keyword',120),targetLocation:text('Target location',200),secondaryKeywords:text('Secondary keywords').split(/[,\r\n]+/).map(x=>x.trim()).filter(Boolean),existingUrl:text('Existing page URL'),instructions:text('Editorial instructions',4000),videoUrls:videos.map(v=>v.url),sourceUrls:[...new Set(lines('Supporting source URLs'))]};
if(!request.requestedBy||!request.topic||!request.primaryKeyword)errors.push('Name, topic and primary keyword are required.');
if(!['tour','landing','blog','destination','attraction'].includes(request.pageType))errors.push('Choose a supported page type.');
if(!videos.length||videos.length>5)errors.push('Provide 1–5 YouTube video URLs (one per line).');
if(request.sourceUrls.length>5||request.sourceUrls.some(u=>!/^https:\/\/[^\s@\\]+$/i.test(u)))errors.push('Use up to five HTTPS supporting source URLs.');
if(request.existingUrl&&!/^https:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(request.existingUrl))errors.push('Use an HTTPS page URL.');
if(request.secondaryKeywords.length>40)errors.push('Provide no more than 40 secondary keywords.');
const maxRevisions=Number(config.maxRevisions);
if(!Number.isInteger(maxRevisions)||maxRevisions<0||maxRevisions>3)errors.push('Administrator: maxRevisions must be 0–3.');
const permission=String(f['Audio transcription permission']||'');
const excludeDomains=[...new Set(text('Websites to exclude from Google research',4000).split(/[\s,]+/).map(x=>x.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'').split('/')[0]).filter(Boolean))];
for(const d of excludeDomains)if(!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d))errors.push('Not a valid website to exclude: '+d+' (use e.g. thrillophilia.com).');
if(excludeDomains.length>10)errors.push('Exclude at most 10 websites.');
const tw=String(f['Target length (words)']??'').trim();
if(tw&&(!/^\d+$/.test(tw)||+tw<300||+tw>5000))errors.push('Target length must be a number between 300 and 5000.');
request.targetWords=tw?Number(tw):null;
const ff=k=>String(f[k]??'').trim();
request.audience=ff('Target audience');request.tone=ff('Tone');request.reviewerEmail=ff('Reviewer email');request.distanceReference=ff('Distance reference point (Landing pages)');
if(request.reviewerEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.reviewerEmail))errors.push('Reviewer email is not valid.');
request.internalLinkUrls=[...new Set(ff('Internal links to include').split(/[\s,]+/).filter(Boolean))];
for(const u of request.internalLinkUrls)if(!/^https:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(u))errors.push('Internal links must be HTTPS URLs: '+u);
request.formFacts={price:ff('Tour price'),duration:ff('Tour duration'),dates:ff('Departure dates / days'),pickup:ff('Pickup / meeting points'),itinerary:ff('Day-by-day itinerary'),inclusions:ff('Inclusions'),exclusions:ff('Exclusions'),bookingUrl:ff('Booking URL')};
if(request.formFacts.bookingUrl&&!/^https:\/\/[^\s@\\]+$/i.test(request.formFacts.bookingUrl))errors.push('Booking URL must be an HTTPS link.');
if(!Object.values(request.formFacts).some(Boolean))request.formFacts=null;
const acquisition={excludeDomains,videos,sourceUrls:[...new Set([request.existingUrl,...request.sourceUrls].filter(Boolean))],languages:String(config.transcriptLanguages||'en,hi').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean),allowAiTranscription:/permission/i.test(permission)};
// v7: the first AI stage is Claude's own web research (set claudeWebResearch=false in Configuration to skip it)
const firstStage=config.claudeWebResearch===false?'insights':'research';
return [{json:{request,config:{...config,maxRevisions},acquisition,fatal:errors.length>0,errorMessage:errors.join(' '),stage:firstStage,autoRevision:0,draftVersion:0,researchTurns:0,usage:{calls:0,inputTokens:0,outputTokens:0,webSearches:0},reviewHistory:[],qaHistory:[],assets:{},assetsConfirmed:false,evidenceReviewed:false}}];
