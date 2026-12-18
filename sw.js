/* sw.js — makes the app work with the internet off, and installable.

   The page is fetched fresh whenever there is a network, and only falls back to
   the cache when there is not. Everything the page asks for after that is taken
   from the cache first — but matched on the full URL, ?v= number and all, so a
   new build's files are always a miss and always come down from the network.

   Those two rules together are what make a change show up on the first reload.
   Serving the page itself from the cache cannot work here: the page is the one
   thing that carries no ?v= of its own, so a cached copy would go on asking for
   the previous build's files no matter how many times it was reloaded.

   The same reasoning reaches further than the page. Cache-first only updates a
   file because its ?v= changes and the new URL misses; a file with no ?v= can
   never miss, so it is frozen for the life of the cache. manifest.json is one
   of those, and Chrome reads it when installing the app — which meant a change
   to how the app installs could never take effect, however many times it was
   reinstalled. So anything with no version in its URL is fetched fresh too,
   and only falls back to the cache when there is no network. */

var VERSION = 'screen-v6';

/* Enough to open the app with the network off. The rest arrives as it is used;
   these carry ?v= numbers in the page, so they are left for the page to ask
   for rather than guessed at here. */
var SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION)
      /* One miss must not fail the whole install, so they go in one by one. */
      .then(function (cache) {
        return Promise.all(SHELL.map(function (url) {
          return cache.add(url).catch(function () { /* fetched later instead */ });
        }));
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === VERSION ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function keep(cache, request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return response;
  cache.put(request, response.clone());
  return response;
}

/* Only this app's own files. Anything cross-origin goes straight to the
   network and is never cached. */
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  /* The page itself: whatever the network says, every time. The cached copy is
     for when there is no network at all. */
  var isPage = request.mode === 'navigate' ||
    url.pathname === '/' || /\/index\.html$/.test(url.pathname);

  /* No ?v= means no way of ever being a cache miss, so these are asked for
     the same way the page is. The manifest above all: it is what tells Chrome
     how to install the app. */
  if (isPage || !url.search) {
    event.respondWith(
      caches.open(VERSION).then(function (cache) {
        return fetch(request)
          .then(function (response) { return keep(cache, request, response); })
          .catch(function () {
            return cache.match(request, { ignoreSearch: true })
              .then(function (hit) {
                if (hit) return hit;
                /* Falling back to the page is only ever right for a
                   navigation. An icon or the manifest would rather fail than
                   come back as a document. */
                return isPage ? cache.match('./index.html') : Response.error();
              });
          });
      })
    );
    return;
  }

  /* Everything else: the cache first, matched on the whole URL. A file the page
     asks for with a ?v= it has not seen is a miss, so a new build always comes
     down from the network. */
  event.respondWith(
    caches.open(VERSION).then(function (cache) {
      return cache.match(request).then(function (hit) {
        if (hit) return hit;
        return fetch(request).then(function (response) {
          keep(cache, request, response);
          /* Drop the same file's earlier builds so old ?v= copies do not pile
             up in there for ever. */
          if (url.search) {
            cache.keys().then(function (keys) {
              keys.forEach(function (key) {
                var old = new URL(key.url);
                if (old.pathname === url.pathname && old.search !== url.search) {
                  cache.delete(key);
                }
              });
            });
          }
          return response;
        });
      });
    })
  );
});
