"use strict";

/* Ortak fonksiyonlar — Supabase kullanan üç rol ekranı.
   Deneme ürünleri, tarayıcıya yazılan stoklar ve yerel yetki kayıtları kaldırılmıştır.
   Supabase kendi gerçek Auth oturumunu yönetir. */
const $ = id => document.getElementById(id);
const ORTAK_GECERLI_ROLLER = new Set(["warehouse_staff","warehouse_manager","observer"]);
let ortakOturumId = null;
let ortakOturumAboneligi = null;
let ortakCikisSuruyor = false;
let ortakYonlendiriliyor = false;

function ekranGoster(ekran) {
  if (!ekran) return;
  document.querySelectorAll(".ekran").forEach(e => e.classList.remove("aktif"));
  ekran.classList.add("aktif");
}

// Yalnızca eski sürümün geçici uygulama anahtarlarını kaldır.
// Supabase Auth tokenına veya diğer uygulamaların tarayıcı verilerine dokunma.
function eskiOturumAlanlariniTemizle() {
  try {
    ["kullanici","rol","user_id","demo"].forEach(k => sessionStorage.removeItem(k));
  } catch (e) { /* Tarayıcı depolama erişimini kısıtlayabilir. */ }
}

function girisSayfasinaYonlendir(neden = "") {
  if (ortakYonlendiriliyor) return;
  ortakYonlendiriliyor = true;
  // Yetki kaybında önce ekrandaki stok ve kullanıcı bilgilerini gizle.
  if (document.body) document.body.style.visibility = "hidden";
  eskiOturumAlanlariniTemizle();
  const izinli = new Set(["oturum","yetki","baglanti","cikis"]);
  location.replace("index.html" + (izinli.has(neden) ? "?durum=" + neden : ""));
}

function ortakEkranMesaji(metin) {
  let kutu = $("ortak-ekran-mesaji");
  if (!kutu) {
    kutu = document.createElement("div");
    kutu.id = "ortak-ekran-mesaji";
    kutu.setAttribute("role","alert");
    Object.assign(kutu.style,{
      margin:"8px 12px", padding:"10px 12px", borderRadius:"10px",
      background:"#fff1f2", border:"1px solid #efc7cd", color:"#991b1b",
      fontSize:"13px", lineHeight:"1.4", flexShrink:"0"
    });
    const ust = document.querySelector(".ust-bar, .s-ust, .y-ust");
    if (ust) ust.after(kutu);
    else if (document.body) document.body.prepend(kutu);
  }
  kutu.textContent = metin;
  kutu.hidden = !metin;
}

/* RPC çağrısı: veritabanı gerçek rol ve işlem yetkisini kendisi kontrol eder. */
async function rpcCagir(fonksiyon, parametreler = {}) {
  const istemci = window.supabaseClient;
  if (!istemci) throw new Error("Supabase bağlantısı yüklenmedi.");
  const {data,error} = await istemci.rpc(fonksiyon,parametreler);
  if (error) {
    const hata = new Error(error.message || "Veritabanı işlemi tamamlanamadı.");
    hata.code = error.code;
    throw hata;
  }
  if (data?.success === false) throw new Error(data.message || "İşlem başarısız.");
  return data;
}

// Kullanıcı bir başka sekmeden çıkış yapar veya hesap değiştirirse eski paneli kapat.
// Auth callback içinde yeni bir Auth isteği başlatılmaz.
function oturumDegisiminiIzle(kanitlanmisId) {
  ortakOturumId = kanitlanmisId;
  ortakOturumAboneligi?.unsubscribe();
  const cevap = window.supabaseClient.auth.onAuthStateChange((olay,oturum) => {
    if (ortakCikisSuruyor || ortakYonlendiriliyor) return;
    const yeniId = oturum?.user?.id;
    if (olay === "SIGNED_OUT" ||
        (olay === "INITIAL_SESSION" && !oturum) ||
        (yeniId && yeniId !== ortakOturumId)) {
      girisSayfasinaYonlendir("oturum");
    }
  });
  ortakOturumAboneligi = cevap?.data?.subscription || null;
}

/* Sadece ekranda görüntülenecek adı al; yetki kararında kullanılmaz. */
async function kullaniciAdiGetir(istemci, kullanici) {
  let tamAd = "";
  try {
    const {data,error} = await istemci.from("profiles")
      .select("full_name").eq("id",kullanici.id).maybeSingle();
    if (!error && typeof data?.full_name === "string") tamAd = data.full_name.trim();
  } catch(e) { /* Ad bilgisi alınamazsa giriş akışı bozulmaz. */ }
  const epostaAdi = String(kullanici.email || "").split("@")[0].split(/[._+-]/)[0].trim();
  let ad = (tamAd.split(/\s+/)[0] || epostaAdi || "Kullanıcı");
  ad = ad.charAt(0).toLocaleUpperCase("tr-TR") + ad.slice(1);
  return {ad, tamAd:tamAd || ad};
}

/* Sorumlu ve yönetici genel ekranında, KPI kartlarından önce karşılama. */
function panelKarsilamaEkle(kutu, ad, goster = true) {
  const alan = document.createElement("div");
  alan.className = "panel-karsilama";
  alan.hidden = !goster;
  Object.assign(alan.style,{gridColumn:"1 / -1",padding:"12px 14px 2px",minWidth:"0"});
  const baslik = document.createElement("h2");
  baslik.textContent = "Merhaba, " + (ad || "Kullanıcı");
  Object.assign(baslik.style,{margin:"0 0 9px",fontSize:"20px",fontWeight:"700",
    color:"var(--ana, #9e2554)",overflowWrap:"anywhere",lineHeight:"1.3"});
  const tarih = document.createElement("div");
  tarih.textContent = new Date().toLocaleDateString("tr-TR",{timeZone:"Europe/Istanbul"});
  Object.assign(tarih.style,{fontSize:"12px",color:"var(--soluk, #7a5c68)"});
  alan.appendChild(baslik);
  alan.appendChild(tarih);
  kutu.appendChild(alan);
}

// Karşılama ve özet kutucukları yalnızca Genel sekmesinde görünür.
function panelKarsilamaGuncelle(kutu, goster) {
  kutu.hidden = !goster;
  const alan = kutu.querySelector(".panel-karsilama");
  if (alan) alan.hidden = !goster;
}

/* Gerçek kullanıcı ve gerçek rolün doğrulanması.
   Adres çubuğuyla başka role ait HTML açmak tek başına yetki sağlamaz. */
async function oturumKontrol(beklenenRol) {
  eskiOturumAlanlariniTemizle();
  if (!ORTAK_GECERLI_ROLLER.has(beklenenRol)) {
    girisSayfasinaYonlendir("yetki");
    return null;
  }
  try {
    const istemci = window.supabaseClient;
    if (!istemci) throw new Error("Supabase bağlantısı yüklenmedi.");

    // Auth sunucusunda mevcut kullanıcının doğrulanması.
    const {data,error} = await istemci.auth.getUser();
    if (error || !data?.user?.id) {
      girisSayfasinaYonlendir("oturum");
      return null;
    }

    // Rol, tarayıcıdaki değerlerden değil profilden alınır.
    const rol = await rpcCagir("get_my_role");
    if (rol !== beklenenRol) {
      // Yanlış panel açılırsa hiçbir envanter verisi yüklenmeden girişe dön.
      // Bu tarayıcıdaki mevcut oturumu da kapatmayı dene.
      try { await istemci.auth.signOut({scope:"local"}); } catch (e) {}
      girisSayfasinaYonlendir("yetki");
      return null;
    }

    // Rol sorgusu sırasında başka bir hesaba geçilmişse eski kullanıcının
    // kimliğini yeni oturumla karıştırma. getSession yalnızca tutarlılık kontrolüdür.
    const {data:yerel,error:yerelHata} = await istemci.auth.getSession();
    if (yerelHata || yerel?.session?.user?.id !== data.user.id) {
      girisSayfasinaYonlendir("oturum");
      return null;
    }

    oturumDegisiminiIzle(data.user.id);
    if (ortakYonlendiriliyor) return null;
    const adBilgisi = await kullaniciAdiGetir(istemci,data.user);
    if (ortakYonlendiriliyor) return null;
    return {id:data.user.id,email:data.user.email,rol,...adBilgisi};
  } catch (hata) {
    // Yetki bağlantısı alınamadığında paneli açma.
    girisSayfasinaYonlendir("baglanti");
    return null;
  }
}

// Tarayıcının geri tuşu ile önbellekten eski panelin yeniden gösterilmesini önle.
window.addEventListener("pageshow", e => {
  if (e.persisted) {
    if (document.body) document.body.style.visibility = "hidden";
    location.reload();
  }
});

window.addEventListener("pagehide", () => {
  // bfcache kullanılırsa geri dönüşte yeniden doğrulama yapılır.
  if (document.body) document.body.style.visibility = "hidden";
});

async function envanterGetir() {
  return rpcCagir("get_inventory_data");
}

async function stokUyarilariGetir() {
  return rpcCagir("get_stock_alerts");
}

async function islemGecmisiGetir(limit = 100) {
  const sayi = Number(limit);
  if (!Number.isSafeInteger(sayi) || sayi < 1 || sayi > 500) {
    throw new Error("Geçmiş sorgusu 1–500 kayıt arasında olmalıdır.");
  }
  return rpcCagir("get_transaction_history",{p_limit:sayi});
}

/* Güvenli çıkış: sadece bu tarayıcı oturumunu kapat. */
async function guvenliCikis() {
  if (ortakCikisSuruyor || ortakYonlendiriliyor) return false;
  ortakCikisSuruyor = true;
  const butonlar = ["p-cikis","s-cikis","y-cikis"].map($).filter(Boolean);
  butonlar.forEach(b => b.disabled = true);
  ortakEkranMesaji("");
  try {
    const istemci = window.supabaseClient;
    if (!istemci) throw new Error("Supabase bağlantısı yüklenmedi.");
    const {error} = await istemci.auth.signOut({scope:"local"});
    if (error) {
      // Yerel oturum kapanmış fakat sunucuya bildirim ulaşmamış olabilir.
      const {data,error:oturumHatasi} = await istemci.auth.getSession();
      if (!oturumHatasi && !data?.session) {
        girisSayfasinaYonlendir("cikis");
        return true;
      }
      throw new Error("Çıkış tamamlanamadı. Lütfen tekrar deneyiniz.");
    }
    ortakOturumAboneligi?.unsubscribe();
    girisSayfasinaYonlendir();
    return true;
  } catch (hata) {
    ortakEkranMesaji("Çıkış tamamlanamadı. Bağlantıyı kontrol edip tekrar deneyiniz.");
    return false;
  } finally {
    ortakCikisSuruyor = false;
    if (!ortakYonlendiriliyor) butonlar.forEach(b => b.disabled = false);
  }
}

// Önceden bu isimle çağıran bir ekran varsa gerçek güvenli çıkışı kullanır.
function girisEkraninaDon() { return guvenliCikis(); }

/* ==================== Üç ekranın paylaştığı görünüm parçaları ====================
   Yalnızca ekrana çizer; veritabanı çağrısı yapmaz. Biçimleri ortak.css içindedir. */
function ortakEl(etiket, sinif, metin) {
  const e = document.createElement(etiket);
  if (sinif) e.className = sinif;
  if (metin !== undefined && metin !== null) e.textContent = String(metin);
  return e;
}
const ORTAK_CIZIMLER = Object.freeze({
  stock_in:'<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
  stock_out:'<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M4 20h16"/>',
  transfer:'<path d="M8 7h12l-3-3"/><path d="M16 17H4l3 3"/>',
  duzeltme:'<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
  liste:'<path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><path d="M4 6h.01"/><path d="M4 12h.01"/><path d="M4 18h.01"/>',
  saat:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  uyari:'<path d="M12 4 2.8 20h18.4z"/><path d="M12 10v4"/><path d="M12 17h.01"/>'
});
function ortakSimge(ad) {
  const kap = document.createElement("span");
  // Yalnızca yukarıdaki sabit çizimler kullanılır; kullanıcı verisi eklenmez.
  kap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (ORTAK_CIZIMLER[ad] || ORTAK_CIZIMLER.liste) + "</svg>";
  return kap.firstChild;
}

/* Genel ekranlarda gösterilen gerçek stok işlemleri (arama vb. kayıtlar Geçmiş'te kalır). */
const ORTAK_STOK_ISLEMLERI = new Set(["stock_in","stock_out","transfer","adjustment","stock_count"]);
function durumRengi(durum) {
  if (durum === "success") return "yesil";
  if (["pending","warning","requested"].includes(durum)) return "turuncu";
  return "kirmizi";
}

/* İşlem türü, miktar ve sonucu öne çıkaran kart. */
function islemKartiOlustur({tur, ad, urun, ekler = [], neden, miktar, birim, durum, durumAdi}) {
  const kart = ortakEl("div", "islem " + durumRengi(durum));
  const simge = ortakEl("div", "islem-simge");
  simge.appendChild(ortakSimge(["adjustment","stock_count"].includes(tur) ? "duzeltme" : tur));
  const orta = ortakEl("div");
  orta.appendChild(ortakEl("strong", "islem-ad", ad));
  if (urun) orta.appendChild(ortakEl("div", "islem-urun", urun));
  ekler.filter(Boolean).forEach(x => orta.appendChild(ortakEl("div", "islem-ek", x)));
  if (neden) orta.appendChild(ortakEl("div", "islem-neden", "Neden: " + neden));
  const sag = ortakEl("div", "islem-sag");
  if (miktar !== null && miktar !== undefined) {
    const isaret = durum !== "success" ? "" : tur === "stock_in" ? "+" : tur === "stock_out" ? "−" : "";
    const m = ortakEl("div", "islem-miktar", isaret + Number(miktar).toLocaleString("tr-TR") + " ");
    m.appendChild(ortakEl("small", "", birim || "adet"));
    sag.appendChild(m);
  }
  sag.appendChild(ortakEl("span", "rozet " + durumRengi(durum), durumAdi));
  kart.append(simge, orta, sag);
  return kart;
}

/* Başlığı, rengi ve sayısı belli olan ayrı bölüm. İçerik eklenecek gövdeyi döndürür. */
function panelOlustur(kutu, {baslik, simge, renk = "", sayi}) {
  const panel = ortakEl("section", "panel" + (renk ? " panel-" + renk : ""));
  const bas = ortakEl("div", "panel-bas");
  bas.appendChild(ortakSimge(simge));
  bas.appendChild(ortakEl("h3", "", baslik));
  if (sayi !== undefined) bas.appendChild(ortakEl("span", "panel-sayi", sayi));
  const govde = ortakEl("div", "panel-govde");
  panel.append(bas, govde);
  kutu.appendChild(panel);
  return govde;
}
function panelTumuDugmesi(govde, metin, tikla) {
  const b = ortakEl("button", "panel-tumu", metin);
  b.type = "button";
  b.addEventListener("click", tikla);
  govde.appendChild(b);
}

/* Kritik stok kartı. konumlar: [{yer, miktar}] */
function kritikKartiOlustur({ad, kod, mevcut, kritik, birim, konumlar = []}) {
  const sayi = n => Number(n ?? 0).toLocaleString("tr-TR") + " " + (birim || "adet");
  const kart = ortakEl("div", "kritik-kart");
  const ust = ortakEl("div", "kritik-ust");
  const sol = ortakEl("div");
  sol.appendChild(ortakEl("div", "kritik-ad", ad));
  sol.appendChild(ortakEl("div", "kritik-kod", "Ürün kodu: " + (kod || "-")));
  const etiket = ortakEl("span", "kritik-etiket");
  etiket.append(ortakSimge("uyari"), Number(mevcut) > 0 ? "Kritik stok" : "Stok bitti");
  ust.append(sol, etiket);
  const miktar = ortakEl("div", "kritik-miktar");
  miktar.append(ortakEl("b", "", sayi(mevcut)), " kaldı · Kritik seviye: " + sayi(kritik));
  const cubuk = ortakEl("div", "kritik-cubuk");
  const dolu = ortakEl("i");
  dolu.style.width = Math.max(0, Math.min(100, 100 * Number(mevcut) / Math.max(1, Number(kritik)))) + "%";
  cubuk.appendChild(dolu);
  kart.append(ust, miktar, cubuk);
  const yer = ortakEl("div", "kritik-yer", konumlar.length
    ? "Nerede: " + konumlar.map(k => k.yer + " (" + sayi(k.miktar) + ")").join(", ")
    : "Hiçbir depoda stok yok.");
  kart.appendChild(yer);
  return kart;
}
/* Stok satırlarını depo/raf bazında birleştir. SKT'si geçmiş stok ayrı gösterilir;
   kritik karttaki "kaldı" miktarı yalnızca kullanılabilir stoktur. */
function konumlariTopla(satirlar) {
  const bugunIso = new Date().toLocaleDateString("en-CA", {timeZone: "Europe/Istanbul"});
  const gecmisMi = s => !!s.skt && String(s.skt) < bugunIso;
  const m = new Map();
  satirlar.filter(s => Number(s.miktar) > 0).sort((a, b) => gecmisMi(a) - gecmisMi(b)).forEach(s => {
    const yer = ([s.depo, s.raf].filter(Boolean).join(" / ") || "-") + (gecmisMi(s) ? " – SKT'si geçmiş" : "");
    m.set(yer, (m.get(yer) || 0) + Number(s.miktar));
  });
  return [...m].map(([yer, miktar]) => ({yer, miktar}));
}

/* ---------- Aramalı seçim ----------
   Kod veya adın bir kısmı yazılınca benzeyenler en yakından başlayarak sıralanır. */
function aramaNormalize(x) {
  return String(x ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/ı/g, "i").trim();
}
// Tek harf hatasına (eksik, fazla veya yanlış harf) izin ver.
function tekHataIle(yazilan, kelime) {
  // Kod ve barkodlarda tek rakam farkı başka ürün demektir; yalnızca kelimelerde uygula.
  if (yazilan.length < 4 || /\d/.test(yazilan)) return false;
  return [-1, 0, 1].some(fark => {
    const k = kelime.slice(0, yazilan.length + fark);
    if (Math.abs(k.length - yazilan.length) > 1) return false;
    let i = 0;
    while (i < yazilan.length && i < k.length && yazilan[i] === k[i]) i++;
    return yazilan.slice(i + 1) === k.slice(i + 1) ||
      yazilan.slice(i + 1) === k.slice(i) || yazilan.slice(i) === k.slice(i + 1);
  });
}
function aramaPuani(alanlar, aranan) {
  const a = alanlar.map(aramaNormalize).filter(Boolean);
  if (!aranan) return 0;
  if (a.some(x => x === aranan)) return 0;
  if (a.some(x => x.startsWith(aranan))) return 1;
  const kelimeler = a.flatMap(x => x.split(/[\s\-_/.]+/)).filter(Boolean);
  const parcalar = aranan.split(/\s+/);
  if (parcalar.every(p => kelimeler.some(k => k.startsWith(p)))) return 2;
  if (parcalar.every(p => a.some(x => x.includes(p)))) return 3;
  if (parcalar.every(p => a.some(x => x.includes(p)) || kelimeler.some(k => tekHataIle(p, k)))) return 4;
  return null;
}

/* secenekler(): [{id, etiket, baslik, alt, sag, alanlar, kapali}]
   Seçilen kaydın kimliği input.dataset.secili içinde tutulur. secildi(id) seçimde ve
   seçim kalktığında (id = "") çağrılır. */
function aramaliSecim(input, {secenekler, secildi, bosMetin}) {
  const kap = ortakEl("div", "arama-sec");
  input.before(kap);
  const liste = ortakEl("div", "arama-liste");
  liste.id = input.id + "-liste";
  liste.hidden = true;
  liste.setAttribute("role", "listbox");
  kap.append(input, liste);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", liste.id);
  input.setAttribute("aria-expanded", "false");
  input.autocomplete = "off";
  let gosterilen = [];
  let etkin = -1;

  function kapat() {
    liste.hidden = true;
    etkin = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function etkinYap(i) {
    etkin = i;
    [...liste.querySelectorAll(".arama-secenek")].forEach((x, n) => {
      x.classList.toggle("etkin", n === i);
      x.setAttribute("aria-selected", String(n === i));
      if (n === i) {
        input.setAttribute("aria-activedescendant", x.id);
        // Yalnızca listenin kendisini kaydır.
        if (x.offsetTop < liste.scrollTop) liste.scrollTop = x.offsetTop;
        const alt = x.offsetTop + x.offsetHeight;
        if (alt > liste.scrollTop + liste.clientHeight) liste.scrollTop = alt - liste.clientHeight;
      }
    });
  }
  function ac() {
    // Seçilmiş bir kaydın üzerine gelindiğinde bütün seçenekler yeniden görünür.
    const q = input.dataset.secili ? "" : aramaNormalize(input.value);
    const uygun = secenekler().map((s, sira) => ({s, sira, puan: aramaPuani(s.alanlar, q)}))
      .filter(x => x.puan !== null)
      .sort((a, b) => a.puan - b.puan || a.sira - b.sira).map(x => x.s);
    gosterilen = uygun.slice(0, 40);
    liste.replaceChildren();
    gosterilen.forEach((s, i) => {
      const o = ortakEl("div", "arama-secenek");
      o.id = liste.id + "-" + i;
      o.setAttribute("role", "option");
      if (s.kapali) o.setAttribute("aria-disabled", "true");
      const sol = ortakEl("div");
      sol.append(ortakEl("b", "", s.baslik), ortakEl("small", "", s.alt));
      o.appendChild(sol);
      if (s.sag) o.appendChild(ortakEl("em", "", s.sag));
      o.addEventListener("click", e => { e.preventDefault(); sec(s); });
      liste.appendChild(o);
    });
    if (!uygun.length) liste.appendChild(ortakEl("div", "arama-bilgi",
      q ? "“" + input.value.trim() + "” ile eşleşen kayıt yok. Daha kısa yazmayı deneyin." : (bosMetin || "Kayıt yok.")));
    else if (uygun.length > gosterilen.length) liste.appendChild(ortakEl("div", "arama-bilgi",
      "İlk 40 kayıt gösteriliyor. Daraltmak için yazmaya devam edin."));
    liste.hidden = false;
    liste.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
    etkinYap(q && gosterilen.length ? 0 : -1);
  }
  function yaz(s) {
    input.dataset.secili = String(s.id);
    input.value = s.etiket;
    input.classList.add("secildi");
  }
  function sec(s) {
    if (s.kapali) return;
    yaz(s);
    kapat();
    secildi(input.dataset.secili);
  }
  function birak() {
    const vardi = !!input.dataset.secili;
    delete input.dataset.secili;
    input.classList.remove("secildi");
    if (vardi) secildi("");
  }
  input.addEventListener("input", () => { birak(); ac(); });
  input.addEventListener("focus", () => { if (input.dataset.secili) input.select(); ac(); });
  input.addEventListener("click", () => { if (liste.hidden) ac(); });
  input.addEventListener("blur", () => {
    kapat();
    // Tam kod yazılıp listeden seçilmeden geçilirse kaydı kendiliğinden bağla.
    const q = aramaNormalize(input.value);
    if (!q || input.dataset.secili) return;
    const tam = secenekler().filter(s => !s.kapali && s.alanlar.some(a => aramaNormalize(a) === q));
    if (tam.length === 1) sec(tam[0]);
  });
  // Listeye dokunulduğunda alan odağını kaybetmesin.
  liste.addEventListener("mousedown", e => e.preventDefault());
  input.addEventListener("keydown", e => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (liste.hidden) return ac();
      if (!gosterilen.length) return;
      const adim = e.key === "ArrowDown" ? 1 : -1;
      etkinYap(etkin < 0 && adim < 0 ? gosterilen.length - 1 : (etkin + adim + gosterilen.length) % gosterilen.length);
    } else if (e.key === "Enter" && !liste.hidden) {
      e.preventDefault();
      if (gosterilen[etkin]) sec(gosterilen[etkin]);
    } else if (e.key === "Escape") kapat();
  });
  input.form?.addEventListener("reset", () => { birak(); kapat(); });

  return {
    // Kod üzerinden seçim yap (örn. önerilen transferin formunu doldururken).
    ayarla(id) {
      const s = secenekler().find(x => String(x.id) === String(id));
      if (s) yaz(s);
      return !!s;
    },
    temizle() { input.value = ""; birak(); }
  };
}
/* Ürün listesini aramalı seçimin beklediği biçime çevir. */
function urunSecenekleri(urunListesi, stokMetni) {
  return urunListesi.map(u => ({
    id: u.id, etiket: u.ad + " (" + u.kod + ")", baslik: u.ad, alt: "Kod: " + u.kod,
    sag: stokMetni ? stokMetni(u) : "", alanlar: [u.kod, u.ad, u.barkod]
  }));
}
