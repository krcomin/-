/* 커피 메뉴 주문 PWA - 서비스 워커
 * 정적 파일(index.html, manifest, icons)을 캐시해 오프라인에서도 앱이 열리게 합니다.
 * 화면(HTML)은 네트워크 우선(cache: 'no-store')이라 새 버전이 배포되면 다음 접속 때 바로 반영됩니다.
 */
var CACHE_NAME = 'coffee-order-pwa-v6';
var PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // HTTP 캐시(브라우저/GitHub Pages 10분 캐시)가 아닌 네트워크에서 새 파일을 받아 미리 저장합니다.
      return Promise.all(PRECACHE.map(function (url) {
        return fetch(new Request(url, { cache: 'reload' })).then(function (res) {
          if (res && res.ok) return cache.put(url, res);
        });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE_NAME;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  // 다른 출처(구글 Apps Script API 등)는 서비스 워커가 가로채지 않습니다.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // 화면(HTML)은 항상 네트워크에서 새로 받습니다. HTTP 캐시를 건너뛰어 방금 배포한 수정이 바로 보이게 합니다.
    event.respondWith(
      fetch(new Request(req.url, { cache: 'no-store', credentials: 'same-origin' })).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put('./index.html', copy);
          });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (cached) {
          return cached || caches.match('./');
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, copy);
          });
        }
        return res;
      }).catch(function () {
        return cached;
      });
      return cached || network;
    })
  );
});
