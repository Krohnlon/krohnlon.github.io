"use strict";
// Gjør appen tilgjengelig uten nett. Bare appens egne filer lagres her, aldri bøkene.
const NAME="boksamling-29055f64f4f1",FILES=['./', 'app.css', 'app.js', 'zxing.js', 'zxing.wasm', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-mask.png'];
self.addEventListener("install",e=>{self.skipWaiting();e.waitUntil(caches.open(NAME).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:"reload"})))))});
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith("boksamling-")&&n!==NAME).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{
  const u=new URL(e.request.url);if(e.request.method!=="GET"||u.origin!==location.origin)return;
  e.respondWith(caches.open(NAME).then(c=>c.match(e.request.mode==="navigate"?"./":e.request,{ignoreSearch:true})).then(r=>r||fetch(e.request)));
});
