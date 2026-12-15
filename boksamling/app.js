"use strict";
if(top!==self)document.documentElement.remove(); // skal ikke kunne vises inni andre sider
{
const $=id=>document.getElementById(id), STATUS={ulest:"Ulest",leser:"Leser nå",lest:"Lest"};
let books=new Map(), db=null, filter="alle", shown=100;

/* ---------- hjelpere ---------- */
function el(tag,props={},...kids){
  const n=document.createElement(tag);
  for(const[k,v]of Object.entries(props)){
    if(v==null||v===false)continue;
    if(k.startsWith("on"))n.addEventListener(k.slice(2),v);
    else if(k==="class")n.className=v;
    else if(k in n&&k!=="list")n[k]=v;
    else n.setAttribute(k,v);
  }
  n.append(...kids.flat().filter(x=>x!=null&&x!==false));return n;
}
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const pad=n=>String(n).padStart(2,"0");
const today=()=>{const d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())};
const isDate=s=>typeof s==="string"&&/^\d{4}-\d\d-\d\d$/.test(s)&&!isNaN(Date.parse(s));
const fmt=s=>s.split("-").reverse().join(".");
const days=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/864e5), nDays=n=>n===1?"1 dag":n+" dager";
const str=(v,max=400)=>typeof v==="string"?v.trim().slice(0,max):"";
const active=b=>b.loans.find(l=>!l.back), all=()=>[...books.values()];
const cmp=(a,b)=>a.localeCompare(b,"nb",{sensitivity:"base",numeric:true});
const surname=a=>!a?"￿":a.includes(",")?a:a.split(/\s+/).pop()+" "+a;
const norm=s=>s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const last=a=>norm(a.includes(",")?a.split(",")[0]:a).split(" ").pop();
const same=(a,b)=>norm(a.title)===norm(b.title)&&(!a.author||!b.author||last(a.author)===last(b.author));
const findSame=(v,not)=>all().find(b=>b.id!==not&&same(b,v));
function clean(id,b){
  return{id,title:str(b.title),author:str(b.author),code:/^\d{8,13}$/.test(b.code)?b.code:"",status:STATUS[b.status]?b.status:"ulest",
    finished:isDate(b.finished)?b.finished:"",note:str(b.note,4000),added:Number(b.added)||0,
    loans:(Array.isArray(b.loans)?b.loans:[]).filter(l=>l&&str(l.to)&&isDate(l.out)).map(l=>({id:str(l.id)||uid(),to:str(l.to),out:l.out,due:isDate(l.due)?l.due:"",back:isDate(l.back)?l.back:""}))};
}
const body=b=>{const{id,...d}=b;return d};

/* ---------- strekkoder ---------- */
const ean13ok=c=>/^\d{13}$/.test(c)&&[...c].reduce((s,d,i)=>s+d*(i%2?3:1),0)%10===0;
const isIsbn=c=>/^97[89]/.test(c)&&ean13ok(c);
function toCode(raw){ // ISBN-10, ISBN-13, UPC og EAN til 13 sifre, ellers ""
  const s=String(raw).toUpperCase().replace(/[^0-9X]/g,"");
  if(/^\d{9}[\dX]$/.test(s)){
    if([...s].reduce((t,c,i)=>t+(c==="X"?10:+c)*(10-i),0)%11)return"";
    const p="978"+s.slice(0,9);return p+(10-[...p].reduce((t,d,i)=>t+d*(i%2?3:1),0)%10)%10;
  }
  const c=s.length===12?"0"+s:s;return ean13ok(c)?c:"";
}
let engine;
const zxing=()=>engine??=ZXingWASM.prepareZXingModule({overrides:{locateFile:()=>"zxing.wasm"},fireImmediately:true}).then(()=>ZXingWASM);
let native; // telefonens egen strekkodeleser, hvis den finnes
const nativeReady=(async()=>{try{if((await BarcodeDetector.getSupportedFormats()).includes("ean_13"))native=new BarcodeDetector({formats:["ean_13"]})}catch{}})();
const pad2d=el("canvas"),x=pad2d.getContext("2d",{willReadFrequently:true});
function grab(video,[sx,sy,sw,sh],angle,rad){ // utsnitt i gråtoner, rotert og gjort skarpere
  const w=Math.round(Math.min(1000,sw)),h=Math.round(w*sh/sw);pad2d.width=w;pad2d.height=h;
  x.fillStyle="#888";x.fillRect(0,0,w,h);x.translate(w/2,h/2);x.rotate(angle*Math.PI/180);x.drawImage(video,sx,sy,sw,sh,-w/2,-h/2,w,h);
  const img=x.getImageData(0,0,w,h),d=img.data,g=new Float32Array(w*h),t=new Float32Array(w*h),n=2*rad+1;
  for(let i=0;i<g.length;i++)g[i]=.3*d[4*i]+.59*d[4*i+1]+.11*d[4*i+2];
  for(let y=0;y<h;y++){let s=0;for(let i=-rad;i<=rad;i++)s+=g[y*w+Math.min(w-1,Math.max(0,i))];
    for(let i=0;i<w;i++){t[y*w+i]=s/n;s+=g[y*w+Math.min(w-1,i+rad+1)]-g[y*w+Math.max(0,i-rad)]}}
  for(let i=0;i<w;i++){let s=0;for(let y=-rad;y<=rad;y++)s+=t[Math.min(h-1,Math.max(0,y))*w+i];
    for(let y=0;y<h;y++){const p=y*w+i,v=g[p]+3*(g[p]-s/n);d[4*p]=d[4*p+1]=d[4*p+2]=v;
      s+=t[Math.min(h-1,y+rad+1)*w+i]-t[Math.max(0,y-rad)*w+i]}}
  return img;
}

/* ---------- kamera i sanntid: bildene behandles i minnet og lagres eller sendes aldri ---------- */
const cam=$("cam"),video=$("video");let stream=null,run=0;
function stopCam(){run++;stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;if(cam.open)cam.close()}
cam.addEventListener("close",()=>{if(!cam.open)stopCam()});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&cam.open)stopCam()});
addEventListener("pagehide",stopCam);
async function startScan(){
  if(dlg.open)dlg.close();$("toast").hidden=true;
  if(!navigator.mediaDevices?.getUserMedia)return manual("Kameraet er ikke tilgjengelig i denne nettleseren.");
  stopCam();const me=++run;$("camMsg").textContent="Starter kameraet …";$("bTorch").hidden=true;cam.showModal();
  let s;
  try{s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1920},height:{ideal:1080}}})}
  catch(e){if(me!==run)return;stopCam();return manual(e.name==="NotAllowedError"?"Appen har ikke tilgang til kameraet. Tillat kamera for appen i innstillingene, eller skriv inn nummeret.":"Kameraet kunne ikke startes. Lukk andre apper som bruker det, og prøv igjen.")}
  if(me!==run)return s.getTracks().forEach(t=>t.stop());
  stream=s;video.srcObject=s;await video.play().catch(()=>{});
  const track=s.getVideoTracks()[0],can=track.getCapabilities?.()||{};
  if(can.focusMode?.includes("continuous"))track.applyConstraints({advanced:[{focusMode:"continuous"}]}).catch(()=>{});
  let lit=false;$("bTorch").hidden=!can.torch;$("bTorch").setAttribute("aria-pressed","false");
  $("bTorch").onclick=()=>track.applyConstraints({advanced:[{torch:lit=!lit}]}).then(()=>$("bTorch").setAttribute("aria-pressed",String(lit)),()=>{});
  $("camMsg").textContent="Hold strekkoden innenfor rammen";
  const code=await watch(me);if(!code)return;
  navigator.vibrate?.(60);stopCam();gotCode(code);
}
async function watch(me){
  await nativeReady;const z=await zxing().catch(()=>null),votes=new Map(),t0=Date.now();
  if(!z&&!native){stopCam();manual("Strekkodeleseren kunne ikke lastes. Lukk appen og åpne den igjen.");return""}
  const P=[[0,2],[0,4],[15,2],[-15,2],[0,0]];let hinted=false;
  for(let n=0;me===run;n++){
    const W=video.videoWidth,H=video.videoHeight;
    if(!W||video.readyState<2){await wait(50);continue}
    let found=[];
    try{if(native)found=(await native.detect(video)).map(r=>r.rawValue)}catch{}
    if(!found.length&&z&&(!native||n%3===2))try{
      const w=Math.min(W,H)*.92,h=Math.min(H*.6,w*.8),[a,rad]=P[(native?n/3|0:n)%P.length];
      const box=n%7===6?[0,0,W,H]:[(W-w)/2,(H-h)/2,w,h];
      found=(await z.readBarcodes(grab(video,box,a,rad),{formats:["EAN-13"],tryHarder:true,tryRotate:true,maxNumberOfSymbols:4})).map(r=>r.text);
    }catch(e){console.warn(e)}
    if(me!==run)return"";
    const now=Date.now(); // samme nummer må leses flere ganger før det godtas
    for(const c of new Set(found.map(toCode).filter(Boolean))){
      const v=[...(votes.get(c)||[]).filter(t=>now-t<4000),now];votes.set(c,v);
      if(v.length>=(isIsbn(c)?2:5))return c;
    }
    if(!hinted&&now-t0>10000){hinted=true;$("camMsg").textContent="Flytt telefonen litt nærmere eller lenger unna, og unngå gjenskinn"}
    await new Promise(r=>video.requestVideoFrameCallback?Promise.race([new Promise(q=>video.requestVideoFrameCallback(q)),wait(120)]).then(r):setTimeout(r,60));
  }
  return"";
}

/* ---------- oppslag: bare ISBN-nummeret sendes, uten informasjonskapsler eller adressen til siden ---------- */
const getJson=async u=>{const r=await fetch(u,{credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.timeout(8000)});if(!r.ok)throw new Error(r.status);return r.json()};
const flip=n=>{const p=n.split(",").map(s=>s.trim());return p.length===2?p[1]+" "+p[0]:n};
function isbn10(c){if(!c.startsWith("978"))return"";const b=c.slice(3,12),k=(11-[...b].reduce((s,d,i)=>s+d*(10-i),0)%11)%11;return b+(k===10?"X":k)}
async function fromNb(code){
  for(const q of[code,isbn10(code)].filter(Boolean)){
    const r=await getJson("https://api.nb.no/catalog/v1/items?q="+q+"&searchType=FIELD_RESTRICTED_SEARCH&expand=metadata&size=10");
    for(const it of r?._embedded?.items||[]){
      const m=it?.metadata||{},ids=[m.identifiers?.isbn13,m.identifiers?.isbn10].flat().filter(Boolean);
      if(!str(m.title)||!ids.some(i=>toCode(i)===code))continue;
      const P=Array.isArray(m.people)?m.people:[],who=P.filter(p=>(p.roles||[]).some(r=>["cre","aut"].includes(r?.name)));
      return{title:str(m.title).replace(/ +: +/g,": "),author:(who.length?who:P.filter(p=>p.usage==="primary")).slice(0,3).map(p=>flip(str(p.name))).filter(Boolean).join(" og "),src:"Nasjonalbiblioteket"};
    }
  }
  return null;
}
async function fromOl(code){
  const b=(await getJson("https://openlibrary.org/api/books?bibkeys=ISBN:"+code+"&format=json&jscmd=data"))?.["ISBN:"+code];
  return str(b?.title)?{title:str(b.title),author:(b.authors||[]).slice(0,3).map(a=>str(a?.name)).filter(Boolean).join(" og "),src:"Open Library"}:null;
}
async function lookup(code){
  let err=null;
  for(const f of[fromNb,fromOl])try{const r=await f(code);if(r)return r}catch(e){err=e}
  if(err)throw err;return null;
}

/* ---------- database på telefonen (IndexedDB) ---------- */
async function openDb(){
  const req=q=>new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});
  const o=indexedDB.open("boksamling",1);o.onupgradeneeded=()=>o.result.createObjectStore("books");
  const d=await req(o);let cb=()=>{};
  const snap=async()=>{const s=d.transaction("books").objectStore("books"),[k,v]=await Promise.all([req(s.getAllKeys()),req(s.getAll())]);cb(k.map((id,i)=>[id,v[i]]))};
  const tx=fn=>new Promise((ok,no)=>{const t=d.transaction("books","readwrite",{durability:"strict"});let bad=null;
    t.oncomplete=()=>ok();t.onabort=t.onerror=()=>{const e=bad||t.error;no({code:e?.name==="QuotaExceededError"?"quota_exceeded":"failed",message:String(e)})};
    fn(t.objectStore("books"),e=>{bad=e;t.abort()})});
  return{
    set:(id,v)=>tx(s=>s.put(v,id)).then(snap),del:id=>tx(s=>s.delete(id)).then(snap),
    update:(id,f)=>tx((s,fail)=>{s.get(id).onsuccess=e=>e.target.result?s.put({...e.target.result,...f},id):fail(new Error("mangler"))}).then(snap),
    start:f=>{cb=f;return snap()}};
}

/* ---------- lagring ---------- */
function note(t){$("note").textContent=t;$("note").hidden=!t}
const queues=new Map(), wait=ms=>new Promise(r=>setTimeout(r,ms));
function write(op){ // én skriving om gangen per bok
  const run=async()=>{
    return op.del?db.del(op.id):op.set?db.set(op.id,op.set):db.update(op.id,op.fields);
  };
  const p=(queues.get(op.id)||Promise.resolve()).catch(()=>{}).then(run);queues.set(op.id,p);return p;
}
async function commit(ops){
  let i=0,done=0,fail=null;
  const work=async()=>{while(i<ops.length&&!fail){const o=ops[i++];try{await write(o);done++;if(ops.length>15)toast(`Lagrer ${done} av ${ops.length}`)}catch(e){fail=e}}};
  await Promise.all([work(),work(),work()]);
  if(fail){console.warn(fail);note(fail.code==="quota_exceeded"?"Lagringen er full. Slett noen bøker før du legger til flere.":
    (ops.length>1?`${done} av ${ops.length} endringer ble lagret. `:"Endringen ble ikke lagret. ")+"Prøv igjen.");return false}
  note("");return true;
}
async function change(msg,ops,next){
  const undo=ops.map(o=>{const b=books.get(o.id);
    return o.set?(b?{id:o.id,set:body(b)}:{id:o.id,del:true}):o.del?{id:o.id,set:body(b)}:{id:o.id,fields:Object.fromEntries(Object.keys(o.fields).map(k=>[k,b?b[k]:k==="loans"?[]:""]))}});
  $("toast").hidden=true;
  if(await commit(ops))toast(msg,[["Angre",async()=>{if(await commit(undo))toast("Angret")}],next&&["Skann neste",startScan]]);
}
const newBook=v=>({id:uid(),set:body(clean("",{added:Date.now(),loans:[],...v}))});
let tt;
function toast(msg,btns=[]){
  const t=$("toast");clearTimeout(tt);
  t.replaceChildren(el("span",{},msg),...btns.filter(Boolean).map(([n,f])=>el("button",{onclick(){t.hidden=true;f()}},n)));
  t.hidden=false;tt=setTimeout(()=>t.hidden=true,9000);
}

/* ---------- visning ---------- */
const FILTERS=[["alle","Alle bøker",()=>true],["lest","Lest",b=>b.status==="lest"],["leser","Leser nå",b=>b.status==="leser"],["ulest","Ulest",b=>b.status==="ulest"],["ute","Utlånt",b=>!!active(b)]];
const SORT={author:(a,b)=>cmp(surname(a.author),surname(b.author))||cmp(a.title,b.title),title:(a,b)=>cmp(a.title,b.title),added:(a,b)=>b.added-a.added,finished:(a,b)=>b.finished.localeCompare(a.finished)||cmp(a.title,b.title)};
function render(){
  const B=all(),T=today();$("shelf").hidden=!B.length;
  $("shelf").replaceChildren(...[...B].sort(SORT.author).map(b=>{
    let h=0;for(const c of b.title+b.author)h=(h*31+c.charCodeAt(0))>>>0;
    const s=el("button",{class:"spine "+(active(b)?"ute":b.status),tabIndex:-1,title:b.title+(active(b)?" (hos "+active(b).to+")":""),onclick:()=>bookForm(b)},b.title);
    s.style.width=26+h%14+"px";s.style.height=68+(h>>5)%30+"%";if(!active(b))s.style.filter=`brightness(${.93+(h>>9)%5*.03})`;return s}));
  if(!$("tabs").children.length)$("tabs").append(...FILTERS.map(([id,name])=>el("button",{class:"tab",onclick(){filter=id;shown=100;render()}},el("b"),el("span",{},id!=="alle"&&el("i",{class:id}),name))));
  FILTERS.forEach(([id,,fn],i)=>{const t=$("tabs").children[i];t.setAttribute("aria-pressed",String(filter===id));t.firstChild.textContent=B.filter(fn).length});
  renderList();
  const out=B.filter(active).sort((a,b)=>active(a).out.localeCompare(active(b).out));
  $("loans").replaceChildren(...(out.length?out.map(b=>{
    const l=active(b),late=l.due&&l.due<T;
    return el("div",{class:"slip"+(late?" late":"")},el("b",{},l.to),el("div",{class:"bk"},b.title),
      el("dl",{},el("dt",{},"Lånt ut"),el("dd",{},fmt(l.out)+" ("+(l.out===T?"i dag":nDays(days(l.out,T)))+")"),
        l.due&&el("dt",{},"Frist"),l.due&&el("dd",{class:"due"},fmt(l.due)+(late?", "+nDays(days(l.due,T))+" over":""))),
      el("div",{class:"acts"},el("button",{onclick:()=>returnForm(b)},"Levert tilbake"),el("button",{class:"link",onclick:()=>loanForm(b,true)},"Endre")));
  }):[el("p",{class:"muted"},"Ingen bøker er utlånt.")]));
  const past=B.flatMap(b=>b.loans.filter(l=>l.back).map(l=>({b,l}))).sort((x,y)=>y.l.back.localeCompare(x.l.back));
  $("histBox").hidden=!past.length;$("histSum").textContent=`Tidligere utlån (${past.length})`;
  $("hist").replaceChildren(...past.slice(0,200).map(({b,l})=>el("li",{},l.to+": "+b.title,el("small",{},fmt(l.out)+" til "+fmt(l.back)))));
  $("people").replaceChildren(...people().map(p=>el("option",{value:p})));
}
const people=()=>[...new Set(all().flatMap(b=>b.loans).sort((a,b)=>b.out.localeCompare(a.out)).map(l=>l.to))];
function renderList(){
  const L=$("list"),f=document.activeElement;if(f?.tagName==="SELECT"&&L.contains(f))return;
  const q=$("q").value.trim().toLowerCase(),B=all();
  if(!B.length)return L.replaceChildren(el("li",{class:"empty"},el("h2",{},"Hyllen er tom"),el("p",{},"Skann strekkoden bak på en bok. Har du en kopi fra før, henter du den inn nederst på siden.")));
  const rows=B.filter(FILTERS.find(f=>f[0]===filter)[2]).filter(b=>!q||[b.title,b.author,b.note,b.code,active(b)?.to||""].join(" ").toLowerCase().includes(q)).sort(SORT[$("sort").value]);
  if(!rows.length)return L.replaceChildren(el("li",{class:"empty"},"Ingen bøker passer til dette utvalget."));
  L.replaceChildren(...rows.slice(0,shown).map(b=>{
    const l=active(b);
    return el("li",{class:"row"},el("button",{class:"name",onclick:()=>bookForm(b)},el("strong",{},b.title),
        el("small",{},[b.author||"Ukjent forfatter",b.status==="lest"&&b.finished&&"lest "+fmt(b.finished)].filter(Boolean).join(", ")),l&&el("small",{class:"o"},`Hos ${l.to} siden ${fmt(l.out)}`)),
      statusSelect(b.status,{"aria-label":"Lesestatus for "+b.title,onblur:()=>setTimeout(renderList),onchange(e){const v=e.target.value;e.target.blur();change(`«${b.title}»: ${STATUS[v].toLowerCase()}`,[{id:b.id,fields:{status:v,finished:v==="lest"?b.finished:""}}])}}),
      l?el("button",{"aria-label":"Levert tilbake: "+b.title,onclick:()=>returnForm(b)},"Levert"):el("button",{"aria-label":"Lån ut "+b.title,onclick:()=>loanForm(b)},"Lån ut"));
  }),...(rows.length>shown?[el("li",{class:"empty"},el("button",{onclick(){shown+=200;renderList()}},`Vis flere (${rows.length-shown} til)`))]:[]));
}
function statusSelect(val,props){const s=el("select",props,Object.entries(STATUS).map(([v,t])=>el("option",{value:v},t)));s.value=val;return s}

/* ---------- dialoger ---------- */
const dlg=$("dlg"),field=(t,i)=>el("label",{},el("span",{},t),i);let turn=0;
dlg.addEventListener("close",()=>{if(!dlg.open)turn++}); // avbrutte oppslag skal ikke åpne noe senere
function open(title,kids,submit,onSubmit,left){
  const err=el("p",{class:"err",role:"alert",hidden:true});
  dlg.replaceChildren(el("form",{novalidate:"",onsubmit(e){e.preventDefault();if(!onSubmit)return;const m=onSubmit();if(m){err.textContent=m;err.hidden=false}else if(m!==false)dlg.close()}},
    el("h2",{id:"dt"},title),...kids.filter(Boolean),err,el("div",{class:"end"},left,el("button",{type:"button",onclick:()=>dlg.close()},"Avbryt"),submit&&el("button",{class:"main",type:"submit"},submit))));
  dlg.setAttribute("aria-labelledby","dt");if(!dlg.open)dlg.showModal();
  const i=dlg.querySelector("input:not([type=checkbox]):not([type=date]),textarea");if(i&&!i.value&&!i.dataset.nofocus)i.focus();else dlg.querySelector("h2").scrollIntoView();
  return ++turn;
}
function manual(msg){
  const i=el("input",{inputMode:"text",autocomplete:"off"});i.dataset.nofocus=1;
  open("Skriv inn ISBN",[msg&&el("p",{},msg),field("Nummeret under strekkoden",i),el("p",{},el("button",{type:"button",onclick:startScan},"Skann på nytt"))],"Finn bok",()=>{
    const c=toCode(i.value);if(!c)return"Nummeret stemmer ikke. Kontroller sifrene.";gotCode(c);return false});
}
function gotCode(code){
  const hits=all().filter(b=>b.code===code),b=hits.find(active)||hits[0];
  if(b)return active(b)?returnForm(b,true):loanForm(b,false,true);
  newFromCode(code);
}
function newFromCode(code){
  const t=el("input",{autocomplete:"off"}),a=el("input",{autocomplete:"off"}),s=statusSelect("ulest"),info=el("p",{class:"muted",role:"status"});t.dataset.nofocus=1;
  const free=all().filter(b=>!b.code).sort(SORT.title),pick=el("select",{},el("option",{value:""},"Velg bok"),free.map(b=>el("option",{value:b.id},b.title+(b.author?", "+b.author:""))));
  const save=lend=>{
    const v={title:str(t.value),author:str(a.value),status:s.value,code};if(!v.title)return"Skriv inn en tittel.";
    const dup=findSame(v);
    if(dup&&!dup.code){change(`Strekkoden er koblet til «${dup.title}»`,[{id:dup.id,fields:{code}}],true);if(lend){(active(dup)?returnForm:loanForm)(dup);return false}return}
    const n=newBook(v);change(`«${v.title}» er lagt til`,[n],true);
    if(lend){loanForm({id:n.id,...n.set},false,true);return false}
  };
  const mine=open("Ny bok",[info,field("Tittel",t),field("Forfatter",a),field("Lesestatus",s),
    free.length>0&&el("details",{},el("summary",{},"Boken ligger allerede i samlingen"),field("Koble strekkoden til",pick),el("button",{type:"button",onclick(){const b=books.get(pick.value);if(!b)return;dlg.close();change(`Strekkoden er koblet til «${b.title}»`,[{id:b.id,fields:{code}}],true)}},"Koble til")),
    ],"Legg til",()=>save(false),el("button",{type:"button",class:"link left",onclick(){const m=save(true);if(m)info.textContent=m}},"Legg til og lån ut"));
  if(!isIsbn(code)){info.textContent=`Koden ${code} er ikke et ISBN, så tittelen kan ikke slås opp. Den virker likevel til utlån.`;return}
  if(!online()){info.textContent=`ISBN ${code}. Skriv inn tittel og forfatter.`;return}
  if(!navigator.onLine){info.textContent=`Telefonen er uten nett. ISBN ${code} er lest, så skriv inn tittelen selv.`;return}
  info.textContent=`Slår opp ISBN ${code} …`;info.classList.add("busy");
  lookup(code).then(r=>{if(mine!==turn)return;
    if(!r){info.textContent=`Fant ikke ISBN ${code} i katalogene. Skriv inn tittelen selv.`;return}
    if(!t.value)t.value=r.title;if(!a.value)a.value=r.author;info.textContent=`Hentet fra ${r.src}. Kontroller at det stemmer med boken.`;
  },()=>{if(mine===turn)info.textContent=`Oppslaget virket ikke nå. Skriv inn tittelen for ISBN ${code} selv.`}).finally(()=>info.classList.remove("busy"));
}
function bookForm(b){
  const t=el("input",{value:b?.title||""}),a=el("input",{value:b?.author||""}),k=el("input",{value:b?.code||"",inputMode:"text"}),n=el("textarea",{rows:2,value:b?.note||""}),
    f=el("input",{type:"date",value:b?.finished||"",max:today()}),fl=field("Ferdig lest (valgfritt)",f),s=statusSelect(b?.status||"ulest",{onchange(){fl.hidden=s.value!=="lest"}});
  fl.hidden=s.value!=="lest";const removed=new Set();
  const hist=b?.loans.length?el("details",{},el("summary",{},`Utlån av denne boken (${b.loans.length})`),el("ul",{class:"hist"},[...b.loans].sort((x,y)=>y.out.localeCompare(x.out)).map(l=>{
    const li=el("li",{},l.to,el("small",{},fmt(l.out)+(l.back?" til "+fmt(l.back):", ikke levert")),el("button",{class:"link",type:"button",onclick(){removed.add(l.id);li.remove()}},"Fjern"));return li}))):null;
  open(b?"Rediger bok":"Ny bok",[field("Tittel",t),field("Forfatter",a),el("div",{class:"two"},field("Lesestatus",s),fl),field("ISBN eller strekkode (valgfritt)",k),field("Notat",n),hist],b?"Lagre":"Legg til",()=>{
    const v={title:str(t.value),author:str(a.value),code:toCode(k.value),status:s.value,finished:s.value==="lest"?f.value:"",note:str(n.value,4000)};
    if(!v.title)return"Skriv inn en tittel.";
    if(k.value.trim()&&!v.code)return"ISBN-nummeret stemmer ikke. Kontroller sifrene.";
    if(v.code&&all().some(x=>x.code===v.code&&x.id!==b?.id))return"En annen bok har allerede denne strekkoden.";
    if(v.finished>today())return"Datoen for ferdig lest kan ikke være frem i tid.";
    if(b)change("Endringene er lagret",[{id:b.id,fields:{...v,...(removed.size?{loans:(books.get(b.id)||b).loans.filter(l=>!removed.has(l.id))}:{})}}]);
    else{if(findSame(v))return"Denne boken ligger allerede i samlingen.";change(`«${v.title}» er lagt til`,[newBook(v)])}
  },b&&el("button",{type:"button",class:"link left",onclick(){dlg.close();change(`«${b.title}» er slettet`,[{id:b.id,del:true}])}},"Slett bok"));
}
const showBtn=(b,on)=>on&&el("button",{type:"button",class:"link left",onclick:()=>bookForm(books.get(b.id)||b)},"Vis boken");
function loanForm(b,edit,scanned){
  const l=edit&&active(b),to=el("input",{value:l?.to||"",list:"people",autocomplete:"off"}),out=el("input",{type:"date",value:l?.out||today(),max:today()}),due=el("input",{type:"date",value:l?.due||""});
  const p=people().slice(0,4);
  open((l?"Endre utlån: ":"Lån ut: ")+b.title,[field("Hvem låner boken?",to),!l&&p.length>0&&el("div",{class:"chips"},p.map(x=>el("button",{type:"button",onclick(){to.value=x}},x))),el("div",{class:"two"},field("Lånt ut",out),field("Frist (valgfritt)",due))],l?"Lagre":"Lån ut",()=>{
    const v={to:str(to.value),out:out.value,due:due.value};
    if(!v.to)return"Skriv inn hvem som låner boken.";if(!v.out)return"Velg datoen boken ble lånt ut.";
    if(v.out>today())return"Utlånsdatoen kan ikke være frem i tid.";if(v.due&&v.due<v.out)return"Fristen kan ikke være før utlånsdatoen.";
    const cur=(books.get(b.id)||b).loans;if(!l&&cur.some(x=>!x.back))return"Boken er allerede utlånt.";
    change(l?"Utlånet er endret":`«${b.title}» er lånt ut til ${v.to}`,[{id:b.id,fields:{loans:l?cur.map(x=>x.id===l.id?{...x,...v}:x):[...cur,{id:uid(),back:"",...v}]}}],scanned);
  },showBtn(b,scanned));
}
function returnForm(b,scanned){
  const l=active(b),d=el("input",{type:"date",value:today(),min:l.out,max:today()});
  open("Levert tilbake: "+b.title,[el("p",{},`Lånt av ${l.to} siden ${fmt(l.out)}.`),field("Levert",d)],"Registrer levering",()=>{
    if(!d.value)return"Velg en dato.";if(d.value<l.out)return"Datoen kan ikke være før utlånsdatoen.";if(d.value>today())return"Datoen kan ikke være frem i tid.";
    change(`«${b.title}» er tilbake`,[{id:b.id,fields:{loans:(books.get(b.id)||b).loans.map(x=>x.id===l.id?{...x,back:d.value}:x)}}],scanned);
  },showBtn(b,scanned));
}
function bulkForm(){
  const x=el("textarea",{rows:8,placeholder:"Sult; Knut Hamsun; lest\nKristin Lavransdatter; Sigrid Undset"});
  open("Lim inn liste",[el("p",{class:"muted"},"Én bok per linje: tittel; forfatter; status. Forfatter og status kan utelates. Kolonner fra Excel fungerer også."),field("Bøker",x)],"Legg til",()=>{
    const add=[];let dup=0;
    for(const line of x.value.split(/\r?\n/)){
      const[title="",author="",st=""]=line.split(line.includes("\t")?"\t":";").map(s=>s.trim());if(!title)continue;
      const k=st.toLowerCase(),v={title,author,status:k==="lest"?"lest":k.startsWith("leser")?"leser":"ulest",added:Date.now()+add.length};
      if(findSame(v)||add.some(y=>same(y.set,v)))dup++;else add.push(newBook(v));
    }
    if(!add.length)return dup?"Alle disse bøkene ligger allerede i samlingen.":"Skriv inn minst én bok.";
    change(`${add.length} ${add.length===1?"bok":"bøker"} lagt til`+(dup?`, ${dup} fantes fra før`:""),add);
  });
}
async function importJson(f){
  const bad=t=>open("Kopien kunne ikke hentes inn",[el("p",{},t),el("p",{class:"muted"},"Valgt fil: "+f.name)],"Velg en annen fil",()=>{$("fJson").click()});
  let text,raw;
  try{text=await f.text()}catch{return bad("Telefonen fikk ikke åpnet filen. Ligger den i en skytjeneste, må du laste den ned til telefonen først.")}
  try{raw=JSON.parse(text.replace(/^\uFEFF/,""));if(!Array.isArray(raw.books))throw 0}catch{return bad("Dette er ikke en kopi fra Boksamling. Filen heter vanligvis «boksamling-» og en dato.")}
  const file=new Map(),add=[]; // file: hele kopien, add: bare bøkene som mangler her
  for(const b of raw.books){
    if(!b||!str(b.title))continue;
    const id=/^[\w-]{4,60}$/.test(b.id)?b.id:uid(),v=body(clean("",b));
    file.set(id,v);if(!books.has(id)&&!findSame(v)&&!add.some(y=>same(y.set,v)))add.push({id,set:v});
  }
  const n=x=>x===1?"1 bok":x+" bøker";
  if(!file.size)return bad("Kopien er tom.");
  const whole=()=>[...all().filter(b=>!file.has(b.id)).map(b=>({id:b.id,del:true})),...[...file].map(([id,set])=>({id,set}))];
  if(!books.size)return change(n(file.size)+" hentet inn",whole());
  open("Hent inn kopi",[el("p",{},`Kopien har ${n(file.size)}. Du har ${n(books.size)} her fra før, og ${add.length===1?"1 bok":add.length||"ingen"} i kopien mangler her.`),
    add.length>0&&el("p",{},el("button",{type:"button",onclick(){dlg.close();change(n(add.length)+" lagt til",add)}},"Legg bare til dem som mangler")),
    el("p",{class:"muted"},"Gjenoppretter du hele kopien, blir bøker, lesestatus og utlån akkurat som i filen. Endringer du har gjort etterpå, forsvinner.")],
    "Gjenopprett hele kopien",()=>{change(n(file.size)+" gjenopprettet",whole())});
}

/* ---------- oppstart ---------- */
const onFile=(id,fn)=>$(id).onchange=e=>{const f=[...e.target.files];e.target.value="";if(f.length)fn(f)};
onFile("fJson",f=>importJson(f[0]));
$("bScan").onclick=startScan;$("bCamClose").onclick=stopCam;$("bCamType").onclick=()=>{stopCam();manual("")};
$("bAdd").onclick=()=>bookForm();$("bBulk").onclick=bulkForm;$("bImport").onclick=()=>$("fJson").click();
const mem=(k,v)=>{try{return v===undefined?localStorage.getItem(k):localStorage.setItem(k,v)}catch{return null}};
const online=()=>mem("oppslag")!=="av";
const copyInfo=()=>{const d=mem("kopi");$("copyInfo").textContent=isDate(d)?`Siste kopi: ${fmt(d)}.`:"Du har ikke tatt kopi ennå."};
$("bExport").onclick=()=>{
  const u=URL.createObjectURL(new Blob([JSON.stringify({books:all()},null,2)],{type:"application/json"}));
  el("a",{href:u,download:"boksamling-"+today()+".json"}).click();setTimeout(()=>URL.revokeObjectURL(u),10000);
  mem("kopi",today());copyInfo();toast("Kopien ligger i nedlastingene på telefonen");
};
$("cLookup").checked=online();$("cLookup").onchange=e=>mem("oppslag",e.target.checked?"på":"av");
$("q").oninput=()=>{shown=100;renderList()};$("sort").onchange=renderList;
let ask=null;
addEventListener("beforeinstallprompt",e=>{e.preventDefault();ask=e;$("bInstall").hidden=false});
addEventListener("appinstalled",()=>{$("bInstall").hidden=true;ask=null});
$("bInstall").onclick=async()=>{await ask?.prompt();ask=null;$("bInstall").hidden=true};
(async()=>{
  copyInfo();
  try{
    db=await openDb();
    await db.start(rows=>{books=new Map(rows.map(([id,b])=>[id,clean(id,b)]).filter(x=>x[1].title));render()});
    for(const i of["bScan","bAdd","bBulk","bImport","bExport"])$(i).disabled=false;
  }catch(e){console.warn(e);note("Telefonen lar ikke appen lagre bøker. Privat modus støttes ikke, så åpne appen i et vanlig vindu.");$("list").replaceChildren()}
  navigator.storage?.persist?.().catch(()=>{}); // ber telefonen om ikke å rydde bort dataene
  navigator.serviceWorker?.register("sw.js").catch(e=>console.warn(e));
  zxing().catch(()=>{});
})();
}
