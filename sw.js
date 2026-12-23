/* ============================================================================
   App Pro Farmer — service worker (dal 29/10/2026)
   ----------------------------------------------------------------------------
   Tiene sul telefono la pagina, gli stili, gli script e i font, così l'app si
   apre anche senza rete (in stalla il segnale è spesso debole) e la
   timbratura finisce nella coda del telefono. Le chiamate a Supabase vanno
   sempre in rete. Come Riposa: prima la rete per la pagina, poi la copia; i
   file in assets/ cambiano nome con ?v=. Cambiare CACHE solo per buttare via tutto.
   ========================================================================== */

const CACHE = 'pf-v2';   // i file nuovi arrivano con ?v= in index.html (v2, 30/10: Riposa è un'app a sé)

self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const pagina = await fetch('./', { cache: 'no-cache' });
    const html = await pagina.clone().text();
    await cache.put('./', pagina);
    const file = new Set(['manifest.webmanifest', 'assets/logo-bianco.png']);
    for (const m of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) file.add(m[1]);
    for (const f of [...file]) {
      if (!/\.css(\?|$)/.test(f)) continue;
      const css = await (await fetch(f)).text();
      const base = f.replace(/[^/]*$/, '');
      for (const m of css.matchAll(/url\('?([^')]+)'?\)/g)) file.add(base + m[1]);
    }
    await Promise.all([...file].map(f => cache.add(f).catch(() => null)));
    // via le copie dei file con un ?v= vecchio (20/12/2026): prima restavano sul telefono per sempre
    const giuste = new Set([...file].map(f => new URL(f, self.registration.scope).href));
    for (const r of await cache.keys()) if (/[?&]v=/.test(r.url) && !giuste.has(r.url)) await cache.delete(r);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // le librerie da cdnjs restano in copia (dal 22/12/2026 la libreria dell'Excel sta in assets/vendor/)
  const cdn = url.origin === 'https://cdnjs.cloudflare.com';
  if (url.origin !== location.origin && !cdn) return;

  if (req.mode === 'navigate') {
    const pagina = './';
    const indice = /^\/(index\.html)?$/.test(url.pathname);
    const fileDi = html => [...html.matchAll(/(?:href|src)="([^"#:]+\?v=[^"]+)"/g)].map(m => m[1]);
    // con segnale debole la rete può non rispondere per molto: dopo 4 secondi si apre la
    // copia sul telefono, e la pagina nuova (se arriva) resta per la prossima volta (20/12/2026)
    ev.respondWith((async () => {
      const rete = fetch(req);
      // la pagina nuova si tiene solo dopo aver messo da parte i suoi script e stili (?v= nuovi): con il
      // segnale che cade a metà la copia resta quella di prima, che funziona (20/12/2026).
      // Poi via le copie dei ?v= che la pagina nuova non usa più (22/12/2026: prima restavano per sempre).
      ev.waitUntil(rete.then(async r => {
        if (!r.ok || !indice) return;
        const copiaPagina = r.clone(), html = await r.clone().text(), cache = await caches.open(CACHE);
        const file = fileDi(html);
        for (const f of file) if (!(await cache.match(f))) { const x = await fetch(f); if (!x.ok) return; await cache.put(f, x); }
        await cache.put(pagina, copiaPagina);
        const giuste = new Set(file.map(f => new URL(f, self.registration.scope).href));
        for (const k of await cache.keys()) if (/[?&]v=/.test(k.url) && !giuste.has(k.url)) await cache.delete(k);
      }).catch(() => null));
      const copia = async () => (await caches.match(req)) || (await caches.match(pagina));
      try {
        const r = await Promise.race([rete, new Promise((_, ko) => setTimeout(() => ko(new Error('lenta')), 4000))]);
        /* Dal 22/12/2026: una risposta d'errore (GitHub giù, 404, 503) non prende il posto della
           copia buona; e la pagina nuova si apre solo se i suoi script sono già sul telefono,
           se no si apre la copia di prima e la nuova arriva in sottofondo per la prossima volta
           (con il segnale che cade a metà l'app restava ferma su «Apro l'app…»). */
        if (!r.ok) return (await copia()) || r;
        if (indice) {
          const html = await r.clone().text(), cache = await caches.open(CACHE);
          for (const f of fileDi(html)) if (!(await cache.match(f))) { const c = await copia(); if (c) return c; break; }
        }
        return r;
      } catch (e) {
        const c = await copia();
        return c || rete;
      }
    })());
    return;
  }
  ev.respondWith((async () => {
    const c = await caches.match(req);
    if (c) return c;
    const r = await fetch(req);
    if (r.ok) (await caches.open(CACHE)).put(req, r.clone());
    return r;
  })());
});

/* Le notifiche: le manda la funzione pf-notifica (ferie decise, turni
   pubblicati, promemoria di timbratura, uscite non timbrate). */
self.addEventListener('push', ev => {
  let d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch (e) { d = { testo: ev.data && ev.data.text() }; }
  ev.waitUntil(self.registration.showNotification(d.titolo || 'Pro Farmer', {
    body: d.testo || '',
    icon: 'assets/icone/icona-192.png',
    badge: 'assets/icone/favicon-32.png',
    tag: d.tag || undefined,
    data: { link: d.link || '/' }
  }));
});

self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const link = new URL((ev.notification.data && ev.notification.data.link) || '/', self.location.origin).href;
  ev.waitUntil((async () => {
    const aperte = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of aperte) {
      if (c.url.startsWith(self.location.origin)) {
        await c.focus();
        // una finestra non ancora seguita dal service worker non si sposta: allora se ne apre una (20/12/2026)
        try { if (c.navigate) { await c.navigate(link); return; } } catch (e) {}
        return self.clients.openWindow(link);
      }
    }
    return self.clients.openWindow(link);
  })());
});
