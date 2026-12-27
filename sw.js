const CACHE='playcodex-static-20261227-finance-rtdb-v50';
const ASSETS=['./offline.html','./styles.css?v=20261202','./app-refresh.css?v=20261202-mobile1','./cashback.css?v=20261202-rtdb8','./app.js?v=20261202-rtdb8','./finance-wallet-workspace.js?v=20261227-v50','./finance-rtdb.js?v=20261227-v50','./finance-bridge.css?v=20261227-v48','./transaction-flow.js?v=20261202-rtdb2','./cashback-policy.js?v=20261202-rtdb2','./cashback.js?v=20261202-rtdb8','./cashback-rtdb.js?v=20261202-rtdb2','./icons/google-play.svg','./icons/icon-192.png','./icons/icon-512.png','./manifest.json'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(ASSETS);await self.skipWaiting();})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key!==CACHE&&/^playcode/i.test(key))await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const r=event.request;if(r.method!=='GET'||new URL(r.url).origin!==self.location.origin)return;
 if(r.mode==='navigate'){event.respondWith(fetch(r,{cache:'no-store'}).catch(()=>caches.match('./offline.html')));return;}
 if(!ASSETS.some(x=>new URL(x,self.registration.scope).href===r.url))return;
 event.respondWith((async()=>{try{const res=await fetch(r);if(res.ok){const cache=await caches.open(CACHE);await cache.put(r,res.clone());}return res;}catch(e){return (await caches.match(r))||Response.error();}})());
});
