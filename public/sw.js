// Service worker de ESC One: hace la app instalable. No guarda datos del portal (todo va a la red);
// solo muestra un aviso si no hay internet al abrir una pantalla.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(
    fetch(e.request).catch(
      () =>
        new Response(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin internet</title><body style="font-family:system-ui;padding:32px;text-align:center;color:#0f172a"><h2>Sin internet</h2><p>Revisa tu conexión y vuelve a intentar.</p><button onclick="location.reload()" style="padding:12px 20px;border:0;border-radius:10px;background:#1f52c7;color:#fff;font-size:16px">Reintentar</button></body>',
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        ),
    ),
  );
});
