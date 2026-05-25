// TaskFlow PWA Service Worker for Offline caching and push notification events
// Implements Pre-caching for static shell and Dynamic Caching (Stale-While-Revalidate) for hashed bundles.

const CACHE_NAME = 'taskflow-cache-v3';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Cache app shell precache assets
      return cache.addAll(PRECACHE_ASSETS).catch(err => {
        console.warn('Failed to cache precache assets during sw install:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Don't intercept HMR dev server hot reloads
  if (event.request.url.includes('@vite') || event.request.url.includes('node_modules')) {
    return;
  }

  // Handle SPA navigation requests (reload index.html if navigating inside the app shell)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', networkResponse.clone()));
          return networkResponse;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      // Fetch dynamic resource from network, clone and update cache
      const fetchPromise = fetch(event.request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, networkResponse.clone());
          });
        }
        return networkResponse;
      }).catch((err) => {
        // Network failure (offline mode)
      });

      // Serve from cache first if available, otherwise fetch from network
      return cachedResponse || fetchPromise;
    })
  );
});

// Handle Notification click & action button events
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  
  const action = event.action; // 'complete', 'snooze10', 'read'
  const taskId = event.notification.tag; // We set the task ID as the notification tag

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Look for already open client windows
      const client = clientList.find(c => c.visibilityState === 'visible') || clientList[0];

      if (client) {
        client.focus();
        if (action) {
          client.postMessage({ action, taskId });
        } else {
          client.postMessage({ action: 'read', taskId });
        }
      } else {
        // App is not running, launch a new window
        self.clients.openWindow('/').then((newClient) => {
          if (newClient) {
            // Give the app window a moment to initialize before sending messages
            setTimeout(() => {
              if (action) {
                newClient.postMessage({ action, taskId });
              } else {
                newClient.postMessage({ action: 'read', taskId });
              }
            }, 1800);
          }
        });
      }
    })
  );
});
