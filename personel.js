"use strict";

/* Depo Personeli — Supabase bağlantılı sürüm.
   personel.html ile birlikte kullanılır; ortak.js önce yüklenmelidir.
   Stok ve hareketler yalnızca veritabanındaki yetkilendirilmiş RPC'lerden gelir. */
const SKT_UYARI_GUN = 2;
const P_TZ = "Europe/Istanbul";
const P_MAX_MIKTAR = 2147483647;
// Uygulamadan kaldırılan özelliklerin eski işlem kayıtları ekranda gösterilmez.
// Veritabanındaki denetim kayıtları silinmez.
const P_GIZLI_ISLEMLER = new Set(["password_reset", "lot_block", "lot_unblock"]);
const pKaydiGoster = h => !P_GIZLI_ISLEMLER.has(h.transaction_type);
let personelHazir = false;
let personelMesgul = false;
let veriGuncel = false;
let yenilemeSozu = null;


let urunler = [];
let depolar = [];
let stoklar = [];
let partiler = [];
let hareketler = [];
let transferTalepleri = [];
let aktifKullanici = "";
let aktifKullaniciId = null;
let stokUyarilari = {
  expired_count: 0,
  expiring_count: 0,
  critical_count: 0,
  expired_lots: [],
  expiring_lots: [],
  critical_products: []
};

/* Verileri birlikte yükle; eksik cevabı boş stok gibi göstermeyelim. */
async function gercekVerileriYukle() {
  if (yenilemeSozu) return yenilemeSozu;
  yenilemeSozu = (async () => {
    const [veri, gecmis, uyarilar] = await Promise.all([
      envanterGetir(), islemGecmisiGetir(500), stokUyarilariGetir()
    ]);
    if (!veri || !Array.isArray(veri.products) || !Array.isArray(veri.warehouses) ||
        !Array.isArray(veri.lots) || !Array.isArray(veri.stocks) ||
        !Array.isArray(gecmis?.transactions) ||
        !Array.isArray(uyarilar?.expired_lots) || !Array.isArray(uyarilar?.expiring_lots) ||
        !Array.isArray(uyarilar?.critical_products)) {
      throw new Error("Supabase veri biçimi beklenen yapıyla uyuşmuyor.");
    }
    urunler = veri.products;
    depolar = veri.warehouses.map(d => ({
      ...d,
      rafKayitlari: d.raflar || [],
      raflar: (d.raflar || []).map(r => r.kod)
    }));
    partiler = veri.lots;
    stoklar = veri.stocks.map(s => ({...s, miktar: Number(s.miktar)}));
    // RPC zaten rol filtresi uygular; ek olarak kendi kayıtlarımızı seçiyoruz.
    hareketler = gecmis.transactions
      .filter(h => String(h.user_id) === String(aktifKullaniciId) && pKaydiGoster(h))
      .sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
    transferTalepleri = hareketler.filter(h =>
      h.transaction_type === "transfer" &&
      ["pending","success","rejected","cancelled"].includes(h.status));
    stokUyarilari = uyarilar;
    veriGuncel = true;
  })();
  try { await yenilemeSozu; }
  catch (hata) { veriGuncel = false; throw hata; }
  finally { yenilemeSozu = null; }
}

function ekraniYenile() {
  formlariYenile();
  if (aktifSekme === "ana") anaCiz();
  if (aktifSekme === "gecmis") gecmisCiz();
  if (aktifSekme === "uyari") uyariSayfasiCiz();
}

async function veriyiYenile() {
  await gercekVerileriYukle();
  ekraniYenile();
}


/* ---------- Yardımcılar ---------- */
function el(etiket, sinif, metin) {
  const e = document.createElement(etiket);
  if (sinif) e.className = sinif;
  if (metin !== undefined) e.textContent = metin;
  return e;
}

function esit(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

function bugun() {
  // Tarayıcının yerel saatinden bağımsız, sunucuyla aynı İstanbul tarihi.
  const tarih = new Intl.DateTimeFormat("en-CA", {
    timeZone: P_TZ, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const parca = tur => Number(tarih.find(p => p.type === tur).value);
  return Date.UTC(parca("year"), parca("month") - 1, parca("day"));
}
function tarihCoz(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return NaN;
  const [y,m,g] = s.split("-").map(Number);
  const t = Date.UTC(y,m-1,g);
  const d = new Date(t);
  return d.getUTCFullYear() === y && d.getUTCMonth() === m-1 && d.getUTCDate() === g ? t : NaN;
}
function tarihYaz(s) {
  return Number.isFinite(tarihCoz(s)) ? s.split("-").reverse().join(".") : "Belirtilmemiş";
}
function kalanGun(skt) {
  return (tarihCoz(skt) - bugun()) / 86400000;
}
function sktDurum(skt) {
  const k = kalanGun(skt);
  if (!Number.isFinite(k)) return "belirsiz";
  return k < 0 ? "gecmis" : k <= SKT_UYARI_GUN ? "yaklasan" : "normal";
}
function zamanYaz(zaman) {
  return zaman ? new Date(zaman).toLocaleString("tr-TR", {timeZone:P_TZ}) : "-";
}

function urunBul(kod) {
  const k = String(kod).trim();
  return k ? urunler.find(u => esit(u.kod, k)) : undefined;
}
// Listeden seçilen ürün; seçim yoksa alana yazılan tam ürün kodu.
function alandakiUrun(id) {
  const secili = $(id).dataset.secili;
  return secili ? urunler.find(u => String(u.id) === secili) : urunBul($(id).value);
}
function miktarCoz(metin) {
  const t = String(metin).trim();
  const n = Number(t);
  if (!/^\d+$/.test(t) || !Number.isSafeInteger(n) || n <= 0 || n > P_MAX_MIKTAR) {
    return {hata: "Miktar için doğru karakter giriniz. Pozitif bir tam sayı olmalıdır."};
  }
  return {n};
}

function pMesaj(id, tur, metin) {
  const e = $(id);
  e.className = "mesaj " + tur;
  e.textContent = metin;
}
function konumBul(depo, raf) {
  const d = depolar.find(x => x.ad === depo);
  return {depo: d, raf: d?.rafKayitlari.find(r => r.kod === raf)};
}
function partiBul(urun, parti) {
  return partiler.find(p => String(p.product_id) === String(urun.id) && p.parti === parti);
}
function partiStoklari(urun, parti) {
  return stoklar.filter(s => esit(s.kod, urun.kod) && s.parti === parti && s.miktar > 0);
}

// İstemcide engellenen denemeler için isteğe bağlı ek RPC (personel_ek.sql).
// İşlem kaydı kullanıcı hesabını sunucudan alır; stoğu değiştirmez.
async function engelle(mesajId, mesaj, tur, bilgi = {}) {
  pMesaj(mesajId, "hata", mesaj);
  try {
    await rpcCagir("log_staff_attempt", {
      p_transaction_type: tur,
      p_message: mesaj,
      p_product_code: bilgi.kod || null,
      p_lot_number: bilgi.parti || null,
      p_quantity: bilgi.miktar || null
    });
    // Hata kaydı başarılıysa kendi geçmişimizi de hemen güncelle.
    const gecmis = await islemGecmisiGetir(500);
    if (Array.isArray(gecmis?.transactions)) {
      hareketler = gecmis.transactions.filter(h => String(h.user_id) === String(aktifKullaniciId) && pKaydiGoster(h))
        .sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
      if (aktifSekme === "ana") anaCiz();
      if (aktifSekme === "gecmis") gecmisCiz();
    }
  } catch (hata) {
    console.warn("Engellenen işlem kaydı alınamadı:", hata.message);
    pMesaj(mesajId, "hata", mesaj + " (Hata kaydı veritabanına yazılamadı.)");
  }
}

// Tek işlem sürerken ikinci bir stok işlemi başlatma.
// Sunucu cevabı belirsizse tekrar göndermeden önce geçmişi kontrol ettir.
async function formIslemi(e, formId, mesajId, metin, islem) {
  e.preventDefault();
  if (!personelHazir || personelMesgul) return;
  personelMesgul = true;
  const buton = $(formId).querySelector('button[type="submit"]');
  const eski = buton.textContent;
  const cikis = $("p-cikis");
  buton.disabled = true;
  cikis.disabled = true;
  buton.textContent = metin;
  pMesaj(mesajId, "", "");
  try {
    await islem();
  } catch (hata) {
    const mesaj = hata.message || "İşlem tamamlanamadı.";
    pMesaj(mesajId, "hata", mesaj +
      (hata.belirsiz ? " İşlemi tekrar göndermeden önce işlem geçmişini kontrol ediniz." : ""));
    if (hata.belirsiz) veriGuncel = false;
  } finally {
    buton.textContent = eski;
    buton.disabled = false;
    cikis.disabled = false;
    personelMesgul = false;
  }
}

async function yazmaRpc(ad, parametreler, mesajId, tur, bilgi) {
  // Supabase'in hata kodunu saklayarak kesin ret ile bağlantı belirsizliğini ayır.
  let cevap;
  try { cevap = await window.supabaseClient.rpc(ad, parametreler); }
  catch (hata) {
    const sorun = new Error(hata.message || "Supabase bağlantı hatası.");
    sorun.belirsiz = true;
    throw sorun;
  }
  const {data, error, status} = cevap;
  if (error || data?.success === false) {
    const mesaj = error?.message || data?.message || "İşlem reddedildi.";
    const kesinRet = data?.success === false ||
      (Number(status) >= 400 && Number(status) < 500 && ![408,429].includes(Number(status)));
    if (kesinRet) {
      await engelle(mesajId, mesaj, tur, bilgi);
      return null;
    }
    const sorun = new Error(mesaj);
    sorun.belirsiz = true;
    throw sorun;
  }
  if (data?.success !== true) {
    const sorun = new Error("İşlem sonucu doğrulanamadı.");
    sorun.belirsiz = true;
    throw sorun;
  }
  return data;
}

async function islemSonrasi(formId, mesajId, sonuc, varsayilan) {
  $(formId).reset();
  let mesaj = sonuc.message || varsayilan;
  let tur = "bilgi";
  if (sonuc.expiry_warning) {
    mesaj += " Uyarı: Partinin SKT'si yaklaşıyor.";
    tur = "uyari";
  }
  try { await veriyiYenile(); }
  catch (hata) {
    mesaj += " İşlem kaydedildi ancak ekran yenilenemedi; sayfayı yenileyiniz.";
    tur = "uyari";
  }
  pMesaj(mesajId, tur, mesaj);
}

/* ---------- Seçim kutularını doldurma ---------- */
function depoSelectDoldur(id) {
  const s = $(id);
  const onceki = s.value;
  s.replaceChildren(new Option(depolar.length ? "Depo seçiniz" : "Tanımlı depo yok", ""));
  depolar.forEach(d => s.appendChild(new Option(d.ad, d.ad)));
  if (depolar.some(d => d.ad === onceki)) s.value = onceki;
}

function rafDoldur(depoId, rafId) {
  const depo = depolar.find(d => d.ad === $(depoId).value);
  const s = $(rafId);
  const onceki = s.value;
  s.replaceChildren(new Option(depo ? "Raf seçiniz" : "Önce depo seçiniz", ""));
  if (depo) {
    depo.raflar.forEach(r => s.appendChild(new Option(r, r)));
    if (depo.raflar.includes(onceki)) s.value = onceki;
  }
}

function partiDoldur(kodId, partiId) {
  const urun = alandakiUrun(kodId);
  const s = $(partiId);
  const onceki = s.value;
  const girisMi = partiId === "g-parti";
  const secenekler = urun
    ? Array.from(new Set(partiler.filter(x => String(x.product_id) === String(urun.id)).map(x => x.parti)))
    : [];
  const ilk = !urun ? "Önce ürün seçiniz"
    : (secenekler.length ? "Parti seçiniz" : "Bu ürün için parti yok");
  s.replaceChildren(new Option(ilk, ""));
  secenekler.forEach(p => {
    const skt = partiBul(urun, p)?.skt;
    const adet = partiStoklari(urun, p).reduce((t, x) => t + x.miktar, 0);
    const gecmis = sktDurum(skt) === "gecmis";
    const o = new Option(p + " · " + adet + " " + urun.birim + " · SKT " + tarihYaz(skt) +
      (gecmis ? " (geçmiş)" : ""), p);
    // SKT'si geçmiş partiye yeni giriş yapılamaz.
    if (girisMi && gecmis) o.disabled = true;
    s.appendChild(o);
  });
  if (girisMi && urun) s.appendChild(new Option("+ Yeni parti ekle", YENI_PARTI));
  if ([...s.options].some(o => o.value === onceki && !o.disabled)) s.value = onceki;
}

/* ---------- Stok giriş: parti seçimi ve varsayılan SKT ---------- */
const YENI_PARTI = "__yeni__";
// Yeni parti için öneri: ürünün SKT'si en ileri olan kayıtlı partisi.
function onerilenSkt(urun) {
  return partiler.filter(p => String(p.product_id) === String(urun.id) &&
      ["normal", "yaklasan"].includes(sktDurum(p.skt)))
    .map(p => p.skt).sort().pop() || "";
}
function sktIpucu(metin, dikkat = false) {
  const n = $("g-skt-ipucu");
  n.className = "alan-ipucu" + (dikkat ? " dikkat" : "");
  n.textContent = metin;
}
function girisPartiDegisti() {
  const urun = alandakiUrun("g-kod");
  const secim = $("g-parti").value;
  $("g-parti-yeni-alan").hidden = secim !== YENI_PARTI;
  if (secim !== YENI_PARTI) $("g-parti-yeni").value = "";
  if (!urun) { $("g-skt").value = ""; sktIpucu(""); return; }
  const kayit = secim && secim !== YENI_PARTI ? partiBul(urun, secim) : null;
  if (kayit) {
    $("g-skt").value = kayit.skt || "";
    sktIpucu("Seçilen partinin kayıtlı tarihi dolduruldu.");
    return;
  }
  const oneri = onerilenSkt(urun);
  $("g-skt").value = oneri;
  sktIpucu(oneri
    ? "Bu ürünün son partisine göre önerildi. Ambalajdaki tarihle karşılaştırın, farklıysa düzeltin."
    : "Bu ürün için önerilecek tarih yok. Ambalajdaki tarihi girin.");
}
function girisUrunDegisti() {
  $("g-parti").value = "";
  partiDoldur("g-kod", "g-parti");
  const urun = alandakiUrun("g-kod");
  // Seçilebilecek kayıtlı parti yoksa doğrudan yeni parti alanını aç.
  if (urun && ![...$("g-parti").options].some(o => o.value && o.value !== YENI_PARTI && !o.disabled)) {
    $("g-parti").value = YENI_PARTI;
  }
  girisPartiDegisti();
}
// Kayıtlı bir partinin tarihi değiştirilirse bunun ayrı bir parti olduğunu göster.
function girisSktDegisti() {
  const urun = alandakiUrun("g-kod");
  const secim = $("g-parti").value;
  const kayit = urun && secim && secim !== YENI_PARTI ? partiBul(urun, secim) : null;
  if (!kayit) return sktIpucu("");
  if (kayit.skt === $("g-skt").value) return sktIpucu("Seçilen partinin kayıtlı tarihi.");
  sktIpucu("Parti " + kayit.parti + " sistemde " + tarihYaz(kayit.skt) +
    " tarihiyle kayıtlı. Ambalajdaki tarih farklıysa ürünü yeni parti olarak girin.", true);
  const b = el("button", "", "Bu tarihle yeni parti gir");
  b.type = "button";
  b.addEventListener("click", () => {
    const tarih = $("g-skt").value;
    $("g-parti").value = YENI_PARTI;
    girisPartiDegisti();
    $("g-skt").value = tarih;
    sktIpucu("");
    $("g-parti-yeni").focus();
  });
  $("g-skt-ipucu").appendChild(b);
}

function formlariYenile() {
  ["g-depo", "c-depo", "t-kaynak", "t-hedef"].forEach(id => depoSelectDoldur(id));
  rafDoldur("g-depo", "g-raf");
  rafDoldur("c-depo", "c-raf");
  partiDoldur("g-kod", "g-parti");
  $("g-parti-yeni-alan").hidden = $("g-parti").value !== YENI_PARTI;
  partiDoldur("c-kod", "c-parti");
  partiDoldur("t-kod", "t-parti");
  uyarilariCiz();
  transferListesiCiz();
}

/* ---------- Sekmeler ---------- */
let aktifSekme = "";
const sekmeYigini = [];   // geri tuşu için önceki sekmeler

function sekmeAc(ad, geriGidis) {
  if (!geriGidis && aktifSekme && aktifSekme !== ad) sekmeYigini.push(aktifSekme);
  aktifSekme = ad;
  $("p-geri").hidden = sekmeYigini.length === 0;
document.querySelectorAll(".sekme")
    .forEach(s => s.classList.toggle("aktif", s.id === "sekme-" + ad));
  document.querySelectorAll(".p-alt-nav button")
    .forEach(b => b.classList.toggle("aktif", (b.dataset.sekme || b.dataset.bolum) === ad));
  formlariYenile();
  if (ad === "ana") anaCiz();
  if (ad === "gecmis") gecmisCiz();
  if (ad === "uyari") uyariSayfasiCiz();
  if (ad !== "cikis") cikisOnayKapat();
  document.querySelector(".p-icerik").scrollTop = 0;
  if (personelHazir && !personelMesgul) {
    veriyiYenile().catch(hata => {
      console.warn("Veriler yenilenemedi:", hata.message);
      if (ad === "ana" && aktifSekme === "ana") $("ana-icerik").prepend(
        el("p", "mesaj uyari", "Güncel veriler alınamadı. Sayfayı yenileyiniz."));
    });
  }
}

document.querySelectorAll(".p-alt-nav button").forEach(b => {
  b.addEventListener("click", () => {
    const hedef = b.dataset.sekme || b.dataset.bolum;
    if (hedef) sekmeAc(hedef);
  });
});

$("g-depo").addEventListener("change", () => rafDoldur("g-depo", "g-raf"));
$("c-depo").addEventListener("change", () => rafDoldur("c-depo", "c-raf"));

// Üç formda da aynı ürün arama mantığı: kodun veya adın bir kısmı yeterli.
const stokluUrunler = () => urunSecenekleri(urunler, u =>
  stoklar.filter(s => esit(s.kod, u.kod)).reduce((t, s) => t + s.miktar, 0) + " " + u.birim);
const urunAlanlari = {};
[["g-kod", girisUrunDegisti],
 ["c-kod", () => { $("c-parti").value = ""; partiDoldur("c-kod", "c-parti"); cikisDegisti(); }],
 ["t-kod", () => { $("t-parti").value = ""; partiDoldur("t-kod", "t-parti"); }]].forEach(([id, secildi]) => {
  urunAlanlari[id] = aramaliSecim($(id), {
    secenekler: stokluUrunler, secildi, bosMetin: "Tanımlı ürün yok."
  });
});
$("g-parti").addEventListener("change", girisPartiDegisti);
$("g-skt").addEventListener("change", girisSktDegisti);

// Çıkış formunda bir bilgi değişirse önceki öneri ve onay geçersiz olur.
function cikisDegisti() {
  $("c-ipucu").replaceChildren();
  cikisOnayKapat();
}
["c-kod","c-parti","c-depo","c-raf","c-miktar","c-neden"].forEach(id => {
  $(id).addEventListener("input", cikisDegisti);
  $(id).addEventListener("change", cikisDegisti);
});

/* ---------- Uyarılar (SKT ve kritik stok) ---------- */
function uyarilariCiz() {

  const kutu = $("a-uyarilar");
  kutu.replaceChildren();

  const gecmis = Number(stokUyarilari.expired_count ?? stokUyarilari.expired_lots.length);
  const yaklasan = Number(stokUyarilari.expiring_count ?? stokUyarilari.expiring_lots.length);
  const kritik = Number(stokUyarilari.critical_count ?? stokUyarilari.critical_products.length);

  kutu.appendChild(
    rozet("SKT geçmiş: " + gecmis,
      gecmis > 0 ? "kirmizi" : "yesil")
  );

  kutu.appendChild(
    rozet("SKT yaklaşan: " + yaklasan,
      yaklasan > 0 ? "turuncu" : "yesil")
  );

  kutu.appendChild(
    rozet("Kritik stok: " + kritik,
      kritik > 0 ? "turuncu" : "yesil")
  );

}

/* ---------- ÜRÜN ARA ---------- */
function rozet(metin, renk) {
  return el("span", "rozet " + renk, metin);
}

function urunKartiCiz(u) {
  const kart = el("div", "kart");
  const birim = u.unit_name || urunBul(u.product_code)?.birim || "adet";
  kart.appendChild(el("h3", "", u.product_name));
  kart.appendChild(el("div", "soluk", "Kod: " + u.product_code + " · Birim: " + birim));
  if (u.barcode) kart.appendChild(el("div", "soluk", "Barkod: " + u.barcode));
  kart.appendChild(el("div", "toplam", "Toplam stok: " + u.total_stock + " " + birim));
  kart.appendChild(el("div", "soluk", "Kullanılabilir stok: " + u.available_stock + " " + birim));
  if (Number(u.min_stock) > 0 && Number(u.available_stock) <= Number(u.min_stock)) {
    kart.appendChild(el("div", "mesaj uyari", "Kritik stok seviyesi! (Seviye: " + u.min_stock + " " + birim + ")"));
  }
  const satirlar = (u.stock_details || []).filter(s => Number(s.quantity) > 0);
  if (!satirlar.length) kart.appendChild(el("div", "soluk", "Bu ürün için mevcut stok yok."));
  satirlar.forEach(s => {
    const satir = el("div", "satir");
    const sol = el("div");
    sol.appendChild(el("strong", "", "Parti " + s.lot_number));
    sol.appendChild(el("div", "soluk", s.warehouse_name + " / " + s.location_code));
    sol.appendChild(el("div", "soluk", "SKT: " + tarihYaz(s.expiry_date)));
    const sag = el("div", "sag");
    sag.appendChild(el("div", "", s.quantity + " " + birim));
    const durum = sktDurum(s.expiry_date);
    if (durum === "gecmis") sag.appendChild(rozet("SKT geçmiş", "kirmizi"));
    else if (durum === "yaklasan") {
      const k = kalanGun(s.expiry_date);
      sag.appendChild(rozet(k === 0 ? "SKT bugün" : "SKT " + k + " gün", "turuncu"));
    } else if (durum === "belirsiz") sag.appendChild(rozet("SKT belirtilmemiş", "turuncu"));
    satir.appendChild(sol);
    satir.appendChild(sag);
    kart.appendChild(satir);
  });
  return kart;
}

async function urunAyrintisi(aranan) {
  const {data: sonuc, error} = await window.supabaseClient.rpc("search_products", {p_search: aranan});
  if (error) throw new Error(error.message || "Ürün araması tamamlanamadı.");
  if (sonuc?.found === false) return [];
  if (sonuc?.success === false || !Array.isArray(sonuc?.products)) {
    throw new Error(sonuc?.message || "Arama sonucu alınamadı.");
  }
  return sonuc.products;
}

$("a-form").addEventListener("submit", e => formIslemi(e, "a-form", "a-mesaj", "Aranıyor...", async () => {
  const kutu = $("a-sonuc");
  kutu.replaceChildren();
  const q = $("a-q").value.trim();
  if (!q) return engelle("a-mesaj", "Lütfen zorunlu alanları doldurunuz.", "product_search");
  // Stok formlarıyla aynı eşleştirme: büyük/küçük harf ve İ/i farkı aranmaz, en yakın üstte.
  const aranan = aramaNormalize(q);
  const eslesen = urunler.map((u, sira) => ({u, sira, puan: aramaPuani([u.kod, u.ad, u.barkod], aranan)}))
    .filter(x => x.puan !== null)
    .sort((a, b) => a.puan - b.puan || a.sira - b.sira).map(x => x.u);
  // Güncel stok ayrıntısı, bulunan ürünlerin koduyla sunucudan alınır.
  const cevaplar = await Promise.all((eslesen.length ? eslesen.map(u => u.kod) : [q]).map(urunAyrintisi));
  const bulunan = eslesen.length
    ? eslesen.flatMap((u, i) => cevaplar[i].filter(x => esit(x.product_code, u.kod)))
    : cevaplar[0];
  if (!bulunan.length) {
    return engelle("a-mesaj", "Ürün bulunamadı. Ürün kodunu, adını veya barkodu kontrol ediniz.",
      "product_search", {kod: q});
  }
  bulunan.forEach(u => kutu.appendChild(urunKartiCiz(u)));
}));

/* ---------- STOK GİRİŞ ---------- */
$("g-form").addEventListener("submit", e => formIslemi(e, "g-form", "g-mesaj", "Kaydediliyor...", async () => {
  const kod = alandakiUrun("g-kod")?.kod || $("g-kod").value.trim();
  const parti = $("g-parti").value === YENI_PARTI ? $("g-parti-yeni").value.trim() : $("g-parti").value;
  const depo = $("g-depo").value;
  const raf = $("g-raf").value;
  const miktarMetin = $("g-miktar").value.trim();
  const skt = $("g-skt").value;
  const bilgi = {kod, parti};
  const ret = mesaj => engelle("g-mesaj", mesaj, "stock_in", bilgi);
  if (!kod) return ret("Lütfen zorunlu alanları doldurunuz.");
  await gercekVerileriYukle();
  const urun = urunBul(kod);
  if (!urun) return ret("Ürün bulunamadı. Listeden bir ürün seçiniz.");
  if (!parti || !depo || !raf || !miktarMetin || !skt) return ret("Lütfen zorunlu alanları doldurunuz.");
  const m = miktarCoz(miktarMetin);
  if (m.hata) return ret(m.hata);
  bilgi.miktar = m.n;
  const k = konumBul(depo, raf);
  if (!k.depo || !k.raf) return ret("Depo ve raf bilgileri uyuşmuyor.");
  if (!Number.isFinite(tarihCoz(skt))) return ret("Geçerli bir SKT giriniz.");
  if (sktDurum(skt) === "gecmis") return ret("SKT'si geçmiş ürünün girişi yapılamaz.");
  const mevcut = partiBul(urun, parti);
  if (mevcut && mevcut.skt !== skt) return ret("Bu parti için kayıtlı SKT " + tarihYaz(mevcut.skt) + ". Parti bilgilerini kontrol ediniz.");
  const sonuc = await yazmaRpc("stock_in", {
    p_product_code: urun.kod, p_lot_number: parti,
    p_warehouse_id: k.depo.id, p_location_id: k.raf.id,
    p_quantity: m.n, p_expiry_date: skt
  }, "g-mesaj", "stock_in", bilgi);
  if (sonuc) await islemSonrasi("g-form", "g-mesaj", sonuc, "Stok girişi başarıyla kaydedildi.");
}));

/* ---------- STOK ÇIKIŞ ---------- */
// Eksik miktar için aynı ürünün kullanılabilir diğer depo/partilerini öner.
// Öneri talep oluşturmaz; personel ayrıca onaylı transfer talebi gönderir.
function transferOner(urun, parti, hedef, eksik) {
  const kutu = $("c-ipucu");
  const gruplar = new Map();
  stoklar.filter(s => esit(s.kod, urun.kod) && s.depo !== hedef &&
      s.miktar > 0 && ["normal","yaklasan"].includes(sktDurum(s.skt)))
    .forEach(s => {
      const anahtar = JSON.stringify([s.depo,s.parti]);
      const onceki = gruplar.get(anahtar);
      if (onceki) onceki.miktar += s.miktar;
      else gruplar.set(anahtar, {...s});
    });
  const adaylar = [...gruplar.values()].sort((a,b) =>
    Number(b.parti === parti) - Number(a.parti === parti) ||
    a.skt.localeCompare(b.skt) || b.miktar - a.miktar);
  if (!adaylar.length) return;
  kutu.appendChild(el("p","mesaj uyari","Diğer depolarda kullanılabilir stok var. Transfer sorumlunun onayından sonra gerçekleşir."));
  adaylar.forEach(s => {
    const n = Math.min(eksik, s.miktar);
    const satir = el("div", "kart");
    satir.appendChild(el("p", "", s.depo + " · Parti " + s.parti + " · Mevcut: " + s.miktar + " " + urun.birim));
    if (s.miktar < eksik) satir.appendChild(el("p","soluk","Eksik miktarın tamamını karşılamıyor."));
    const b = el("button","btn-ikincil","Transfer talebi oluştur (" + n + " " + urun.birim + ")");
    b.type = "button";
    b.addEventListener("click", () => transferOnDoldur(urun.kod, s.parti, s.depo, hedef, n));
    satir.appendChild(b);
    kutu.appendChild(satir);
  });
}
$("c-form").addEventListener("submit", e => formIslemi(e, "c-form", "c-mesaj", "Kaydediliyor...", async () => {
  // Yazılan alanın değişiklik olayı şimdi işlensin; onay kutusu açıldıktan sonra gelirse onu kapatır.
  if ($("c-form").contains(document.activeElement)) document.activeElement.blur();
  cikisDegisti();
  const kod = alandakiUrun("c-kod")?.kod || $("c-kod").value.trim();
  const parti = $("c-parti").value;
  const depo = $("c-depo").value;
  const raf = $("c-raf").value;
  const miktarMetin = $("c-miktar").value.trim();
  const neden = $("c-neden").value;
  const bilgi = {kod, parti};
  const ret = mesaj => engelle("c-mesaj", mesaj, "stock_out", bilgi);
  if (!kod) return ret("Lütfen zorunlu alanları doldurunuz.");
  await gercekVerileriYukle();
  const urun = urunBul(kod);
  if (!urun) return ret("Ürün bulunamadı. Listeden bir ürün seçiniz.");
  if (!parti || !depo || !raf || !miktarMetin || !neden) return ret("Lütfen zorunlu alanları doldurunuz.");
  const m = miktarCoz(miktarMetin);
  if (m.hata) return ret(m.hata);
  bilgi.miktar = m.n;
  if (!["Satış/Sevkiyat","SKT/İmha","Hasar/Fire"].includes(neden)) return ret("Geçerli bir çıkış nedeni seçiniz.");
  const k = konumBul(depo, raf);
  const p = partiBul(urun, parti);
  if (!k.depo || !k.raf || !p) return ret("Depo, raf veya parti bilgisi geçersiz.");
  const stok = partiStoklari(urun, parti);
  const mevcut = stok.filter(s => s.depo === depo && s.raf === raf).reduce((t,s) => t+s.miktar,0);
  if (mevcut < m.n) {
    const dogru = stok.filter(s => s.depo === depo && s.raf !== raf).map(s => s.raf + " (" + s.miktar + ")");
    let mesaj = mevcut === 0
      ? "Seçilen depo/rafta bu parti bulunmuyor."
      : "Yetersiz stok! Mevcut: " + mevcut + " " + urun.birim + ".";
    mesaj += " Talep edilen: " + m.n + " " + urun.birim + ".";
    if (dogru.length) mesaj += " Bu depodaki diğer raflar: " + dogru.join(", ") + ".";
    await ret(mesaj);
    if (neden === "Satış/Sevkiyat") transferOner(urun, parti, depo, m.n - mevcut);
    return;
  }
  const durum = sktDurum(p.skt);
  if (durum === "belirsiz") return ret("Partinin SKT bilgisi eksik. Depo sorumlusuna başvurunuz.");
  if (durum === "gecmis" && neden !== "SKT/İmha") return ret("SKT'si geçmiş partinin satış/sevkiyat çıkışı yapılamaz.");
  // Kayıt, ekrandaki onay kutusunda "Onayla" seçilince gönderilir.
  cikisOnayAc({
    urun, bilgi, uyari: durum === "yaklasan" ? "Partinin SKT'si yaklaşıyor." : "",
    satirlar: [["Ürün", urun.ad], ["Parti", parti], ["Yer", depo + " / " + raf], ["Neden", neden],
      ["Çıkış miktarı", m.n + " " + urun.birim, true], ["Rafta kalacak", (mevcut - m.n) + " " + urun.birim]],
    parametreler: {
      p_product_code: urun.kod, p_lot_id: p.id, p_warehouse_id: k.depo.id,
      p_location_id: k.raf.id, p_quantity: m.n, p_reason: neden
    }
  });
}));

/* Ekran içi çıkış onayı */
function cikisOnayKapat() {
  // Kayıt gönderilirken onay kutusu açık kalır.
  if ($("c-onay").dataset.gonderiliyor) return;
  $("c-onay").hidden = true;
  $("c-onay").replaceChildren();
  $("c-form").querySelector('button[type="submit"]').hidden = false;
}
function cikisOnayAc(istek) {
  const kutu = $("c-onay");
  kutu.replaceChildren();
  const baslik = el("h3", "", "Çıkışı onaylıyor musunuz?");
  baslik.id = "c-onay-baslik";
  kutu.appendChild(baslik);
  istek.satirlar.forEach(([ad, deger, vurgu]) => {
    const s = el("div", "onay-satir" + (vurgu ? " vurgu" : ""));
    s.append(el("span", "", ad), el("b", "", deger));
    kutu.appendChild(s);
  });
  if (istek.uyari) kutu.appendChild(el("p", "mesaj uyari", istek.uyari));
  const dugmeler = el("div", "onay-dugmeler");
  const vazgec = el("button", "onay-hayir", "Vazgeç");
  const onayla = el("button", "onay-evet", "Onayla");
  vazgec.type = onayla.type = "button";
  vazgec.addEventListener("click", () => {
    if (personelMesgul) return;
    cikisOnayKapat();
    pMesaj("c-mesaj", "uyari", "Çıkış iptal edildi. Stok değişmedi.");
  });
  onayla.addEventListener("click", () => cikisiGonder(istek, onayla, vazgec));
  dugmeler.append(vazgec, onayla);
  kutu.appendChild(dugmeler);
  $("c-form").querySelector('button[type="submit"]').hidden = true;
  kutu.hidden = false;
  kutu.scrollIntoView({block: "center"});
  kutu.focus({preventScroll: true});
}
async function cikisiGonder(istek, onayla, vazgec) {
  if (!personelHazir || personelMesgul) return;
  const kutu = $("c-onay");
  kutu.dataset.gonderiliyor = "1";
  onayla.disabled = vazgec.disabled = true;
  onayla.textContent = "Kaydediliyor...";
  // Kayıt sürerken bilgiler değiştirilip ikinci bir istek hazırlanmasın.
  const alanlar = [...$("c-form").querySelectorAll("input, select")];
  alanlar.forEach(a => a.disabled = true);
  await formIslemi({preventDefault() {}}, "c-form", "c-mesaj", "Kaydediliyor...", async () => {
    try {
      const {urun, bilgi, parametreler} = istek;
      const sonuc = await yazmaRpc("stock_out", parametreler, "c-mesaj", "stock_out", bilgi);
      if (!sonuc) return;
      await islemSonrasi("c-form", "c-mesaj", sonuc, "Stok çıkışı başarıyla kaydedildi.");
      if (veriGuncel && stokUyarilari.critical_products.some(x => String(x.product_id) === String(urun.id))) {
        pMesaj("c-mesaj","uyari",$("c-mesaj").textContent + " Uyarı: Ürün kritik stok seviyesinde.");
      }
    } finally {
      alanlar.forEach(a => a.disabled = false);
      delete kutu.dataset.gonderiliyor;
      cikisOnayKapat();
    }
  });
  $("c-mesaj").scrollIntoView({block: "center"});
}

/* ---------- TRANSFER TALEBİ ---------- */
function transferOnDoldur(kod, parti, kaynak, hedef, miktar) {
  sekmeAc("transfer");
  urunAlanlari["t-kod"].ayarla(urunBul(kod)?.id);
  partiDoldur("t-kod", "t-parti");
  $("t-parti").value = parti;
  $("t-kaynak").value = kaynak;
  $("t-hedef").value = hedef;
  $("t-miktar").value = String(miktar);
  pMesaj("t-mesaj", "", "");
}
$("t-form").addEventListener("submit", e => formIslemi(e, "t-form", "t-mesaj", "Talep oluşturuluyor...", async () => {
  const kod = alandakiUrun("t-kod")?.kod || $("t-kod").value.trim();
  const parti = $("t-parti").value;
  const kaynak = $("t-kaynak").value;
  const hedef = $("t-hedef").value;
  const miktarMetin = $("t-miktar").value.trim();
  const bilgi = {kod, parti};
  const ret = mesaj => engelle("t-mesaj", mesaj, "transfer", bilgi);
  if (!kod) return ret("Lütfen zorunlu alanları doldurunuz.");
  await gercekVerileriYukle();
  const urun = urunBul(kod);
  if (!urun) return ret("Ürün bulunamadı. Listeden bir ürün seçiniz.");
  if (!parti || !kaynak || !hedef || !miktarMetin) return ret("Lütfen zorunlu alanları doldurunuz.");
  if (kaynak === hedef) return ret("Kaynak ve hedef depo aynı olamaz.");
  const m = miktarCoz(miktarMetin);
  if (m.hata) return ret(m.hata);
  bilgi.miktar = m.n;
  const kaynakDepo = depolar.find(d => d.ad === kaynak);
  const hedefDepo = depolar.find(d => d.ad === hedef);
  const p = partiBul(urun, parti);
  if (!kaynakDepo || !hedefDepo || !p) return ret("Depo veya parti bilgisi geçersiz.");
  if (!["normal","yaklasan"].includes(sktDurum(p.skt))) return ret("SKT'si geçmiş veya belirsiz parti transfer edilemez.");
  const mevcut = partiStoklari(urun, parti).filter(s => s.depo === kaynak).reduce((t,s) => t+s.miktar,0);
  if (mevcut < m.n) return ret("Kaynak depoda yetersiz stok. Mevcut: " + mevcut + " " + urun.birim + ".");
  const sonuc = await yazmaRpc("create_transfer_request", {
    p_product_code: urun.kod, p_lot_id: p.id,
    p_source_warehouse_id: kaynakDepo.id, p_target_warehouse_id: hedefDepo.id, p_quantity: m.n
  }, "t-mesaj", "transfer", bilgi);
  if (sonuc) await islemSonrasi("t-form", "t-mesaj", {...sonuc,
    message: "Transfer talebi oluşturuldu. Depo sorumlusunun onayı bekleniyor. Stok henüz değişmedi."
  }, "Transfer talebi oluşturuldu.");
}));



function transferListesiCiz() {

  const liste = $("t-liste");
  liste.replaceChildren();

  const talepler = transferTalepleri.slice(0, 10);

  if (!talepler.length) {
    liste.appendChild(
      el("p", "", "Henüz transfer talebi bulunmuyor.")
    );
    return;
  }

  talepler.forEach(t => {

    const kart = el("div", "kart");

    kart.appendChild(
      el("h3", "", t.product_name || "Ürün")
    );

    kart.appendChild(
      el("p", "", "Ürün kodu: " + t.product_code)
    );

    kart.appendChild(
      el("p", "", "Parti: " + t.lot_number)
    );

    kart.appendChild(
      el("p", "",
        t.source_warehouse + " → " +
        t.target_warehouse
      )
    );

    kart.appendChild(
      el("p", "",
        "Miktar: " + t.quantity + " " +
        (t.unit_name || "Adet")
      )
    );

    const durumlar = {
      pending: "Onay bekliyor",
      success: "Onaylandı",
      rejected: "Reddedildi",
      cancelled: "İptal edildi",
      failed: "Başarısız"
    };

    kart.appendChild(
      el("p", "",
        "Durum: " + (durumlar[t.status] || t.status)
      )
    );

    kart.appendChild(
      el("p", "",
        "Talep tarihi: " +
        zamanYaz(t.created_at)
      )
    );

    if (t.approved_by_name) {
      kart.appendChild(
        el("p", "",
          "Değerlendiren: " + t.approved_by_name
        )
      );
    }

    if (t.approval_note) kart.appendChild(el("p", "", "Değerlendirme notu: " + t.approval_note));
    liste.appendChild(kart);

  });

}

/* ---------- HAREKET GEÇMİŞİ (kayıtlar silinemez) ---------- */
function gecmisCiz() {

  const liste = $("h-hareketler");
  const engellenen = $("h-engellenen");

  liste.replaceChildren();
  engellenen.replaceChildren();

  const islemAdlari = {
    stock_in: "Stok giriş",
    stock_out: "Stok çıkış",
    transfer: "Transfer",
    adjustment: "Stok düzeltme",
    stock_count: "Stok sayımı",
    product_search: "Ürün arama",
    expiry_check: "SKT kontrolü"
  };

  const durumAdlari = {
    success: "Başarılı",
    pending: "Onay bekliyor",
    rejected: "Reddedildi",
    failed: "Başarısız",
    blocked: "Engellendi",
    warning: "Uyarı",
    cancelled: "İptal edildi"
  };

  function kartOlustur(h) {

    const kart = el("div", "kart");

    kart.appendChild(el("h3", "",
      islemAdlari[h.transaction_type] ||
      h.transaction_type
    ));

    kart.appendChild(el("p", "",
      "Ürün: " + (h.product_name || "-")
    ));

    kart.appendChild(el("p", "",
      "Ürün kodu: " + (h.product_code || "-")
    ));

    kart.appendChild(el("p", "",
      "Parti: " + (h.lot_number || "-")
    ));

    if (h.quantity != null) {
      kart.appendChild(el("p", "",
        "Miktar: " + h.quantity + " " +
        (h.unit_name || "Adet")
      ));
    }

    if (h.source_warehouse) {
      kart.appendChild(el("p", "",
        "Kaynak: " + h.source_warehouse +
        " / " + (h.source_location || "-")
      ));
    }

    if (h.target_warehouse) {
      kart.appendChild(el("p", "",
        "Hedef: " + h.target_warehouse +
        " / " + (h.target_location || "-")
      ));
    }

    kart.appendChild(el("p", "",
      "Durum: " + (durumAdlari[h.status] || h.status)
    ));

    kart.appendChild(el("p", "",
      "Tarih: " +
      zamanYaz(h.created_at)
    ));

    if (h.description) {
      kart.appendChild(el("p", "", h.description));
    }

    if (h.error_message) {
      kart.appendChild(el("p", "mesaj hata",
        h.error_message
      ));
    }

    return kart;

  }

  const normalIslemler = hareketler.filter(h =>
    !["failed", "blocked", "rejected"].includes(h.status)
  );

  const hataliIslemler = hareketler.filter(h =>
    ["failed", "blocked", "rejected"].includes(h.status)
  );

  normalIslemler.slice(0, 50).forEach(h => {
    liste.appendChild(kartOlustur(h));
  });

  hataliIslemler.slice(0, 50).forEach(h => {
    engellenen.appendChild(kartOlustur(h));
  });

  if (!normalIslemler.length) {
    liste.appendChild(el("p", "",
      "Henüz işlem kaydı bulunmuyor."
    ));
  }

  if (!hataliIslemler.length) {
    engellenen.appendChild(el("p", "",
      "Kayıtlı engellenen işlem bulunmuyor."
    ));
  }

}

/* ---------- ANA SAYFA: özet, hızlı işlemler, SKT ve kritik stok takibi ---------- */
function anaCiz() {
  const kutu = $("ana-icerik");
  kutu.replaceChildren();
  const dolu = stoklar.filter(s => s.miktar > 0);

  const sktli = [
    ...stokUyarilari.expired_lots,
    ...stokUyarilari.expiring_lots
  ].sort((a, b) =>
    String(a.expiry_date).localeCompare(String(b.expiry_date))
  );

  const kritikler = stokUyarilari.critical_products;

  const bugunTarih = new Date().toLocaleDateString("tr-TR", {
  timeZone: "Europe/Istanbul"
});

const bugunIslem = hareketler.filter(x =>
  String(x.user_id) === String(aktifKullaniciId) &&
  ["stock_in","stock_out","transfer"].includes(x.transaction_type) &&
  ["success","pending"].includes(x.status) &&
  new Date(x.created_at).toLocaleDateString("tr-TR", {
    timeZone: "Europe/Istanbul"
  }) === bugunTarih
).length;

  kutu.appendChild(el("h2", "", "Merhaba, " + aktifKullanici));
  kutu.appendChild(el("div", "soluk", bugunTarih));

  const izgara = el("div", "istatistik");
  [["Ürün çeşidi", urunler.length], ["Stoklu parti", new Set(dolu.map(s => String(s.lot_id ?? (s.kod + "/" + s.parti)))).size],
   ["SKT uyarısı", sktli.length, "skt", "sayac-turuncu"],
   ["Kritik stok", kritikler.length, "kritik", "sayac-kirmizi"]].forEach(([ad, sayi, hedef, renk]) => {
    const k = el(hedef ? "button" : "div", "istat" + (hedef ? " sayac" + (sayi ? " " + renk : "") : ""));
    k.appendChild(el("strong", "", String(sayi)));
    k.appendChild(el("span", "", ad));
    if (hedef) {
      k.type = "button";
      k.appendChild(el("span", "sayac-git", "Ürünleri gör ›"));
      k.addEventListener("click", () => uyarilaraGit(hedef));
    }
    izgara.appendChild(k);
  });
  kutu.appendChild(izgara);
  kutu.appendChild(el("div", "soluk", "Bugünkü işlemlerim: " + bugunIslem));

kutu.appendChild(el("h3", "", "Hızlı işlemler"));
  const hizli = el("div", "hizli");
  const hizliIkonlar = {
    // Stok giriş (aşağı ok + çizgi)
    giris: `<svg class="p-hizli-ikon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M4 20h16"></path></svg>`,
    // Stok çıkış (yukarı ok + çizgi)
    cikis: `<svg class="p-hizli-ikon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"></path><path d="m7 8 5-5 5 5"></path><path d="M4 20h16"></path></svg>`,
    // Transfer (çift yönlü ok)
    transfer: `<svg class="p-hizli-ikon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7h12l-3-3"></path><path d="M16 17H4l3 3"></path></svg>`,
    // Ürün ara (büyüteç)
    ara: `<svg class="p-hizli-ikon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path></svg>`
  };

  [
    ["Stok giriş", "giris"],
    ["Stok çıkış", "cikis"],
    ["Transfer", "transfer"],
    ["Ürün ara", "ara"]
  ].forEach(([ad, sekme]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-ikincil p-hizli-btn";
    b.innerHTML = `${hizliIkonlar[sekme]}<span>${ad}</span>`;
    b.addEventListener("click", () => sekmeAc(sekme));
    hizli.appendChild(b);
  });
  kutu.appendChild(hizli);

  // Son işlemler: yalnızca son 3 stok işlemi; tamamı geçmiş ekranında.
  const son = hareketler.filter(x => ORTAK_STOK_ISLEMLERI.has(x.transaction_type)).slice(0, 3);
  const islemler = panelOlustur(kutu, {baslik: "Son işlemler", simge: "liste"});
  if (!son.length) islemler.appendChild(el("p", "panel-bos", "Henüz işlem yok."));
  son.forEach(x => islemler.appendChild(sonIslemKarti(x)));
  panelTumuDugmesi(islemler, "Tümünü gör", () => sekmeAc("gecmis"));

  const sktPanel = panelOlustur(kutu, {
    baslik: "SKT takibi", simge: "saat", renk: sktli.length ? "turuncu" : "", sayi: sktli.length});
  if (!sktli.length) sktPanel.appendChild(el("p", "panel-bos", "SKT'si geçmiş veya yaklaşan parti yok."));
  sktli.slice(0, 3).forEach(s => sktPanel.appendChild(sktSatiri(s)));
  if (sktli.length > 3) panelTumuDugmesi(sktPanel, "Tümünü gör (" + sktli.length + ")", () => uyarilaraGit("skt"));

  const kritikPanel = panelOlustur(kutu, {
    baslik: "Kritik stoklar", simge: "uyari", renk: kritikler.length ? "kirmizi" : "", sayi: kritikler.length});
  if (!kritikler.length) kritikPanel.appendChild(el("p", "panel-bos", "Kritik seviyede ürün yok."));
  kritikler.slice(0, 3).forEach(u => kritikPanel.appendChild(kritikUrunKarti(u)));
  if (kritikler.length > 3) panelTumuDugmesi(kritikPanel, "Tümünü gör (" + kritikler.length + ")", () => uyarilaraGit("kritik"));
}

function sonIslemKarti(x) {
  const adlar = {stock_in: "Stok giriş", stock_out: "Stok çıkış", transfer: "Transfer",
    adjustment: "Stok düzeltme", stock_count: "Stok sayımı"};
  const durumlar = {success: x.transaction_type === "transfer" ? "Onaylandı" : "Başarılı",
    pending: "Onay bekliyor", rejected: "Reddedildi", failed: "Başarısız",
    blocked: "Engellendi", warning: "Uyarı", cancelled: "İptal edildi"};
  const konum = x.transaction_type === "transfer"
    ? (x.source_warehouse || "-") + " → " + (x.target_warehouse || "-")
    : [x.target_warehouse || x.source_warehouse, x.target_location || x.source_location].filter(Boolean).join(" / ");
  return islemKartiOlustur({
    tur: x.transaction_type, ad: adlar[x.transaction_type],
    urun: x.product_name || x.product_code || "",
    ekler: [[x.lot_number ? "Parti " + x.lot_number : "", konum].filter(Boolean).join(" · "), zamanYaz(x.created_at)],
    neden: ["failed", "blocked", "rejected"].includes(x.status) ? x.error_message || x.description : "",
    miktar: x.quantity, birim: x.unit_name, durum: x.status, durumAdi: durumlar[x.status] || x.status
  });
}

function sktSatiri(s) {
  const u = urunBul(s.product_code);
  const k = s.days_remaining;
  const satir = el("div", "satir");
  const sol = el("div");
  sol.appendChild(el("strong", "", s.product_name));
  sol.appendChild(el("div", "soluk", "Parti " + s.lot_number + " · SKT: " + tarihYaz(s.expiry_date)));
  const sag = el("div", "sag", s.quantity + " " + (u ? u.birim : ""));
  sag.appendChild(el("div", ""));
  sag.appendChild(k < 0 ? rozet("SKT geçmiş", "kirmizi")
    : rozet(k === 0 ? "SKT bugün" : "SKT " + k + " gün", "turuncu"));
  satir.append(sol, sag);
  return satir;
}

function kritikUrunKarti(u) {
  return kritikKartiOlustur({
    ad: u.product_name, kod: u.product_code, mevcut: u.available_stock, kritik: u.min_stock,
    birim: u.unit_name, konumlar: konumlariTopla(stoklar.filter(s => esit(s.kod, u.product_code)))
  });
}

/* ---------- STOK UYARILARI: genel ekrandaki sayaçlardan açılır ---------- */
let uyariTuru = "kritik";
function uyarilaraGit(tur) {
  uyariTuru = tur;
  sekmeAc("uyari");
}
function uyariSayfasiCiz() {
  const kutu = $("u-icerik");
  kutu.replaceChildren();
  const kritikler = stokUyarilari.critical_products;
  const sktli = [...stokUyarilari.expired_lots, ...stokUyarilari.expiring_lots]
    .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));
  const bolumler = {
    kritik() {
      const g = panelOlustur(kutu, {baslik: "Kritik stoklar", simge: "uyari",
        renk: kritikler.length ? "kirmizi" : "", sayi: kritikler.length});
      if (!kritikler.length) g.appendChild(el("p", "panel-bos", "Kritik seviyede ürün yok."));
      kritikler.forEach(u => g.appendChild(kritikUrunKarti(u)));
    },
    skt() {
      const g = panelOlustur(kutu, {baslik: "SKT takibi", simge: "saat",
        renk: sktli.length ? "turuncu" : "", sayi: sktli.length});
      if (!sktli.length) g.appendChild(el("p", "panel-bos", "SKT'si geçmiş veya yaklaşan parti yok."));
      sktli.forEach(s => g.appendChild(sktSatiri(s)));
    }
  };
  // Tıklanan uyarı türü üstte açılır.
  (uyariTuru === "skt" ? ["skt", "kritik"] : ["kritik", "skt"]).forEach(b => bolumler[b]());
}
/* ---------- Ekranı açma / güvenli çıkış ---------- */
function personelEkraniAc(kullanici) {
  aktifKullanici = kullanici.ad || "Kullanıcı";
  $("p-kullanici").textContent = "Kullanıcı: " + (kullanici.tamAd || aktifKullanici);
  ["a-form", "g-form", "c-form", "t-form"].forEach(id => $(id).reset());
  ["a-mesaj", "g-mesaj", "c-mesaj", "t-mesaj"].forEach(id => pMesaj(id, "", ""));
  $("a-sonuc").replaceChildren();
  $("c-ipucu").replaceChildren();
  sekmeYigini.length = 0;
  aktifSekme = "";
  sekmeAc("ana");
  ekranGoster($("personel-ekrani"));
}

$("p-cikis").addEventListener("click", async () => {
  if (!personelMesgul) await guvenliCikis();
});

/* ---------- Oturum kontrolü: giriş yapılmadan bu sayfa açılmaz ---------- */

(async function () {

  const ekran = $("personel-ekrani");
  ekran.style.visibility = "hidden";

  try {

    const kullanici =
      await oturumKontrol("warehouse_staff");

    if (!kullanici) return;

    aktifKullaniciId = kullanici.id;

    await gercekVerileriYukle();

    personelEkraniAc(kullanici);

    ekran.style.visibility = "visible";
    personelHazir = true;
    // Diğer kullanıcının transfer kararı ve stok değişikliği sayfa ziyaretinde / odakta güncellenir.
    window.addEventListener("focus", () => {
      if (personelHazir && !personelMesgul) veriyiYenile().catch(h => console.warn(h.message));
    });
    setInterval(() => {
      if (personelHazir && !personelMesgul && !document.hidden &&
          ["ana","gecmis","transfer","uyari"].includes(aktifSekme)) {
        veriyiYenile().catch(h => console.warn(h.message));
      }
    }, 30000);

    console.log("Supabase verileri yüklendi.");
    console.log("Ürün sayısı:", urunler.length);
    console.log("Depo sayısı:", depolar.length);
    console.log("Parti sayısı:", partiler.length);
    console.log("Stok kaydı:", stoklar.length);

  } catch (hata) {

    console.error(hata);
    alert("Veriler yüklenemedi: " + hata.message);
    location.replace("index.html");

  }

})();

/* ---------- Geri tuşu: bir önceki sekmeye döner ---------- */
$("p-geri").addEventListener("click", () => {
  const onceki = sekmeYigini.pop();
  if (onceki) sekmeAc(onceki, true);
});
