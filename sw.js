// מאפשר התקנה למסך הבית. הנתונים תמיד נטענים מהרשת.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
