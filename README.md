# Kozmetik Deposu – Depo ve Stok Takip Sistemi

Bir kozmetik deposunun stok giriş/çıkışlarını, depolar arası transferlerini, kritik stoklarını ve son kullanma tarihlerini (SKT) takip eden, rol tabanlı web uygulaması.

## Özellikler

Kullanıcı e-posta ve şifresiyle giriş yapar; açılacak ekranı Supabase'deki profilinde kayıtlı rolü belirler.

| Rol | Ekran | Yapabildikleri |
| --- | --- | --- |
| Depo Personeli | `personel.html` | Ürün arama, stok giriş ve çıkış, transfer talebi, stok uyarıları, kendi hareket geçmişi |
| Depo Sorumlusu | `sorumlu.html` | Stok sorgulama, stok ve sayım düzeltme, transfer onaylama/reddetme, kritik stok ve SKT uyarıları, işlem ve denetim kayıtları |
| İşletme Yöneticisi | `yonetici.html` | Salt okunur stok raporu ve grafikler, uyarılar, işlem geçmişi, transfer durumları |

## Kullanılan teknolojiler

- HTML, CSS ve JavaScript (framework yok)
- [Supabase](https://supabase.com): kimlik doğrulama ve veritabanı
- Python 3: yalnızca yerel geliştirme sunucusu

## Çalıştırma

Python 3 ve internet bağlantısı gerekir; ek Python paketi gerekmez.

1. `.env.example` dosyasını `.env` adıyla kopyalayın.
2. `.env` içine Supabase proje adresinizi ve publishable anahtarınızı yazın.
3. Sunucuyu başlatın:

```bash
python sunucu.py
```

Tarayıcı `http://localhost:5000/index.html` adresini kendiliğinden açar. Durdurmak için `Ctrl+C`.

Giriş için Supabase projesinde tanımlı bir kullanıcı hesabı gerekir.

## Supabase bağlantısı

Bağlantı bilgileri depoda tutulmaz. `sunucu.py`, `SUPABASE_URL` ve `SUPABASE_KEY` değerlerini ortam değişkenlerinden ya da `.env` dosyasından okur ve tarayıcının istediği `supabase.js` dosyasını bunlarla üretir. `.env` ve `supabase.js`, `.gitignore` ile depo dışında bırakılmıştır.

`SUPABASE_KEY` tarayıcıya gönderildiği için yalnızca publishable anahtar kullanın; `service_role` veya `sb_secret_` ile başlayan gizli anahtarları **yazmayın**. Veriler Supabase'deki RLS ve fonksiyon yetkileriyle korunmalıdır.

Uygulama veritabanında şu fonksiyonları bekler:

- **Ortak:** `get_my_role`, `get_inventory_data`, `get_stock_alerts`, `get_transaction_history`, `search_products`
- **Personel:** `stock_in`, `stock_out`, `create_transfer_request`, `log_staff_attempt`
- **Sorumlu:** `manager_app_inventory`, `manager_app_adjust_stock`, `manager_app_transfer_decision`
- **Yönetici:** `observer_app_inventory`

Tabloları ve bu fonksiyonları oluşturan SQL dosyaları bu depoda yer almaz.

## Dosya yapısı

```text
index.html, app.js, style.css     Giriş ekranı
.env.example                      Bağlantı ayarları için örnek
ortak.js, ortak.css               Üç panelin ortak kodu
personel.html / .js / .css        Depo personeli paneli
sorumlu.html / .js / .css         Depo sorumlusu paneli
yonetici.html / .js / .css        İşletme yöneticisi paneli
sunucu.py                         Yerel geliştirme sunucusu
```
