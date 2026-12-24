"use strict";

/* Kozmetik Deposu — Gerçek Supabase giriş sistemi.
   Demo hesapları ve istemciye yazılan rol kayıtları kullanılmaz. */
(function () {
  const A = id => document.getElementById(id);

  // E-posta alanı, type=email olduğu için eski CSS'in text/password
  // seçicilerine girmiyordu. Mevcut tasarımı koruyarak aynı biçimi uygula.
  const girisStili = document.createElement("style");
  girisStili.textContent = `
    #giris-ekrani #kullanici {
      box-sizing: border-box;
      width: 100%;
      padding: 12px 14px;
      border-radius: 14px;
      border: 1px solid rgba(91, 17, 46, 0.2);
      background: rgba(255, 255, 255, 0.78);
      backdrop-filter: blur(8px);
      color: #27171e;
      font-size: 14px;
      outline: none;
      box-shadow: 0 4px 14px rgba(74, 16, 38, 0.06);
      transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }
    #giris-ekrani #kullanici:focus {
      background: rgba(255, 255, 255, 0.95);
      border-color: #7d1c43;
      box-shadow: 0 0 0 3px rgba(125, 28, 67, 0.18);
    }
    #giris-ekrani #hata:not(:empty) {
      background: #fff1f2;
      color: #b91c1c;
      border: 1px solid #fca5a5;
      border-left: 4px solid #b91c1c;
      border-radius: 10px;
      padding: 12px 14px;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.5;
      text-align: left;
    }
  `;
  document.head.appendChild(girisStili);

  const ROLLER = Object.freeze({
    warehouse_staff:Object.freeze({ad:"Depo Personeli",sayfa:"personel.html"}),
    warehouse_manager:Object.freeze({ad:"Depo Sorumlusu",sayfa:"sorumlu.html"}),
    observer:Object.freeze({ad:"İşletme Yöneticisi",sayfa:"yonetici.html"})
  });
  let girisSuruyor = false;
  let yonlendiriliyor = false;

  function hataYaz(mesaj) {
    A("hata").textContent = mesaj;
  }
  function eskiOturumAlanlariniTemizle() {
    // Yalnızca önceki sürümün geçici uygulama anahtarları.
    try {
      ["kullanici","rol","demo","user_id"].forEach(k => sessionStorage.removeItem(k));
    } catch (e) {}
  }
  function sifreTemizle() {
    A("sifre").value = "";
    A("sifre").type = "password";
    A("sifre-goster").checked = false;
  }

  // Yetkisiz panel denemesi veya kapanan bir oturumdan gelen kullanıcıya
  // mesajı doğrudan giriş ekranında göster. URL'deki serbest metin gösterilmez.
  const durum = new URLSearchParams(location.search).get("durum");
  const durumMesajlari = Object.freeze({
    oturum:"Oturumunuz bulunamadı veya sona erdi. Lütfen giriş yapınız.",
    yetki:"Bu ekrana erişim yetkiniz bulunmamaktadır. Lütfen hesabınızla giriş yapınız.",
    baglanti:"Oturum veya yetki doğrulanamadı. Bağlantıyı kontrol ederek tekrar giriş yapınız.",
    cikis:"Bu tarayıcıdaki oturum kapatıldı. Sunucu bağlantısı kesildiği için çıkış bildirimi doğrulanamadı."
  });
  eskiOturumAlanlariniTemizle();
  if (Object.hasOwn(durumMesajlari,durum)) {
    hataYaz(durumMesajlari[durum]);
    try { history.replaceState(null,"",location.pathname); } catch(e) {}
  }

  A("sifre-goster").addEventListener("change", e => {
    A("sifre").type = e.target.checked ? "text" : "password";
  });

  // Yeni hesaba geçerken eski Auth oturumunu kapat.
  // getSession yalnızca yerel oturum var mı kontrolü için kullanılır.
  async function oncekiOturumuKapat(istemci) {
    const {data,error} = await istemci.auth.getSession();
    if (error) throw new Error("Önceki oturum doğrulanamadı.");
    if (!data?.session) return;
    const {error:cikisHatasi} = await istemci.auth.signOut({scope:"local"});
    if (cikisHatasi) {
      const {data:kalan,error:kalanHatasi} = await istemci.auth.getSession();
      if (kalanHatasi || kalan?.session) throw new Error("Önceki oturum kapatılamadı.");
    }
  }

  async function buOturumuKapat(istemci) {
    try { await istemci.auth.signOut({scope:"local"}); } catch(e) {}
    eskiOturumAlanlariniTemizle();
  }

  A("giris-formu").addEventListener("submit", async e => {
    e.preventDefault();
    if (girisSuruyor || yonlendiriliyor) return;
    hataYaz("");

    const email = A("kullanici").value.trim();
    const sifre = A("sifre").value;
    const buton = e.currentTarget.querySelector('button[type="submit"]');

    if (!email || !sifre) {
      hataYaz("Lütfen zorunlu alanları doldurunuz.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      hataYaz("Lütfen geçerli bir e-posta adresi giriniz.");
      return;
    }
    girisSuruyor = true;
    const eskiYazi = buton.textContent;
    buton.disabled = true;
    buton.textContent = "Giriş yapılıyor...";
    eskiOturumAlanlariniTemizle();

    const istemci = window.supabaseClient;
    try {
      if (!istemci) throw new Error("Supabase bağlantısı yüklenmedi.");
      await oncekiOturumuKapat(istemci);

      const {data,error} = await istemci.auth.signInWithPassword({email,password:sifre});
      if (error || !data?.user?.id) {
        hataYaz("E-posta veya şifre hatalı ya da giriş yapılamadı.");
        sifreTemizle();
        return;
      }

      // Kullanıcı yetki seçmez; hangi ekranın açılacağını
      // Supabase'deki kullanıcı profili belirler.
      const {data:gercekRol,error:rolHatasi} = await istemci.rpc("get_my_role");
      if (rolHatasi || !Object.hasOwn(ROLLER,gercekRol)) {
        await buOturumuKapat(istemci);
        sifreTemizle();
        hataYaz("Kullanıcı yetkisi alınamadı.");
        return;
      }
      const rolBilgisi = ROLLER[gercekRol];

      // Başka sekmede hesap değiştirilmişse yanlış oturumu ekrana yönlendirme.
      const {data:aktif,error:aktifHatasi} = await istemci.auth.getSession();
      if (aktifHatasi || aktif?.session?.user?.id !== data.user.id) {
        sifreTemizle();
        hataYaz("Oturum değişti. Lütfen tekrar giriş yapınız.");
        return;
      }

      sifreTemizle();
      yonlendiriliyor = true;
      location.replace(rolBilgisi.sayfa);
    } catch (hata) {
      if (istemci) await buOturumuKapat(istemci);
      sifreTemizle();
      hataYaz("Bağlantı hatası veya oturum sorunu. Lütfen tekrar deneyiniz.");
    } finally {
      girisSuruyor = false;
      if (!yonlendiriliyor) {
        buton.disabled = false;
        buton.textContent = eskiYazi;
      }
    }
  });
})();
