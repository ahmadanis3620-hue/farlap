/**
 * The database in the browser version needs two security headers that simple
 * hosts such as GitHub Pages cannot send, so this adds them. It also lets a page
 * like /journal be refreshed. It stores nothing and sees only Farlap's own files.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (new URL(request.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    let r = await fetch(request);
    if (request.mode === 'navigate' && r.status === 404) r = await fetch(self.registration.scope);
    if (r.status === 0 || r.type === 'opaqueredirect') return r;
    const headers = new Headers(r.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    const empty = r.status === 204 || r.status === 304;
    return new Response(empty ? null : r.body, { status: r.status, statusText: r.statusText, headers });
  })());
});
