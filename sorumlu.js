"use strict";

/* Depo Sorumlusu — Supabase bağlantılı sürüm.
   HTML/CSS yapısı korunur. Tarayıcıda deneme stoğu veya hareket kaydı tutulmaz.
   Gereksinimler: supabase.js, ortak.js, sorumlu_ek.sql. */
const S = id => document.getElementById(id);
const S_TZ = "Europe/Istanbul";
const S_MAX = 2147483647;
// Kapsamdan çıkarılan özelliklerin eski kayıtları yalnızca ekranda gizlenir.
const S_GIZLI_ISLEMLER = new Set(["password_reset","lot_block","lot_unblock"]);
let aktifSorumlu = "";
let aktifSorumluId = null;
let aktifKayitFiltre = "tumu";
let aktifBolum = "genel";
let urunlerS = [], stoklarS = [], hareketlerS = [], transferS = [];
let uyarilarS = {expired_lots: [], expiring_lots: [], critical_products: []};
let hazirS = false, mesgulS = false, belirsizS = false, guncelS = false;
let yenileSozu = null;
let aramaZamani = null;
let sayimSecimi = null;
let sayimOnay = null;
let transferSecimi = null;
let transferBildirim = null;
let uyariMetni = "";

const para = n => Number(n ?? 0).toLocaleString("tr-TR");
const ayni = (a,b) => String(a ?? "") === String(b ?? "");
const araNormalize = x => String(x ?? "").toLocaleLowerCase("tr-TR");
const tarih = s => s ? new Date(s).toLocaleString("tr-TR", {timeZone: S_TZ}) : "-";
const tarihKisa = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s).split("-").reverse().join(".") : "Belirtilmemiş";
const islemAdlariS = {
  stock_in:"Stok giriş", stock_out:"Stok çıkış", transfer:"Transfer",
  stock_count:"Stok sayımı", adjustment:"Stok düzeltme",
  product_search:"Ürün arama", expiry_check:"SKT kontrolü",
  minimum_stock_check:"Kritik stok kontrolü", order:"Sipariş"
};
const durumAdlariS = {
  success:"Başarılı", pending:"Onay bekliyor", rejected:"Reddedildi",
  failed:"Başarısız", blocked:"Engellendi", warning:"Uyarı", cancelled:"İptal edildi",
  requested:"Talep oluşturuldu"
};

function elS(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
function ekleS(parent, tag, cls, text) {
  const node = elS(tag, cls, text); parent.appendChild(node); return node;
}
function kutu(parent) { return ekleS(parent, "div", "s-kart"); }
function bos(parent, msg) { ekleS(parent, "div", "s-bos", msg); }
function mesajS(metin, hata = false) {
  const node = S("d-mesaj");
  node.textContent = metin;
  node.style.color = hata ? "#b91c1c" : "#166534";
}
function gunFarki(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return null;
  const [y,m,g] = s.split("-").map(Number);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: S_TZ, year:"numeric", month:"2-digit", day:"2-digit"
  }).formatToParts(new Date());
  const t = type => Number(today.find(x => x.type === type).value);
  return Math.round((Date.UTC(y,m-1,g) - Date.UTC(t("year"),t("month")-1,t("day"))) / 86400000);
}
function uyariGoster(metin) {
  uyariMetni = metin || "";
  let node = S("s-canli-uyari");
  if (!node) {
    node = elS("div", "s-bos"); node.id = "s-canli-uyari";
    node.setAttribute("role", "status");
    S("s-ozet").after(node);
  }
  node.replaceChildren();
  node.hidden = !uyariMetni;
  if (uyariMetni) {
    ekleS(node, "div", "", uyariMetni);
    const b = ekleS(node, "button", "s-onay", "Verileri yenile"); b.type = "button";
    b.disabled = mesgulS;
    b.addEventListener("click", () => yenile().catch(() => {}));
  }
}

async function rpcS(ad, parametre = {}, yazma = false) {
  let cevap;
  try { cevap = await window.supabaseClient.rpc(ad, parametre); }
  catch (e) {
    const hata = new Error(e.message || "Supabase bağlantısı kurulamadı.");
    hata.belirsiz = yazma; throw hata;
  }
  const { data, error, status } = cevap;
  if (error || data?.success === false) {
    const hata = new Error(error?.message || data?.message || "İşlem tamamlanamadı.");
    hata.belirsiz = yazma && !(
      data?.success === false || ["40001","22023","42501","P0001","23514","23503","23505"].includes(error?.code) ||
      (Number(status) >= 400 && Number(status) < 500 && ![408,429].includes(Number(status)))
    );
    throw hata;
  }
  if (yazma && data?.success !== true) {
    const hata = new Error("Sunucu işlem sonucunu doğrulamadı.");
    hata.belirsiz = true; throw hata;
  }
  return data;
}

async function yenile() {
  if (!hazirS) return;
  if (yenileSozu) return yenileSozu;
  yenileSozu = (async () => {
    const [envanter, gecmis, uyarilar] = await Promise.all([
      rpcS("manager_app_inventory"), islemGecmisiGetir(500), stokUyarilariGetir()
    ]);
    if (!Array.isArray(envanter?.products) || !Array.isArray(envanter?.stocks) ||
        !Array.isArray(envanter?.pending_transfers) || !Array.isArray(gecmis?.transactions) ||
        !Array.isArray(uyarilar?.expired_lots) || !Array.isArray(uyarilar?.expiring_lots) ||
        !Array.isArray(uyarilar?.critical_products)) {
      throw new Error("Supabase yanıtı beklenen veri yapısında değil.");
    }
    // Tek bir tam veri yüklemesi başarılı olduktan sonra ekrandaki kayıtları değiştir.
    urunlerS = envanter.products;
    stoklarS = envanter.stocks.map(s => ({...s, miktar:Number(s.miktar)}));
    hareketlerS = gecmis.transactions.filter(h => !S_GIZLI_ISLEMLER.has(h.transaction_type)).sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
    const gecmisMap = new Map(hareketlerS.map(h => [String(h.id),h]));
    transferS = envanter.pending_transfers.map(t => {
      const eski = gecmisMap.get(String(t.id)) || {};
      const birlesik = {...eski,...t};
      // Eski history RPC varsa eksik depo adlarını ondan tamamla.
      for (const k of ["source_warehouse","target_warehouse","user_name","product_name","unit_name"]) {
        if (!birlesik[k] && eski[k]) birlesik[k] = eski[k];
      }
      return birlesik;
    });
    uyarilarS = uyarilar;
    guncelS = true;
    ozetCiz(); genelCiz(); stokCiz(); transferCiz(); hataCiz(); sktCiz();
    if (aktifBolum === "ara" || !S("s-ara-input").value.trim()) araCiz();
    uyariGoster(belirsizS ? "Önceki işlemin sonucu belirsiz. Geçmişi kontrol edip sayfayı yeniden açmadan işlem göndermeyiniz." : "");
  })().catch(hata => {
    guncelS = false;
    uyariGoster("Güncel veriler yüklenemedi: " + hata.message);
    butonlariGuncelle();
    throw hata;
  });
  try { return await yenileSozu; }
  finally { yenileSozu = null; }
}

function ozetCiz() {
  const p = S("s-ozet"); p.replaceChildren();
  panelKarsilamaEkle(p,aktifSorumlu,aktifBolum === "genel");
  const toplam = stoklarS.reduce((t,s) => t + s.miktar,0);
  const uyarilar = uyarilarS.critical_products.length + uyarilarS.expired_lots.length + uyarilarS.expiring_lots.length;
  [[urunlerS.length,"Tanımlı ürün"],[toplam,"Toplam stok miktarı"],
   [transferS.length,"Bekleyen transfer","transfer","sayac-turuncu","Onaya git ›"],
   [uyarilar,"Stok / SKT uyarısı","skt","sayac-kirmizi","Ürünleri gör ›"]].forEach(([n,ad,bolum,renk,git]) => {
    const d = ekleS(p,bolum ? "button" : "div","s-kpi" + (bolum ? " sayac" + (n ? " " + renk : "") : ""));
    ekleS(d,"b","",para(n)); ekleS(d,"span","",ad);
    if (bolum) {
      d.type = "button";
      ekleS(d,"span","sayac-git",git);
      d.addEventListener("click",() => bolumAc(bolum));
    }
  });
}

function rolGrubu(rol, id) {
  const r = araNormalize(rol);
  if (ayni(id, aktifSorumluId) || r === "warehouse_manager" || r.includes("sorumlu")) return "sorumlu";
  if (r === "warehouse_staff" || r.includes("personel")) return "personel";
  return "diger";
}
function rolAdi(grup) { return ({sorumlu:"Sorumlu",personel:"Personel",diger:"Diğer kullanıcı"})[grup] || "Diğer kullanıcı"; }
function konumS(h) {
  if (h.transaction_type === "transfer") {
    const a = [h.source_warehouse,h.source_location].filter(Boolean).join(" / ");
    const b = [h.target_warehouse,h.target_location].filter(Boolean).join(" / ");
    return (a || "-") + " → " + (b || "-");
  }
  return [h.target_warehouse || h.source_warehouse,h.target_location || h.source_location].filter(Boolean).join(" / ");
}
function kayitOlaylari() {
  const sonuc = [];
  hareketlerS.forEach(h => {
    const grup = rolGrubu(h.user_role,h.user_id);
    const karariVar = h.transaction_type === "transfer" && h.approved_by && h.approved_at &&
      ["success","rejected"].includes(h.status);
    const baslik = h.transaction_type === "transfer" && ["pending","success","rejected"].includes(h.status)
      ? "Transfer talebi" : (islemAdlariS[h.transaction_type] || h.transaction_type || "İşlem");
    sonuc.push({...h, grup, gorunenBaslik:baslik,
      gorunenDurum:karariVar ? "requested" : h.status, olayZamani:h.created_at});
    // Talep sahibi ile onaylayan ayrı kullanıcıdır. Tek transaction kaydını
    // geçmişte iki farklı olay olarak gösteririz; veritabanına ikinci kayıt eklemeyiz.
    if (karariVar) {
      sonuc.push({...h, user_id:h.approved_by, user_name:h.approved_by_name || "Depo sorumlusu",
        grup:"sorumlu", gorunenBaslik:h.status === "success" ? "Transfer onayı" : "Transfer reddi",
        gorunenDurum:h.status, olayZamani:h.approved_at, description:h.approval_note || h.description});
    }
  });
  return sonuc.sort((a,b) => new Date(b.olayZamani) - new Date(a.olayZamani));
}
/* Kayıtlar sayfası: işlemin neden yapılmadığını anlatan bilgi notu. */
function nedenNotu(metin) {
  const not = elS("div","neden-not");
  not.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
  ekleS(not,"span","",metin);
  return not;
}
function kayitKart(parent,h, compact=false) {
  const d = compact ? kutu(parent) : ekleS(parent,"div","s-satir");
  d.classList.add("kayit");
  const sol = compact ? d : ekleS(d,"div");
  if (!compact) { sol.style.flex = "1"; sol.style.minWidth = "0"; }
  const engellendi = ["failed","blocked","rejected"].includes(h.gorunenDurum);
  const durumAdi = durumAdlariS[h.gorunenDurum] || h.gorunenDurum;
  const ust = ekleS(sol,"div","kayit-ust");
  ekleS(ust,"strong","",h.gorunenBaslik + (h.product_code ? " · " + h.product_code : ""));
  if (engellendi) ekleS(ust,"span","rozet turuncu",durumAdi);
  ekleS(sol,"small","s-muted",rolAdi(h.grup) + " · " + (h.user_name || "Kullanıcı") + " · " + tarih(h.olayZamani));
  const ayrinti = [h.lot_number ? "Parti " + h.lot_number : "",konumS(h),
    h.quantity != null ? para(h.quantity) + " " + (h.unit_name || "") : "",
    engellendi ? "" : durumAdi].filter(Boolean);
  if (ayrinti.length) ekleS(sol,"small","s-muted",ayrinti.join(" · "));
  if (!compact && h.previous_quantity != null && h.new_quantity != null &&
      ["stock_count","adjustment","stock_in","stock_out"].includes(h.transaction_type)) {
    ekleS(sol,"small","s-muted","Önceki: " + para(h.previous_quantity) + " · Yeni: " + para(h.new_quantity));
  }
  const hataNedeni = h.error_message || (engellendi ? h.description : "");
  if (hataNedeni) sol.appendChild(nedenNotu(hataNedeni));
  else if (h.description && !compact) ekleS(sol,"small","s-muted",h.description);
}
function genelCiz() {
  const p = S("s-genel"); p.replaceChildren();
  const ozet = kutu(p);
  ekleS(ozet,"strong","","Kontrol özeti");
  ekleS(ozet,"p","s-muted",transferS.length + " transfer talebi onay bekliyor. " +
    stoklarS.length + " stok/parti kaydı ve " + hareketlerS.length + " son işlem/denetim kaydı görüntüleniyor.");
  const olaylar = kayitOlaylari().filter(h => ORTAK_STOK_ISLEMLERI.has(h.transaction_type));
  const govde = panelOlustur(p,{baslik:"Son işlemler",simge:"liste"});
  [["Depo sorumlusu", olaylar.filter(h => ayni(h.user_id,aktifSorumluId))],
   ["Depo personeli", olaylar.filter(h => h.grup === "personel")]].forEach(([kim,liste]) => {
    ekleS(govde,"p","panel-alt-baslik",kim);
    if (!liste.length) ekleS(govde,"p","panel-bos","Henüz işlem kaydı bulunmuyor.");
    liste.slice(0,3).forEach(h => govde.appendChild(sonIslemKartiS(h)));
  });
  panelTumuDugmesi(govde,"Tüm kayıtları gör",() => bolumAc("hata"));
}
function sonIslemKartiS(h) {
  const hatali = ["failed","blocked","rejected"].includes(h.gorunenDurum);
  // Personelin kartında talebin son durumu görünür (onaylandı / reddedildi).
  const durum = h.gorunenDurum === "requested" ? h.status : h.gorunenDurum;
  const transferMi = h.transaction_type === "transfer";
  return islemKartiOlustur({
    tur:h.transaction_type, ad:h.gorunenBaslik, urun:h.product_name || h.product_code || "",
    ekler:[[h.lot_number ? "Parti " + h.lot_number : "",konumS(h)].filter(Boolean).join(" · "),
      (h.grup === "personel" ? (h.user_name || "Personel") + " · " : "") + tarih(h.olayZamani)],
    neden:hatali ? h.error_message || h.description : "",
    miktar:h.quantity, birim:h.unit_name, durum,
    durumAdi:transferMi && durum === "success" ? "Onaylandı" : durumAdlariS[durum] || durum
  });
}

function urunKart(parent,u,detaylar) {
  const d = kutu(parent), flex = ekleS(d,"div");
  flex.style.display = "flex"; flex.style.justifyContent = "space-between";
  flex.style.alignItems = "flex-start"; flex.style.gap = "12px";
  const sol = ekleS(flex,"div");
  ekleS(sol,"strong","",u.ad + " (" + u.kod + ")");
  ekleS(sol,"small","s-muted","Kategori: " + (u.kategori || "-") + " · Kritik seviye: " + para(u.kritik) + " " + (u.birim || ""));
  if (u.barkod) ekleS(sol,"small","s-muted","Barkod: " + u.barkod);
  ekleS(sol,"small","s-muted","Kullanılabilir stok: " + para(u.kullanilabilir) + " " + (u.birim || ""));
  if (Number(u.kritik)>0 && Number(u.kullanilabilir)<=Number(u.kritik)) {
    const n = ekleS(sol,"small","","Kritik stok seviyesi"); n.style.color="#b45309";
  }
  const sag = ekleS(flex,"b","",para(u.toplam) + " " + (u.birim || ""));
  sag.title = "Toplam fiziksel stok";
  const satirlar = detaylar.filter(s => Number(s.miktar)>0);
  if (!satirlar.length) ekleS(sol,"small","s-muted","Bu ürün için mevcut stok yok.");
  satirlar.forEach(s => {
    const gun = gunFarki(s.skt);
    const durum = gun === null ? " · SKT belirtilmemiş" : gun < 0 ? " · SKT geçmiş" :
      gun <= 2 ? " · SKT yaklaşıyor" : "";
    ekleS(sol,"small","s-muted","Parti " + (s.parti || "-") + " · " + (s.depo || "-") + " / " +
      (s.raf || "-") + " · " + para(s.miktar) + " " + (u.birim || "") + " · SKT: " + tarihKisa(s.skt) + durum);
  });
}
function araCiz() {
  const p = S("s-ara-sonuc");
  const q = S("s-ara-input").value.trim();
  p.replaceChildren();
  if (!guncelS) { bos(p,"Güncel ürün verileri henüz alınamadı."); return; }
  if (!urunlerS.length) { bos(p,"Tanımlı ürün bulunmuyor."); return; }
  // Stok/Sayım ekranıyla aynı arama: büyük/küçük harf ve İ/i farkı aranmaz, en yakın üstte.
  const aranan = aramaNormalize(q);
  const sonuc = urunlerS.map((u,sira) => ({u,sira,puan:aramaPuani([u.kod,u.ad,u.barkod],aranan)}))
    .filter(x => x.puan !== null)
    .sort((x,y) => x.puan - y.puan || x.sira - y.sira);
  if (!sonuc.length) { bos(p,"Ürün bulunamadı. Ürün kodunu, adını veya barkodu kontrol ediniz."); return; }
  sonuc.forEach(({u}) => urunKart(p,u,stoklarS.filter(s => ayni(s.product_id,u.id))));
}
function aramaPlanla() {
  clearTimeout(aramaZamani);
  aramaZamani = setTimeout(araCiz,150);
}

function stokCiz() {
  const p = S("s-stok"); p.replaceChildren();
  const onceki = S("d-stok").value;
  if (!stoklarS.length) bos(p,"Stok kaydı bulunmuyor.");
  for (const s of stoklarS) {
    const row = ekleS(p,"div","s-satir");
    const sol = ekleS(row,"div");
    ekleS(sol,"strong","",s.ad || s.kod);
    ekleS(sol,"small","",s.kod + " · Parti " + (s.parti || "-") + " · " + s.depo + "/" + s.raf);
    ekleS(sol,"small","","SKT: " + tarihKisa(s.skt));
    ekleS(row,"b","",para(s.miktar) + " " + (s.birim || ""));
  }
  const secili = stoklarS.find(s => ayni(s.id,onceki));
  if (secili && sayimSecimi && ayni(sayimSecimi.id,secili.id)) {
    if (sayimSecimi.miktar !== secili.miktar) {
      stokAlani.temizle();
      mesajS("Stok miktarı değişti. Kaydı yeniden seçip güncel miktarı sayınız.",true);
    }
  } else if (sayimSecimi) {
    stokAlani.temizle();
  }
  butonlariGuncelle();
}
// Ürün adı, kodu, parti veya depo yazıldıkça benzeyen kayıtlar öne çıkar.
const stokAlani = aramaliSecim(S("d-stok-ara"),{
  bosMetin:"Stok kaydı yok.",
  secenekler:() => stoklarS.map(s => ({
    id:s.id, etiket:(s.ad || s.kod) + " · " + (s.parti || "-") + " · " + s.depo + "/" + s.raf,
    baslik:s.ad || s.kod, alt:s.kod + " · Parti " + (s.parti || "-") + " · " + s.depo + "/" + s.raf,
    sag:para(s.miktar) + " " + (s.birim || ""), alanlar:[s.kod,s.ad,s.parti,s.depo,s.raf], kapali:!s.lot_id
  })),
  secildi:id => { S("d-stok").value = id; secimDegisti(); }
});
function secimDegisti() {
  sayimOnay=null; sayimPanelCiz();
  const s = stoklarS.find(x => ayni(x.id,S("d-stok").value));
  sayimSecimi = s ? {id:s.id,miktar:s.miktar} : null;
  S("d-miktar").value = "";
  mesajS(s ? "Mevcut stok: " + para(s.miktar) + " " + (s.birim || "") : "");
  butonlariGuncelle();
}

// Tarayıcı pencereleri yerine uygulamanın kendi kartları içinde onay ve sonuç.
function uygulamaMesaji(parent, metin, tur="bilgi") {
  const n=ekleS(parent,"div","",metin);
  n.setAttribute("role",tur==="hata"?"alert":"status");
  n.style.padding="11px 12px";
  n.style.margin="10px 0";
  n.style.borderRadius="12px";
  n.style.fontSize="13px";
  n.style.lineHeight="1.5";
  n.style.fontWeight="600";
  n.style.border="1px solid "+(tur==="basari"?"#a7d8b7":tur==="hata"?"#f0b9bf":"#e7c2cb");
  n.style.background=tur==="basari"?"#f0faf3":tur==="hata"?"#fff1f2":"#fdf0f3";
  n.style.color=tur==="basari"?"#166534":tur==="hata"?"#991b1b":"#4a1026";
  return n;
}
function kararButonu(parent, ad, cls, fn) {
  const b=ekleS(parent,"button",cls,ad);
  b.type="button";
  b.dataset.transferKarar="1";
  b.disabled=mesgulS || belirsizS || !guncelS;
  b.addEventListener("click",fn);
  return b;
}
function transferSec(id,karar) {
  if (mesgulS || belirsizS || !guncelS ||
      !transferS.some(t=>ayni(t.id,id)&&t.status==="pending")) return;
  transferSecimi={id,karar,not:"",hata:""};
  transferBildirim=null;
  transferCiz();
}
function transferVazgec() {
  if (mesgulS) return;
  transferSecimi=null;
  transferCiz();
}
function transferCiz() {
  const p=S("s-transfer"); p.replaceChildren();
  if (transferSecimi && !transferS.some(t=>ayni(t.id,transferSecimi.id))) {
    transferSecimi=null;
    if (!transferBildirim) transferBildirim={tur:"bilgi",metin:"Talebin durumu değişti. Liste güncellendi."};
  }
  if (transferBildirim) uygulamaMesaji(p,transferBildirim.metin,transferBildirim.tur);
  if (!transferS.length) { bos(p,"Onay bekleyen transfer talebi yok."); return; }
  for (const t of transferS) {
    const d=kutu(p);
    ekleS(d,"strong","",(t.product_name || t.product_code || "Ürün")+" · "+para(t.quantity)+" "+(t.unit_name || ""));
    ekleS(d,"small","s-muted",(t.product_code || "-")+" / Parti "+(t.lot_number || "-"));
    ekleS(d,"small","s-muted",(t.source_warehouse || "-")+" → "+(t.target_warehouse || "-")+" · Talep eden: "+(t.user_name || "Kullanıcı"));
    ekleS(d,"small","s-muted",tarih(t.created_at));
    const secim=transferSecimi && ayni(transferSecimi.id,t.id) ? transferSecimi : null;
    if (!secim) {
      const actions=ekleS(d,"div","s-actions");
      kararButonu(actions,"Onayla","s-onay",()=>transferSec(t.id,"approve"));
      kararButonu(actions,"Reddet","s-red",()=>transferSec(t.id,"reject"));
      continue;
    }
    const onay=secim.karar==="approve";
    const panel=ekleS(d,"div","");
    panel.style.borderTop="1px solid #e7c2cb";
    panel.style.marginTop="12px";
    panel.style.paddingTop="10px";
    ekleS(panel,"strong","",onay?"Transferi onayla":"Transferi reddet");
    ekleS(panel,"small","s-muted",onay?"Onaylandığında stoklar güncellenecektir.":"Reddetme nedenini yazınız. Stok miktarları değişmez.");
    if (!onay) {
      const neden=ekleS(panel,"textarea","");
      neden.value=secim.not;
      neden.placeholder="Reddetme nedeni";
      neden.setAttribute("aria-label","Reddetme nedeni");
      neden.maxLength=500; neden.rows=3;
      neden.style.width="100%"; neden.style.boxSizing="border-box";
      neden.style.border="1px solid #d8c7cf"; neden.style.borderRadius="10px";
      neden.style.padding="10px"; neden.style.marginTop="8px";
      neden.style.font="inherit"; neden.style.resize="vertical";
      neden.disabled=mesgulS || belirsizS || !guncelS;
      neden.addEventListener("input",()=>{secim.not=neden.value;});
    }
    if (secim.hata) uygulamaMesaji(panel,secim.hata,"hata");
    const actions=ekleS(panel,"div","s-actions");
    kararButonu(actions,mesgulS?"Kaydediliyor...":onay?"Transferi onayla":"Reddi kaydet","s-onay",
      ()=>transferKarar(t.id,secim.karar,secim.not));
    kararButonu(actions,"Vazgeç","s-red",transferVazgec);
  }
}
function butonlariGuncelle() {
  const b = S("duzelt-form").querySelector('button[type="submit"]');
  b.disabled = mesgulS || belirsizS || !guncelS || !!sayimOnay || !stoklarS.some(s=>s.lot_id);
  S("s-cikis").disabled = mesgulS;
  document.querySelectorAll("[data-transfer-karar],[data-sayim-karar]").forEach(x => x.disabled = mesgulS || belirsizS || !guncelS);
}
function yazmaBaslat() {
  if (!hazirS || mesgulS || belirsizS || !guncelS) return false;
  mesgulS = true; butonlariGuncelle(); return true;
}
function yazmaBitir() { mesgulS = false; butonlariGuncelle(); }
function yazmaHatasi(e) {
  if (e.belirsiz) {
    belirsizS = true;
    uyariGoster("İşlemin sonucu doğrulanamadı. Tekrar göndermeden önce Supabase kayıtlarını kontrol edip sayfayı yeniden açınız.");
  }
  return e.message + (e.belirsiz ? " İşlemi tekrar göndermeyiniz." : "");
}

async function transferKarar(id,karar,retNedeni="") {
  const t=transferS.find(x=>ayni(x.id,id)&&x.status==="pending");
  if (!t || mesgulS || belirsizS || !guncelS) return;
  const not=karar==="approve"?"Depo sorumlusu onayladı.":String(retNedeni).trim();
  if (karar==="reject" && (!not || not.length>500)) {
    if (transferSecimi) transferSecimi.hata="Lütfen 1–500 karakterlik reddetme nedeni giriniz.";
    transferCiz(); return;
  }
  if (!["approve","reject"].includes(karar) || !yazmaBaslat()) return;
  transferBildirim=null;
  if (transferSecimi) transferSecimi.hata="";
  transferCiz();
  try {
    if (yenileSozu) await yenileSozu;
    const sonuc=await rpcS("manager_app_transfer_decision",{
      p_transaction_id:t.id,p_action:karar,p_note:not
    },true);
    transferSecimi=null;
    const urunAdi=t.product_name || t.product_code || "Ürün";
    transferBildirim={tur:"basari",metin:(karar==="approve"?"Transfer başarıyla tamamlandı. ":"Transfer reddedildi. ")+
      urunAdi+" · "+para(t.quantity)+" "+(t.unit_name || "")};
    // Başarı doğrulandıktan sonra aynı talebi tekrar göndermeyi önle.
    transferS=transferS.filter(x=>!ayni(x.id,t.id));
    ozetCiz(); transferCiz();
    try { await yenile(); }
    catch(e) {
      transferBildirim={tur:"bilgi",metin:"Karar kaydedildi ancak güncel stoklar alınamadı. Verileri yenileyiniz."};
      transferCiz();
    }
  } catch(e) {
    transferBildirim={tur:"hata",metin:yazmaHatasi(e)};
    if (!e.belirsiz) await yenile().catch(()=>{});
  } finally {
    yazmaBitir();
    transferCiz();
  }
}

function hataCiz() {
  const p = S("s-hata"); p.replaceChildren();
  const olaylar = kayitOlaylari().filter(h => aktifKayitFiltre === "tumu" || h.grup === aktifKayitFiltre);
  const engellenen = olaylar.filter(h => ["failed","blocked","rejected"].includes(h.gorunenDurum));
  const normal = olaylar.filter(h => !["failed","blocked","rejected"].includes(h.gorunenDurum));
  ekleS(p,"h3","","Engellenen / reddedilen işlemler");
  if (!engellenen.length) bos(p,"Seçili filtreye uygun engellenen işlem bulunmuyor.");
  else engellenen.forEach(h=>kayitKart(p,h));
  ekleS(p,"h3","","Diğer işlem kayıtları");
  if (!normal.length) bos(p,"Seçili filtreye uygun işlem kaydı bulunmuyor.");
  else normal.forEach(h=>kayitKart(p,h));
}
function sktCiz() {
  const p = S("s-skt"); p.replaceChildren();
  const kritik = uyarilarS.critical_products;
  const skt = [...uyarilarS.expired_lots,...uyarilarS.expiring_lots]
    .sort((a,b)=>String(a.expiry_date).localeCompare(String(b.expiry_date)));
  const kritikPanel = panelOlustur(p,{baslik:"Kritik stoklar",simge:"uyari",
    renk:kritik.length ? "kirmizi" : "",sayi:kritik.length});
  if (!kritik.length) ekleS(kritikPanel,"p","panel-bos","Kritik stok uyarısı bulunmuyor.");
  kritik.forEach(u=>kritikPanel.appendChild(kritikKartiOlustur({
    ad:u.product_name,kod:u.product_code,mevcut:u.available_stock,kritik:u.min_stock,birim:u.unit_name,
    konumlar:konumlariTopla(stoklarS.filter(s=>ayni(s.product_id,u.product_id)))
  })));
  const sktPanel = panelOlustur(p,{baslik:"SKT uyarıları",simge:"saat",
    renk:skt.length ? "turuncu" : "",sayi:skt.length});
  if (!skt.length) ekleS(sktPanel,"p","panel-bos","SKT'si geçmiş veya 2 gün içinde dolacak parti yok.");
  skt.forEach(s=>{
    const d=kutu(sktPanel), g=Number(s.days_remaining ?? gunFarki(s.expiry_date));
    ekleS(d,"strong","",(g<0 ? "SKT geçmiş" : g===0 ? "SKT bugün" : "SKT yaklaşıyor") + " · " + s.product_name);
    const u=urunlerS.find(x=>ayni(x.id,s.product_id));
    ekleS(d,"small","s-muted","Parti " + s.lot_number + " · " + para(s.quantity) + " " + (u?.birim || "") +
      " · SKT: " + tarihKisa(s.expiry_date) + " (" + (g<0 ? Math.abs(g)+" gün geçmiş" : g+" gün kaldı") + ")");
    stoklarS.filter(x=>ayni(x.lot_id,s.lot_id)&&x.miktar>0).forEach(x=>
      ekleS(d,"small","s-muted",x.depo+" / "+x.raf+" · "+para(x.miktar)+" "+(x.birim || "")));
  });
}

function sayimPanelCiz() {
  const form=S("duzelt-form");
  let panel=S("s-sayim-onay");
  if (!panel) {
    panel=elS("div",""); panel.id="s-sayim-onay";
    panel.setAttribute("role","group");
    panel.setAttribute("aria-label","Sayım onayı");
    form.insertBefore(panel,S("d-mesaj"));
  }
  panel.replaceChildren(); panel.hidden=!sayimOnay;
  if (!sayimOnay) return;
  const o=sayimOnay;
  uygulamaMesaji(panel,"Sayım sonucu: "+para(o.eski)+" → "+para(o.yeni)+" "+(o.birim || "")+
    ". Bu miktarı kaydetmek istiyor musunuz?","bilgi");
  const actions=ekleS(panel,"div","s-actions");
  [["Kaydet","s-onay",sayimiKaydet],["Vazgeç","s-red",()=>{
    if (mesgulS) return; sayimOnay=null; sayimPanelCiz(); butonlariGuncelle();
  }]].forEach(([ad,cls,fn])=>{
    const b=ekleS(actions,"button",cls,ad); b.type="button"; b.dataset.sayimKarar="1";
    b.disabled=mesgulS || belirsizS || !guncelS; b.addEventListener("click",fn);
  });
}
S("duzelt-form").addEventListener("submit",e=>{
  e.preventDefault();
  if (!hazirS || mesgulS || belirsizS || !guncelS || sayimOnay) return;
  const s=stoklarS.find(x=>ayni(x.id,S("d-stok").value));
  const metin=S("d-miktar").value.trim(), yeni=Number(metin), neden=secilenNeden();
  if (!s || !sayimSecimi || !ayni(s.id,sayimSecimi.id) || !neden) {
    mesajS("Lütfen zorunlu alanları doldurunuz.",true); return;
  }
  if (!/^\d+$/.test(metin) || !Number.isSafeInteger(yeni) || yeni<0 || yeni>S_MAX) {
    mesajS("Yeni miktar sıfır veya pozitif tam sayı olmalıdır.",true); return;
  }
  if (neden.length>500) { mesajS("Düzeltme nedeni en fazla 500 karakter olabilir.",true); return; }
  sayimOnay={id:s.id,eski:sayimSecimi.miktar,yeni,neden,birim:s.birim};
  mesajS(""); sayimPanelCiz(); butonlariGuncelle();
  S("s-sayim-onay").scrollIntoView({block:"center"});
});
function secilenNeden() { return S("d-neden").querySelector("input:checked")?.value || ""; }
async function sayimiKaydet() {
  const o=sayimOnay;
  if (!o || !yazmaBaslat()) return;
  const b=S("duzelt-form").querySelector('button[type="submit"]'), eski=b.textContent;
  b.textContent="Kaydediliyor...";
  try {
    if (yenileSozu) await yenileSozu;
    if (!sayimSecimi || !ayni(sayimSecimi.id,o.id) || sayimSecimi.miktar!==o.eski || sayimOnay!==o) {
      mesajS("Stok arada değişti. Kaydı yeniden seçiniz.",true); return;
    }
    const sonuc=await rpcS("manager_app_adjust_stock",{
      p_stock_id:o.id,p_expected_quantity:o.eski,p_new_quantity:o.yeni,p_reason:o.neden
    },true);
    S("duzelt-form").reset(); sayimSecimi=null;
    try { await yenile(); mesajS(sonuc.message || "Stok/sayım kaydedildi."); }
    catch(err) { mesajS("İşlem kaydedildi ancak ekran yenilenemedi. Sayfayı yenileyiniz.",true); }
  } catch(err) {
    const m=yazmaHatasi(err);
    if (!err.belirsiz) await yenile().catch(()=>{});
    mesajS(m,true);
  } finally {
    sayimOnay=null; sayimPanelCiz(); b.textContent=eski; yazmaBitir();
  }
}
["d-miktar","d-neden"].forEach(id=>S(id).addEventListener("input",()=>{
  if (sayimOnay && !mesgulS) {sayimOnay=null; sayimPanelCiz(); butonlariGuncelle();}
}));
S("s-ara-input").addEventListener("input",aramaPlanla);
S("s-ara-temizle").addEventListener("click",()=>{
  clearTimeout(aramaZamani); S("s-ara-input").value=""; araCiz();
});

document.addEventListener("click",e=>{
  const btn=e.target.closest("[data-kayit-filtre]");
  if (!btn) return;
  aktifKayitFiltre=btn.dataset.kayitFiltre || "tumu";
  document.querySelectorAll("[data-kayit-filtre]").forEach(x=>x.classList.toggle("aktif",x===btn));
  hataCiz();
});
function bolumAc(secili) {
  if (!secili) return;
  if (secili!=="transfer" && !mesgulS) transferSecimi=null;
  if (secili!=="stok" && !mesgulS && sayimOnay) { sayimOnay=null; sayimPanelCiz(); butonlariGuncelle(); }
  aktifBolum=secili;
  panelKarsilamaGuncelle(S("s-ozet"),secili === "genel");
  document.querySelectorAll(".s-alt-nav button, .s-menu button").forEach(x=>x.classList.toggle("aktif",x.dataset.bolum===secili));
  document.querySelectorAll(".s-bolum").forEach(x=>x.classList.toggle("aktif",x.id==="bolum-"+secili));
  document.querySelector(".s-icerik").scrollTop=0;
  if (!mesgulS) yenile().catch(()=>{});
}
document.querySelectorAll(".s-alt-nav button, .s-menu button").forEach(b=>
  b.addEventListener("click",()=>bolumAc(b.dataset.bolum)));
S("s-cikis").addEventListener("click",async()=>{if (!mesgulS) await guvenliCikis();});

(async function baslatS(){
  document.body.style.visibility="hidden";
  try {
    const kullanici=await oturumKontrol("warehouse_manager");
    if (!kullanici) return;
    aktifSorumluId=kullanici.id;
    aktifSorumlu=kullanici.ad || "Kullanıcı";
    S("s-kullanici").textContent="Kullanıcı: "+(kullanici.tamAd || aktifSorumlu);
    hazirS=true; document.body.style.visibility="visible";
    butonlariGuncelle();
    await yenile().catch(()=>{});
    window.addEventListener("focus",()=>{if (!mesgulS && hazirS && !transferSecimi && !sayimOnay) yenile().catch(()=>{});});
    setInterval(()=>{if (!mesgulS && hazirS && !document.hidden && !transferSecimi && !sayimOnay) yenile().catch(()=>{});},30000);
  } catch(e) {
    document.body.style.visibility="visible";
    uyariGoster("Oturum açılamadı: "+e.message);
    butonlariGuncelle();
  }
})();
