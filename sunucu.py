# -*- coding: utf-8 -*-
"""
Kozmetik Deposu - Depo ve Stok Takip Sistemi
Visual Studio'da çalıştırma: bu dosyaya sağ tıkla > "Set as Startup File" > F5

Aynı klasördeki index.html, style.css ve app.js dosyalarını yerel sunucuyla yayınlar
ve tarayıcıyı otomatik açar. Ek paket gerekmez (yalnızca Python 3).
Supabase adresi ve anahtarı ortam değişkenlerinden ya da .env dosyasından okunur
(örnek: .env.example); tarayıcının istediği supabase.js bu değerlerle üretilir.
Durdurmak için: Ctrl+C veya Visual Studio'da Stop.
"""

import http.server
import io
import json
import os
import posixpath
import socketserver
import threading
import urllib.parse
import webbrowser

PORT = 5000
KLASOR = os.path.dirname(os.path.abspath(__file__))
AYARLAR = ("SUPABASE_URL", "SUPABASE_KEY")


def ayarlari_oku():
    """Önce ortam değişkenleri, yoksa .env dosyası kullanılır."""
    degerler = {}
    yol = os.path.join(KLASOR, ".env")
    if os.path.exists(yol):
        with open(yol, encoding="utf-8-sig") as dosya:
            for satir in dosya:
                ad, esit, deger = satir.strip().partition("=")
                if esit and not ad.startswith("#"):
                    degerler[ad.strip()] = deger.strip().strip("\"'")
    return {ad: os.environ.get(ad) or degerler.get(ad, "") for ad in AYARLAR}


class Isleyici(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=KLASOR, **kwargs)

    def istenen_yol(self):
        yol = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        return posixpath.normpath(yol.replace("\\", "/"))

    def send_head(self):
        yol = self.istenen_yol()
        # .env ve .git gibi gizli dosyalar tarayıcıya verilmez
        if any(parca.startswith(".") for parca in yol.split("/")):
            self.send_error(404)
            return None
        if yol.lstrip("/").lower() == "supabase.js":
            return self.supabase_js()
        return super().send_head()

    def supabase_js(self):
        ayar = ayarlari_oku()
        govde = (
            "window.supabaseClient = window.supabase.createClient(\n"
            f"    {json.dumps(ayar['SUPABASE_URL'])},\n"
            f"    {json.dumps(ayar['SUPABASE_KEY'])}\n"
            ");\n"
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/javascript; charset=utf-8")
        self.send_header("Content-Length", str(len(govde)))
        self.end_headers()
        return io.BytesIO(govde)

    def end_headers(self):
        # Geliştirme sırasında dosya değişince tarayıcı eski sürümü göstermesin
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    eksik = [ad for ad, deger in ayarlari_oku().items() if not deger]
    if eksik:
        print("Eksik ayar: " + ", ".join(eksik))
        print(".env.example dosyasını .env adıyla kopyalayıp değerleri doldurun.")
        return
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), Isleyici) as sunucu:
        adres = f"http://localhost:{PORT}/index.html"
        print(f"Uygulama çalışıyor: {adres}")
        print("Durdurmak için Ctrl+C")
        threading.Timer(0.8, lambda: webbrowser.open(adres)).start()
        try:
            sunucu.serve_forever()
        except KeyboardInterrupt:
            print("\nSunucu durduruldu.")


if __name__ == "__main__":
    main()
