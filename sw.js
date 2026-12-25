const cacheName='mapka-shell-v1';
const pages=['./index.html','./icon.svg','./manifest.webmanifest'];
self.addEventListener('install', e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(pages)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('mapka-shell-')&&key!==cacheName)await caches.delete(key);
 await self.clients.claim()
})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url),base=new URL(self.registration.scope);
 if(e.request.method!=='GET'||u.origin!==base.origin||!u.pathname.startsWith(base.pathname))return;
 const path='./'+(u.pathname.slice(base.pathname.length)||'index.html');
 if(!pages.includes(path))return;
 e.respondWith((async()=>{
 const c=await caches.open(cacheName);
 try{const res=await fetch(e.request);if(res.ok){await c.put(path,res.clone());return res}return (await c.match(path))||res}
 catch{return (await c.match(path))||Response.error()}
 })())
});
