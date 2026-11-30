const fs=require('fs');
const src=fs.readFileSync('/app/bookforge_jsx.jsx','utf8');
const start=src.indexOf('const BACKEND_EXHAUSTED');
const end=src.indexOf('// ── Test Connection');
const block=src.slice(start,end);

// ── app-global stubs ──
var KILO_SESSION_DEAD=false, PUTER_LOW_BALANCE=false, DAILY_LIMIT=1500;
let CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0};
let FAILMAP={}; // backend → error to throw
const CALLS=[];
const NOTICES=[];global.window={dispatchEvent:e=>NOTICES.push(e.detail?.msg||e.detail?.reason),CustomEvent:function(t,d){this.detail=d?d.detail:null;return this;}};
const getBackend=()=>CONFIG.backend;
const getGroqKey=()=>CONFIG.groqKey, getCerebrasKey=()=>CONFIG.cerebrasKey;
const getCloudflareAccountId=()=>CONFIG.cfId, getCloudflareToken=()=>CONFIG.cfTok;
const getOpenRouterKey=()=>CONFIG.orKey||"", getHfToken=()=>CONFIG.hfToken||"";
const getMistralKey=()=>CONFIG.mistralKey||"";
const getKey=()=>CONFIG.gemKey, getUsage=()=>CONFIG.usage;
const kiloFailureShouldFailover=e=>e?.code==="KILO_ERROR"||e?.code==="TIMEOUT";
let CF_SESSION_DEAD=false;
const cfFailureShouldFailover=e=>e?.code==="CF_CORS";
const notifyCfSwitch=()=>{};
const notifyBackendSwitch=()=>{}, notifyPuterLowBalance=()=>{};const notifyOutageSwitch=()=>{};const BACKENDS=[{id:'groq',label:'Groq Turbo (x)'},{id:'openrouter',label:'OpenRouter (x)'},{id:'huggingface',label:'HuggingFace (x)'},{id:'mistral',label:'Mistral (x)'},{id:'cerebras',label:'Cerebras (x)'},{id:'gemini',label:'Gemini (x)'}];
const mk=b=>(prompt,temp,opts)=>{CALLS.push(b);if(FAILMAP[b])throw FAILMAP[b];const res=b+"-result";if(opts&&opts.onStream)opts.onStream(res);return res;};
const callGroq=mk("groq"),callCerebras=mk("cerebras"),callCloudflare=mk("cloudflare");
const callGemini=mk("gemini"),callPuter=mk("puter"),callKilo=mk("kilo"),callOpenRouter=mk("openrouter"),callHuggingFace=mk("huggingface"),callMistral=mk("mistral"),callDashscope=mk("dashscope");
const getDashscopeKey=()=>CONFIG.dsKey||"";

eval(block); // defines BACKEND_EXHAUSTED, callAI, callAIStream, etc.

const test=`let pass=0,fail=0;const t=(l,c)=>{c?pass++:fail++;console.log((c?'✅':'❌')+' '+l)};
(async()=>{
  // 1. Groq 429 → Puter takes over (Kilo is CORS-dead, Cerebras paid trial)
  FAILMAP={groq:{code:"QUOTA",msg:"rate limit"}};
  CALLS.length=0;
  const r1=await callAI("hi");
  t('groq QUOTA → routed to puter (Kilo disabled)',r1==="puter-result"&&CALLS.join(",")=="groq,puter");
  t('groq marked exhausted',backendExhausted("groq")===true);

  // 2. groq still exhausted — next call skips it entirely (no wasted 429)
  CALLS.length=0;
  const r2=await callAI("hi again");
  t('exhausted backend skipped on next call',CALLS[0]==="puter"&&CALLS.length===1);

  // 3. Chain: Cloudflare also QUOTA → Puter (Kilo never auto-selected)
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"cfid",cfTok:"cftok",gemKey:"",usage:0};
  BACKEND_EXHAUSTED.clear();
  FAILMAP={groq:{code:"QUOTA"}};
  CALLS.length=0;
  const r3=await callAI("hi");
  t('chain groq QUOTA → (keyless free tiers skipped) → puter',r3==="puter-result"&&CALLS.join(",")=="groq,puter");

  // 3b. Mistral in chain: groq QUOTA → mistral delivers
  BACKEND_EXHAUSTED.clear();
  CONFIG={backend:"groq",groqKey:"gk",mistralKey:"mk",cerebrasKey:"",gemKey:"",usage:0};
  FAILMAP={groq:{code:"QUOTA"}};
  CALLS.length=0;
  const r3b=await callAI("hi");
  t('groq QUOTA → mistral delivers (free tier replacement for cloudflare)',r3b==="mistral-result"&&CALLS.join(",")==="groq,mistral");

  // 4. No backend with capacity → QUOTA surfaces (no hang, no loop)
  BACKEND_EXHAUSTED.clear();
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"",cfId:"",cfTok:"",gemKey:"",usage:0};
  FAILMAP={groq:{code:"QUOTA"},puter:{code:"PUTER_LOW_BALANCE"},kilo:{code:"KILO_ERROR"}};
  let r4=null;try{r4=await callAI("x");}catch(e){r4=e;}
  t('all limits hit → terminates with a clear error (no loop/hang)',r4?.code==="QUOTA"||r4?.code==="PUTER_LOW_BALANCE");

  // 5. Streaming path failover with onStream
  BACKEND_EXHAUSTED.clear();
  CONFIG={backend:"groq",groqKey:"gk",mistralKey:"mk",cerebrasKey:"ck",gemKey:"",usage:0};
  FAILMAP={groq:{code:"QUOTA"}};
  CALLS.length=0;
  let streamed=[];
  const r5=await callAIStream("hi",0.8,{onStream:txt=>streamed.push(txt)});
  t('stream: groq QUOTA → mistral delivers stream',r5==="mistral-result"&&streamed[0]==="mistral-result"&&CALLS[0]==="groq"&&CALLS[1]==="mistral");

  // 6. Gemini daily limit mid-chain → puter
  BACKEND_EXHAUSTED.clear();
  CONFIG={backend:"gemini",groqKey:"",cerebrasKey:"",cfId:"",cfTok:"",gemKey:"gk2",usage:1500};
  FAILMAP={};
  CALLS.length=0;
  const r6=await callAI("hi");
  t('gemini usage at limit → skipped upfront, routed to puter',r6==="puter-result"&&CALLS[0]==="puter"&&CALLS.length===1);

  // 7. Exhaustion mark expiry — capacity returns after 10 min
  BACKEND_EXHAUSTED.clear();
  markBackendExhausted("groq",5); // 5ms
  await new Promise(res=>setTimeout(res,20));
  t('expired marks are cleared',backendExhausted("groq")===false&&BACKEND_EXHAUSTED.size===0);

  // 8. AUTO-REVERT — mark expires, next call returns to original + notice
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0};
  FAILMAP={groq:{code:"QUOTA"}};
  NOTICES.length=0;
  await callAI("first");
  const wasRouted=CALLS[CALLS.length-1]==="puter"&&NOTICES.some(m=>/auto-switching to puter/.test(m));
  markBackendExhausted("groq",5);
  await new Promise(res=>setTimeout(res,20));
  FAILMAP={};CALLS.length=0;
  const r8=await callAI("second");
  t('auto-revert: back on original after limit reset',r8==="groq-result"&&CALLS[0]==="groq"&&CALLS.length===1);
  t('auto-revert: routing-restored notice fired',NOTICES.some(m=>/routing restored to groq/.test(m)));
  t('auto-revert: happened after a real switch',wasRouted===true);

  // 9. MANUAL revert
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  FAILMAP={groq:{code:"QUOTA"}};
  await callAI("third");
  clearBackendFailover("groq");
  FAILMAP={};CALLS.length=0;
  const r9=await callAI("fourth");
  t('manual revert: immediate switch back',r9==="groq-result"&&CALLS[0]==="groq"&&CALLS.length===1);

  // 10. failoverStatus
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  FAILMAP={groq:{code:"QUOTA"}};
  await callAI("fifth");
  const st=failoverStatus();
  t('failoverStatus: routed while exhausted',st.original==="groq"&&st.routedTo==="puter"&&st.exhaustedFor>0);
  clearBackendFailover("groq");
  const st2=failoverStatus();
  t('failoverStatus: back to original after revert',st2.original==="groq"&&st2.routedTo==="groq");

  // 11. Puter low-balance revert clears session flag
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  CONFIG={backend:"puter",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0};
  FAILMAP={puter:{code:"PUTER_LOW_BALANCE"}};
  await callAI("puter-call");
  PUTER_LOW_BALANCE=true; // the DOM watcher sets this in the real app
  t('puter low balance → flagged unavailable',backendAvailable("puter")===false);
  clearBackendFailover("puter");
  t('revert clears PUTER_LOW_BALANCE flag',backendAvailable("puter")===true);
  t('gemini still key-guarded after reverts',backendAvailable("gemini")===false);

  // ── Cloudflare removal invariant (CORS-dead 3x verified → unroutable) ──
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();CF_SESSION_DEAD=false;
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"",cfId:"cfid",cfTok:"cftok",gemKey:"",usage:0};
  t('cloudflare unroutable even WITH stored credentials',backendAvailable("cloudflare")===false);
  t('cloudflare absent from failover order',!FAILOVER_ORDER.includes("cloudflare"));
  t('cloudflare absent from edit-free order',!EDIT_FREE_ORDER.includes("cloudflare"));
  t('mistral present in both orders',FAILOVER_ORDER.includes("mistral")&&EDIT_FREE_ORDER.includes("mistral"));
  // Mistral keyless → skipped; with key → used by quota saver
  CONFIG={backend:"gemini",groqKey:"",mistralKey:"",cerebrasKey:"",gemKey:"gk1",usage:0};
  CALLS.length=0;
  const m1=await callAIEdit("edit op");
  t('edit routing: no free keys → configured gemini',m1==="gemini-result"&&CALLS.join(",")==="gemini");
  CONFIG={backend:"gemini",groqKey:"",mistralKey:"mk",cerebrasKey:"",gemKey:"gk1",usage:0};
  CALLS.length=0;
  const m2=await callAIEdit("edit op");
  t('edit routing: mistral key → edits go to mistral (not gemini)',m2==="mistral-result"&&CALLS.join(",")==="mistral");
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0}; // restore
  console.log(\`\n=== \${pass} passed, \${fail} failed ===\`);
  // ── Outage failover: 5xx / EMPTY / BAD_KEY no longer kill runs ──
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  CONFIG={backend:"gemini",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"gk1",usage:0};
  FAILMAP={groq:{code:"SERVER",msg:"Server error 503"}};
  CALLS.length=0;
  const oc1=await callAIEdit("edit op"); // quota saver forces groq first
  t('5xx on routed free backend → auto-switches (Finish Book path)',oc1==="gemini-result"&&CALLS.join(",")==="groq,gemini");
  t('outaged backend marked exhausted',backendExhausted("groq")===true);
  CALLS.length=0;
  const oc2=await callAIEdit("edit op"); // groq exhausted → no free key left → configured gemini
  t('after outage: falls back to configured backend gracefully',oc2==="gemini-result"&&CALLS.join(",")==="gemini");
  // EMPTY also fails over
  BACKEND_EXHAUSTED.clear();
  FAILMAP={groq:{code:"EMPTY",msg:"Empty response."}};
  CALLS.length=0;
  const oc3=await callAI("x");
  t('EMPTY response fails over too',oc3==="gemini-result");
  // BAD_KEY (stale key on a routed backend) → next
  BACKEND_EXHAUSTED.clear();
  FAILMAP={groq:{code:"BAD_KEY",msg:"Invalid API key"}};
  CALLS.length=0;
  const oc4=await callAI("x");
  t('stale key on routed backend → next backend, run survives',oc4==="gemini-result");
  // nothing else available → error surfaces honestly
  BACKEND_EXHAUSTED.clear();
  CONFIG={backend:"gemini",groqKey:"gk",cerebrasKey:"",cfId:"",cfTok:"",gemKey:"",usage:0};
  FAILMAP={groq:{code:"SERVER",msg:"Server error 503"}};
  PUTER_LOW_BALANCE=true; // puter out too — truly nothing left
  let oc5=null;try{oc5=await callAIEdit("x");}catch(e){oc5=e;}
  t('retry toasts labeled with reason + backend',src.includes('notifyRetry(retries+1,3,"rate","Groq")')&&src.includes('notifyRetry(retries+1,3,"rate","Cloudflare")')&&src.includes('Rate limit — backing off')&&src.includes('backend?" · "+backend:""'));
t('sole backend down + no fallback → clear error surfaces',oc5?.code==="SERVER"||oc5?.code==="PUTER_LOW_BALANCE");
  // provider hard-errors (GROQ_ERROR / API_ERROR etc.) now fail over instead of dying
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  CONFIG={backend:"gemini",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"gk1",usage:0};
  FAILMAP={groq:{code:"GROQ_ERROR",msg:"Groq API error (503)"}};
  CALLS.length=0;
  const oc7=await callAIEdit("edit op");
  t('GROQ_ERROR on routed backend → auto-switches to next',oc7==="gemini-result"&&CALLS.join(",")==="groq,gemini");
  BACKEND_EXHAUSTED.clear();
  FAILMAP={groq:{code:"API_ERROR",msg:"API error (404): model not found"}};
  CALLS.length=0;
  const oc8=await callAIEdit("edit op");
  t('API_ERROR (model missing on provider) → switches instead of dying',oc8==="gemini-result"&&CALLS.join(",")==="groq,gemini");
  BACKEND_EXHAUSTED.clear();
  FAILMAP={puter:{code:"PUTER_ERROR",msg:"puter hard fail"}};
  CALLS.length=0;
  PUTER_LOW_BALANCE=false;
  CONFIG={backend:"puter",groqKey:"gk",cerebrasKey:"",cfId:"",cfTok:"",gemKey:"gk1",usage:0};
  let oc9=null;try{oc9=await callAI("x");}catch(e){oc9=e;}
  t('PUTER_ERROR on configured backend → switches to groq',oc9==="groq-result"&&CALLS[0]==="puter"&&CALLS[1]==="groq");

  PUTER_LOW_BALANCE=false;
  // stream path
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0};
  FAILMAP={groq:{code:"SERVER",msg:"Server error 502"}};
  CALLS.length=0;
  let sStream=[];
  const oc6=await callAIStream("hi",0.8,{onStream:txt=>sStream.push(txt)});
  t('stream: 5xx → next backend delivers the stream',oc6==="puter-result"&&CALLS.join(",")==="groq,puter");
  // config restore
  CONFIG={backend:"groq",groqKey:"gk",cerebrasKey:"ck",cfId:"",cfTok:"",gemKey:"",usage:0};
  BACKEND_EXHAUSTED.clear();LAST_FAILOVER_FROM.clear();FAILMAP={};

  process.exit(fail?1:0);
})();
`;
eval(block+"\n"+test);
