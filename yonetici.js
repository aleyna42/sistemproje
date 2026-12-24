"use strict";

/* İşletme Yöneticisi — salt okunur Supabase rapor ekranı.
   Mevcut HTML/CSS yapısına uyumludur. Yerel deneme verileri kullanılmaz.
   Gereksinimler: supabase.js, ortak.js, yonetici_ek.sql. */
const Y = id => document.getElementById(id);
const Y_TZ = "Europe/Istanbul";
const Y_GIZLI = new Set(["password_reset","lot_block","lot_unblock"]);
let urunlerY=[], depolarY=[], stoklarY=[], hareketlerY=[], transferY=[];
let transferSayilariY={};
let uyarilarY={expired_lots:[],expiring_lots:[],critical_products:[]};
let hazirY=false, guncelY=false, yukleniyorY=null, aktifBolumY="genel";
let aktifYonetici="";

const fmt=n=>Number(n ?? 0).toLocaleString("tr-TR");
const ayniY=(a,b)=>String(a ?? "")===String(b ?? "");
const tarihY=s=>s?new Date(s).toLocaleString("tr-TR",{timeZone:Y_TZ}):"-";
const sktY=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s))?String(s).split("-").reverse().join("."):"Belirtilmemiş";
const islemAdlariY={
  stock_in:"Stok giriş",stock_out:"Stok çıkış",transfer:"Transfer",
  adjustment:"Stok düzeltme",stock_count:"Stok sayımı",product_search:"Ürün arama",
  expiry_check:"SKT kontrolü",minimum_stock_check:"Kritik stok kontrolü",order:"Sipariş"
};
const durumAdlariY={
  success:"Başarılı",pending:"Onay bekliyor",blocked:"Engellendi",failed:"Başarısız",
  rejected:"Reddedildi",warning:"Uyarı",cancelled:"İptal edildi"
};
const transferDurumAdlariY={
  pending:"Onay bekliyor",success:"Tamamlandı",rejected:"Reddedildi",cancelled:"İptal edildi"
};

function elY(tag,cls,metin) {
  const d=document.createElement(tag);
  if(cls)d.className=cls;
  if(metin!==undefined && metin!==null)d.textContent=String(metin);
  return d;
}
function ekleY(parent,tag,cls,metin) {const d=elY(tag,cls,metin);parent.appendChild(d);return d;}
function kutuY(parent,cls=""){return ekleY(parent,"div","y-kart "+cls);}
function bosY(parent,metin){ekleY(parent,"div","y-bos",metin);}
function mesajY(metin) {
  let d=Y("y-canli-mesaj");
  if(!d){
    d=elY("div","y-not");d.id="y-canli-mesaj";d.setAttribute("role","status");
    d.style.margin="0 12px 8px";d.style.flexShrink="0";
    Y("y-ozet").after(d);
  }
  d.replaceChildren();d.hidden=!metin;
  if(metin){
    ekleY(d,"div","",metin);
    const b=ekleY(d,"button","y-etiket","Verileri yenile");
    b.type="button";b.style.border="1px solid #ebd8e0";b.style.marginTop="6px";b.style.cursor="pointer";
    b.addEventListener("click",()=>yenileY().catch(()=>{}));
  }
}
function gunY(s) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(s)))return null;
  const [y,m,g]=s.split("-").map(Number);
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:Y_TZ,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const p=type=>Number(today.find(x=>x.type===type).value);
  return Math.round((Date.UTC(y,m-1,g)-Date.UTC(p("year"),p("month")-1,p("day")))/86400000);
}
const toplamFizikselY=()=>stoklarY.reduce((n,s)=>n+Number(s.miktar || 0),0);
const ortakBirimY=()=>{
  const birimler=new Set(urunlerY.map(u=>String(u.birim||"").trim()).filter(Boolean));
  return birimler.size===1?[...birimler][0]:"";
};
const toplamKullanilabilirY=()=>urunlerY.reduce((n,u)=>n+Number(u.kullanilabilir || 0),0);
const bekleyenY=()=>Number(transferSayilariY.pending || 0);
function durumEtiketiY(parent,durum,transfer=false){
  const d=ekleY(parent,"span","y-etiket",(transfer?transferDurumAdlariY:durumAdlariY)[durum] || durum || "Belirsiz");
  d.style.display="inline-flex";
  d.style.whiteSpace="nowrap";
  d.style.flexShrink="0";
  d.style.height="fit-content";
  if(durum==="success"){d.style.background="#eaf6ed";d.style.color="#166534";}
  else if(["blocked","failed","rejected"].includes(durum)){d.style.background="#fff1f2";d.style.color="#991b1b";}
  else if(["pending","warning"].includes(durum)){d.style.background="#fff8e8";d.style.color="#92400e";}
  return d;
}
// Personel ekranındaki gibi: sol tarafta açıklama, sağda tek satır
// miktar; varsa durum rozeti miktarın altında, kendi yüksekliğinde.
function miktarMetniY(n,birim,isaret=""){
  return isaret+fmt(n)+(birim?"\u00a0"+String(birim).trim():"");
}
function miktarSatiriY(parent,etiket,n,birim){
  const satir=ekleY(parent,"small","y-muted",etiket+": ");
  const deger=ekleY(satir,"span","",miktarMetniY(n,birim));
  deger.style.whiteSpace="nowrap";
  return satir;
}
function miktarYerlesimiY(row){
  Object.assign(row.style,{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:"10px",minWidth:"0"});
  const sol=ekleY(row,"div");
  Object.assign(sol.style,{minWidth:"0",flex:"1 1 0",overflowWrap:"anywhere"});
  return sol;
}
function miktarSutunuY(row,n,birim,isaret="",durum=null,transfer=false){
  const sag=ekleY(row,"div","y-miktar-sutun");
  Object.assign(sag.style,{display:"flex",flexDirection:"column",alignItems:"flex-end",
    flex:"0 0 auto",textAlign:"right",gap:"5px",alignSelf:"flex-start"});
  const deger=ekleY(sag,"div","y-miktar-deger",n==null?"–":miktarMetniY(n,birim,isaret));
  Object.assign(deger.style,{whiteSpace:"nowrap",fontSize:"14px",fontWeight:"600",lineHeight:"1.4",
    color:"var(--metin, #27171e)",fontVariantNumeric:"tabular-nums"});
  if(durum)durumEtiketiY(sag,durum,transfer);
  return sag;
}
function detayMiktarY(parent,metin,n,birim){
  const row=ekleY(parent,"div");
  Object.assign(row.style,{display:"flex",alignItems:"flex-start",justifyContent:"space-between",
    gap:"8px",paddingTop:"7px",marginTop:"7px",borderTop:"1px solid var(--kenar, #ebd8e0)"});
  const sol=ekleY(row,"small","y-muted",metin);
  Object.assign(sol.style,{flex:"1 1 0",minWidth:"0",overflowWrap:"anywhere",marginTop:"0"});
  miktarSutunuY(row,n,birim);
}
function konumY(h){
  if(h.transaction_type==="transfer"){
    const sol=[h.source_warehouse,h.source_location].filter(Boolean).join(" / ");
    const sag=[h.target_warehouse,h.target_location].filter(Boolean).join(" / ");
    return (sol || "-")+" → "+(sag || "-");
  }
  return [h.target_warehouse || h.source_warehouse,h.target_location || h.source_location].filter(Boolean).join(" / ");
}
function kullaniciY(h){
  const r=String(h.user_role || "");
  const ad={warehouse_staff:"Personel",warehouse_manager:"Depo sorumlusu",observer:"Yönetici",system_admin:"Sistem yöneticisi"}[r];
  return [h.user_name || "Kullanıcı",ad].filter(Boolean).join(" · ");
}

async function rpcY(ad,parametre={}){
  const {data,error}=await window.supabaseClient.rpc(ad,parametre);
  if(error || data?.success===false)throw new Error(error?.message || data?.message || "Veriler alınamadı.");
  return data;
}
async function yenileY(){
  if(!hazirY)return;
  if(yukleniyorY)return yukleniyorY;
  yukleniyorY=(async()=>{
    // Tüm göstergeler gerçek veritabanı verisinden oluşturulur.
    // observer_app_inventory sadece SELECT yapar. Ekranda yazma RPC'si bulunmaz.
    const [data,gecmis,uyarilar]=await Promise.all([
      rpcY("observer_app_inventory"),islemGecmisiGetir(500),stokUyarilariGetir()
    ]);
    if(!Array.isArray(data?.products)||!Array.isArray(data?.warehouses)||
       !Array.isArray(data?.stocks)||!Array.isArray(data?.transfers)||
       !data.transfer_counts||typeof data.transfer_counts!=="object"||
       !Array.isArray(gecmis?.transactions)||!Array.isArray(uyarilar?.critical_products)||
       !Array.isArray(uyarilar?.expired_lots)||!Array.isArray(uyarilar?.expiring_lots)){
      throw new Error("Supabase veri yapısı beklenen biçimle uyuşmuyor.");
    }
    urunlerY=data.products;
    depolarY=data.warehouses;
    stoklarY=data.stocks.map(s=>({...s,miktar:Number(s.miktar)}));
    transferSayilariY=data.transfer_counts;
    hareketlerY=gecmis.transactions.filter(h=>!Y_GIZLI.has(h.transaction_type))
      .sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const gecmisMap=new Map(hareketlerY.map(h=>[String(h.id),h]));
    // Daha eski transferlerde eksik depo adı varsa geçmiş RPC'deki adı kullan.
    transferY=data.transfers.map(t=>{
      const eski=gecmisMap.get(String(t.id))||{};
      const x={...eski,...t};
      for(const k of ["source_warehouse","target_warehouse","user_name","product_name","unit_name","approved_by_name"]){
        if(!x[k]&&eski[k])x[k]=eski[k];
      }
      return x;
    });
    uyarilarY=uyarilar;guncelY=true;
    ozetY();genelY();araY();urunDetayY();grafikY();raporY();kritikY();hareketY();transferDurumY();
    mesajY("");
  })().catch(e=>{
    mesajY((guncelY?"Güncel veri yüklenemedi; son alınan veriler gösteriliyor: ":"Veriler yüklenemedi: ")+e.message);
    throw e;
  });
  try{return await yukleniyorY;}finally{yukleniyorY=null;}
}

function ozetY(){
  const p=Y("y-ozet");p.replaceChildren();
  panelKarsilamaEkle(p,aktifYonetici,aktifBolumY === "genel");
  const skt=uyarilarY.expired_lots.length+uyarilarY.expiring_lots.length;
  [[urunlerY.length,"Tanımlı ürün"],[toplamFizikselY(),"Toplam stok miktarı"],
   [depolarY.length,"Tanımlı depo"],[bekleyenY(),"Bekleyen transfer ›","transfer","sayac-turuncu"],
   [uyarilarY.critical_products.length,"Kritik stok ürünü ›","kritik","sayac-kirmizi"],
   [skt,"SKT uyarısı ›","kritik","sayac-turuncu"]].forEach(([n,ad,bolum,renk])=>{
    const k=ekleY(p,bolum?"button":"div","y-kpi"+(bolum?" sayac"+(n?" "+renk:""):""));
    ekleY(k,"b","",fmt(n));ekleY(k,"span","",ad);
    if(bolum){
      k.type="button";
      k.addEventListener("click",()=>{
        bolumAcY(bolum);
        // SKT kartı aynı ekrandaki SKT bölümüne iner.
        if(ad.startsWith("SKT"))Y("y-skt-baslik")?.scrollIntoView({block:"start"});
      });
    }
  });
}

/* ---------- Genel ekran: ürünlerin kritik seviyeye göre durumu ve yeri ---------- */
// Depo renkleri sabittir: aynı depo her üründe ve her ekranda aynı renkte görünür.
const DEPO_RENKLERI=["#257de0","#f47230","#00b894","#f2a600","#ee7fac"];
const DIGER_RENK="#8b8187";
const depoRengi=id=>{
  const i=depolarY.findIndex(d=>ayniY(d.id,id));
  return i<0||i>=DEPO_RENKLERI.length?DIGER_RENK:DEPO_RENKLERI[i];
};
const EKSEN_KATI=3; // Grafiğin sağ ucu: kritik seviyenin 3 katı.
let genelGrafikTumu=false;
function urunDurumuY(u){
  const kritik=Number(u.kritik||0),mevcut=Number(u.kullanilabilir||0);
  if(kritik<=0)return {kat:Infinity,ad:"Seviye tanımsız",renk:"gri"};
  const kat=mevcut/kritik;
  if(kat<=1)return {kat,ad:mevcut>0?"Kritik":"Stok bitti",renk:"kirmizi"};
  return kat<=1.5?{kat,ad:"Kritiğe yakın",renk:"turuncu"}:{kat,ad:"Yeterli",renk:"yesil"};
}
// Ürünün depolara dağılımı; SKT'si geçmiş veya belirsiz stok kullanılamaz sayılır.
function urunDagilimiY(u){
  const depolar=new Map();let kullanilamaz=0;
  stoklarY.filter(s=>ayniY(s.product_id,u.id)&&s.miktar>0).forEach(s=>{
    const g=gunY(s.skt);
    if(g===null||g<0){kullanilamaz+=s.miktar;return;}
    const x=depolar.get(String(s.warehouse_id))||{id:s.warehouse_id,ad:s.depo,miktar:0};
    x.miktar+=s.miktar;depolar.set(String(s.warehouse_id),x);
  });
  const sira=id=>depolarY.findIndex(d=>ayniY(d.id,id));
  return {depolar:[...depolar.values()].sort((a,b)=>sira(a.id)-sira(b.id)),kullanilamaz};
}
function genelGrafikY(p){
  const kart=ekleY(p,"section","y-grafik-kutu y-durum-grafik");
  ekleY(kart,"h3","","Ürünlerin stok durumu ve yeri");
  const sirali=urunlerY.map(u=>({u,d:urunDurumuY(u)}))
    .sort((a,b)=>(a.d.kat===b.d.kat?0:a.d.kat-b.d.kat)||String(a.u.ad).localeCompare(String(b.u.ad),"tr"));
  if(!sirali.length){bosY(kart,"Tanımlı ürün bulunmuyor.");return;}
  const secim=ekleY(kart,"div","y-gorunum");
  secim.setAttribute("role","group");secim.setAttribute("aria-label","Gösterilecek ürünler");
  [["Kritiğe en yakın",false],["Tüm ürünler ("+sirali.length+")",true]].forEach(([ad,tumu])=>{
    const b=ekleY(secim,"button",genelGrafikTumu===tumu?"aktif":"",ad);
    b.type="button";b.setAttribute("aria-pressed",String(genelGrafikTumu===tumu));
    b.addEventListener("click",()=>{genelGrafikTumu=tumu;genelY();});
  });
  const lejant=ekleY(kart,"div","y-lejant");
  depolarY.slice(0,DEPO_RENKLERI.length).forEach(d=>lejantY(lejant,d.ad,depoRengi(d.id)));
  if(depolarY.length>DEPO_RENKLERI.length)lejantY(lejant,"Diğer depolar",DIGER_RENK);
  const cizgi=ekleY(lejant,"span","y-lejant-oge");
  ekleY(cizgi,"i","y-kritik-isaret");cizgi.append("Kritik seviye");

  sirali.slice(0,genelGrafikTumu?undefined:6).forEach(({u,d})=>{
    const {depolar,kullanilamaz}=urunDagilimiY(u);
    const kritik=Number(u.kritik||0);
    const satir=ekleY(kart,"button","y-urun-satir");
    satir.type="button";satir.title="Ürün detayını aç";
    satir.addEventListener("click",()=>urunDetayAcY(u.id));
    const ust=ekleY(satir,"span","y-urun-ust");
    ekleY(ust,"b","",u.ad);
    ekleY(ust,"span","rozet "+d.renk,d.ad);
    const olcu=ekleY(satir,"span","y-urun-olcu");
    ekleY(olcu,"b","",miktarMetniY(u.kullanilabilir,u.birim));
    olcu.append(kritik>0?" kullanılabilir · kritik seviye "+miktarMetniY(kritik,u.birim):" kullanılabilir");
    // Her ürün kendi kritik seviyesine göre ölçeklenir; kırmızı çizgi hep aynı yerdedir.
    const toplam=depolar.reduce((n,x)=>n+x.miktar,0);
    const tavan=kritik>0?kritik*EKSEN_KATI:Math.max(1,toplam);
    const alan=ekleY(satir,"span","y-durum-cubuk"+(kritik>0?"":" seviyesiz"));
    const dolu=ekleY(alan,"span","y-durum-dolu");
    dolu.style.width=Math.min(100,100*toplam/tavan)+"%";
    depolar.forEach(x=>{
      const parca=ekleY(dolu,"i");
      parca.style.flexGrow=String(x.miktar);parca.style.background=depoRengi(x.id);
      parca.title=x.ad+": "+miktarMetniY(x.miktar,u.birim);
    });
    if(kritik>0)ekleY(alan,"span","y-kritik-cizgi").style.left=(100/EKSEN_KATI)+"%";
    if(kritik>0&&toplam>tavan)ekleY(alan,"span","y-tasma",EKSEN_KATI+" kattan fazla ›");
    const yer=ekleY(satir,"span","y-urun-yer");
    depolar.forEach(x=>lejantY(yer,x.ad+": "+miktarMetniY(x.miktar,u.birim),depoRengi(x.id)));
    if(!depolar.length)yer.append("Hiçbir depoda kullanılabilir stok yok.");
    if(kullanilamaz)ekleY(yer,"span","y-kullanilamaz","SKT nedeniyle kullanılamaz: "+miktarMetniY(kullanilamaz,u.birim));
  });
  ekleY(kart,"p","y-grafik-not","Çubuk kırmızı çizginin solunda kalıyorsa ürün kritik seviyededir. Ayrıntı için ürüne dokunun.");
}
function lejantY(parent,metin,renk){
  const o=ekleY(parent,"span","y-lejant-oge");
  ekleY(o,"i").style.background=renk;o.append(metin);
}

/* ---------- Rapor: seçilen ürünün ayrıntısı ---------- */
let detayUrunIdY=null;
const detaySecimY=aramaliSecim(Y("y-urun-sec"),{
  bosMetin:"Tanımlı ürün yok.",
  secenekler:()=>urunSecenekleri(urunlerY,u=>miktarMetniY(u.toplam,u.birim)),
  secildi:id=>{if(id){detayUrunIdY=id;urunDetayY();}}
});
function urunDetayAcY(id){
  detayUrunIdY=id;detaySecimY.ayarla(id);
  bolumAcY("rapor");urunDetayY();
}
function urunDetayY(){
  const p=Y("y-urun-detay");p.replaceChildren();
  let u=urunlerY.find(x=>ayniY(x.id,detayUrunIdY));
  if(!u){
    // Seçim yapılmadıysa kritik seviyeye en yakın ürünle başla.
    u=[...urunlerY].sort((a,b)=>{const x=urunDurumuY(a).kat,y=urunDurumuY(b).kat;return x===y?0:x-y;})[0];
    if(!u){bosY(p,"Tanımlı ürün bulunmuyor.");return;}
    detayUrunIdY=u.id;
    if(document.activeElement!==Y("y-urun-sec"))detaySecimY.ayarla(u.id);
  }
  const d=urunDurumuY(u);
  const ust=ekleY(p,"div","y-urun-ust y-detay-ust");
  ekleY(ust,"b","",u.ad+" ("+u.kod+")");ekleY(ust,"span","rozet "+d.renk,d.ad);

  // Geçmiş sorgusu son 500 kayıtla sınırlı olduğundan kapsam ekranda belirtilir.
  const sinir=Date.now()-30*86400000;
  const urunHareket=hareketlerY.filter(h=>h.product_code===u.kod&&ORTAK_STOK_ISLEMLERI.has(h.transaction_type));
  const topla=tur=>urunHareket.filter(h=>h.transaction_type===tur&&h.status==="success"&&new Date(h.created_at)>=sinir)
    .reduce((n,h)=>n+Number(h.quantity||0),0);
  const olculer=ekleY(p,"div","y-olculer");
  [["Kullanılabilir",u.kullanilabilir],["Toplam stok",u.toplam],["Kritik seviye",u.kritik],
   ["Son 30 gün giriş",topla("stock_in")],["Son 30 gün çıkış",topla("stock_out")]].forEach(([ad,n])=>{
    const o=ekleY(olculer,"div");ekleY(o,"span","",ad);ekleY(o,"b","",miktarMetniY(n,u.birim));
  });
  if(hareketlerY.length>=500)ekleY(p,"p","y-grafik-not","Giriş ve çıkış toplamları sistemdeki son 500 kayda göredir.");

  const {depolar}=urunDagilimiY(u);
  ekleY(p,"h4","y-detay-baslik","Depolara dağılım (kullanılabilir)");
  if(!depolar.length)ekleY(p,"p","y-grafik-not","Kullanılabilir stok yok.");
  const enCok=Math.max(1,...depolar.map(x=>x.miktar)),toplam=depolar.reduce((n,x)=>n+x.miktar,0);
  depolar.forEach(x=>{
    const s=ekleY(p,"div","y-dagilim");
    const bas=ekleY(s,"div");ekleY(bas,"span","",x.ad);
    ekleY(bas,"b","",miktarMetniY(x.miktar,u.birim)+" · %"+Math.round(100*x.miktar/toplam));
    const c=ekleY(ekleY(s,"div","y-dagilim-cubuk"),"i");
    c.style.width=100*x.miktar/enCok+"%";c.style.background=depoRengi(x.id);
  });

  const satirlar=stoklarY.filter(s=>ayniY(s.product_id,u.id)&&s.miktar>0)
    .sort((a,b)=>String(a.skt).localeCompare(String(b.skt)));
  ekleY(p,"h4","y-detay-baslik","Partiler ve raflar");
  if(!satirlar.length)ekleY(p,"p","y-grafik-not","Bu ürün için mevcut stok yok.");
  else{
    const t=ekleY(p,"table","y-tablo"),bas=ekleY(ekleY(t,"thead"),"tr");
    ["Parti","Yer","SKT","Miktar"].forEach(x=>ekleY(bas,"th","",x).scope="col");
    const govde=ekleY(t,"tbody");
    satirlar.forEach(s=>{
      const g=gunY(s.skt),r=ekleY(govde,"tr",g===null||g<0?"kirmizi":g<=2?"turuncu":"");
      ekleY(r,"td","",s.parti||"-");ekleY(r,"td","",s.depo+" / "+s.raf);
      ekleY(r,"td","",sktY(s.skt)+(g===null?"":g<0?" (geçmiş)":g<=2?" (yaklaşıyor)":""));
      ekleY(r,"td","",fmt(s.miktar));
    });
  }
  ekleY(p,"h4","y-detay-baslik","Bu ürünün son hareketleri");
  if(!urunHareket.length)ekleY(p,"p","y-grafik-not","Kayıtlı hareket yok.");
  urunHareket.slice(0,3).forEach(h=>hareketKartY(p,h,true));
}

function hareketKartY(parent,h,kisa=false){
  const d=ekleY(parent,"div","y-satir"),sol=miktarYerlesimiY(d);
  ekleY(sol,"strong","",(islemAdlariY[h.transaction_type] || h.transaction_type || "İşlem")+
    (h.product_code?" · "+h.product_code:""));
  ekleY(sol,"small","",tarihY(h.created_at)+" · "+kullaniciY(h));
  if(h.lot_number || konumY(h))ekleY(sol,"small","",[h.lot_number?"Parti "+h.lot_number:"",konumY(h)].filter(Boolean).join(" · "));
  if(!kisa && h.previous_quantity!=null && h.new_quantity!=null &&
      ["stock_in","stock_out","stock_count","adjustment"].includes(h.transaction_type)){
    ekleY(sol,"small","","Önceki: "+fmt(h.previous_quantity)+" · Yeni: "+fmt(h.new_quantity));
  }
  if(h.transaction_type==="transfer" && h.approved_by_name){
    ekleY(sol,"small","","Karar veren: "+h.approved_by_name+(h.approved_at?" · "+tarihY(h.approved_at):""));
  }
  const neden=h.error_message || (["blocked","failed","rejected"].includes(h.status)?h.description:null);
  if(neden){const n=ekleY(sol,"small","","Neden: "+neden);n.style.color="#991b1b";}
  else if(!kisa && (h.approval_note || h.description))ekleY(sol,"small","",h.approval_note || h.description);
  const isaret=h.status==="success"&&h.transaction_type==="stock_in"?"+":h.status==="success"&&h.transaction_type==="stock_out"?"-":"";
  miktarSutunuY(d,h.quantity,h.unit_name,isaret,h.status,h.transaction_type==="transfer"&&Object.hasOwn(transferDurumAdlariY,h.status));
}

function genelY(){
  const p=Y("y-genel");p.replaceChildren();
  genelGrafikY(p);
  const kart=kutuY(p);ekleY(kart,"strong","","Genel değerlendirme");
  ekleY(kart,"p","y-muted","Sistemde "+urunlerY.length+" ürün ve "+depolarY.length+
    " aktif depo bulunuyor. "+stoklarY.filter(s=>s.miktar>0).length+" stok/raf kaydında toplam "+fmt(toplamFizikselY())+
    " birim fiziksel stok bulunuyor.");
  ekleY(kart,"small","y-muted","Kullanılabilir stok: "+fmt(toplamKullanilabilirY())+" birim. "+bekleyenY()+
    " transfer onay bekliyor. "+uyarilarY.expired_lots.length+" partinin SKT'si geçmiş.");
  const son=hareketlerY.filter(h=>["stock_in","stock_out","transfer","adjustment","stock_count"].includes(h.transaction_type)).slice(0,5);
  ekleY(p,"h3","","Son stok hareketleri");
  if(!son.length)bosY(p,"Henüz stok hareketi kaydedilmemiş.");
  else son.forEach(h=>hareketKartY(p,h,true));
}

function araY(){
  const p=Y("y-ara-sonuc");p.replaceChildren();
  if(!guncelY){bosY(p,"Ürün verileri henüz yüklenmedi.");return;}
  // Diğer ekranlarla aynı arama: kelimeler atlanarak veya farklı sırada yazılabilir ("ipeksi 02").
  const q=aramaNormalize(Y("y-ara-input").value);
  const liste=urunlerY.map((u,sira)=>({u,sira,puan:aramaPuani([u.kod,u.ad,u.kategori,u.barkod],q)}))
    .filter(x=>x.puan!==null).sort((a,b)=>a.puan-b.puan||a.sira-b.sira).map(x=>x.u);
  if(!liste.length){bosY(p,"Aramanıza uygun ürün bulunamadı.");return;}
  for(const u of liste){
    const d=kutuY(p);
    const ust=ekleY(d,"div");
    const sol=miktarYerlesimiY(ust);
    ekleY(sol,"strong","",u.ad+" ("+u.kod+")");
    ekleY(sol,"small","y-muted","Kategori: "+(u.kategori||"-")+" · Kritik seviye: "+miktarMetniY(u.kritik,u.birim));
    if(u.barkod)ekleY(sol,"small","y-muted","Barkod: "+u.barkod);
    miktarSatiriY(sol,"Kullanılabilir stok",u.kullanilabilir,u.birim);
    miktarSutunuY(ust,u.toplam,u.birim);
    if(Number(u.kritik)>0&&Number(u.kullanilabilir)<=Number(u.kritik)){
      const k=ekleY(sol,"small","","Kritik stok seviyesi");k.style.color="#92400e";
    }
    const satirlar=stoklarY.filter(s=>ayniY(s.product_id,u.id)&&s.miktar>0);
    if(!satirlar.length)ekleY(d,"small","y-muted","Bu ürün için mevcut stok yok.");
    for(const s of satirlar){
      const g=gunY(s.skt);
      const sktDurum=g===null?" · SKT belirtilmemiş":g<0?" · SKT geçmiş":g<=2?" · SKT yaklaşıyor":"";
      detayMiktarY(d,s.depo+" / "+s.raf+" · Parti "+(s.parti||"-")+
        " · SKT: "+sktY(s.skt)+sktDurum,s.miktar,u.birim);
    }
  }
}

/* Mobil ekranda aynı bordo yatay çubuk görselleri; etiketler kesilmez. */
function cubukGrafikY(p,baslik,veriler,renk){
  const kart=ekleY(p,"div","y-grafik-kutu");ekleY(kart,"h3","",baslik);
  if(!veriler.length){bosY(kart,"Grafik oluşturmak için veri bulunmuyor.");return;}
  const max=Math.max(1,...veriler.map(v=>Number(v.deger)||0));
  const wrap=ekleY(kart,"div","y-svg-wrap");wrap.setAttribute("aria-label",baslik);
  wrap.style.padding="9px";
  for(const v of veriler){
    const sat=ekleY(wrap,"div");
    sat.style.margin="8px 0 12px";
    const head=ekleY(sat,"div");
    head.style.display="flex";head.style.alignItems="baseline";head.style.justifyContent="space-between";head.style.gap="8px";
    const lab=ekleY(head,"span","",v.etiket);lab.style.fontSize="12px";lab.style.fontWeight="600";lab.style.minWidth="0";lab.style.overflowWrap="anywhere";
    const num=ekleY(head,"b","",miktarMetniY(v.deger,v.birim));
    Object.assign(num.style,{fontSize:"13px",fontWeight:"600",color:"var(--metin, #27171e)",flexShrink:"0",whiteSpace:"nowrap"});
    const bg=ekleY(sat,"div");bg.style.height="13px";bg.style.marginTop="5px";bg.style.background="#eadde2";bg.style.borderRadius="6px";bg.style.overflow="hidden";
    const bar=ekleY(bg,"div");bar.style.width=Math.max(0,Math.min(100,100*Number(v.deger)/max))+"%";
    bar.style.height="100%";bar.style.background=renk;bar.style.borderRadius="6px";
  }
}
function grafikY(){
  const p=Y("y-grafikler");p.replaceChildren();
  const depolar=depolarY.map(d=>({etiket:d.ad,deger:Number(d.toplam),birim:ortakBirimY()}));
  const urunler=urunlerY.map(u=>({etiket:u.kod+" · "+u.ad,deger:Number(u.toplam),birim:u.birim}));
  cubukGrafikY(p,"Depolara göre stok dağılımı",depolar,"#9e2554");
  cubukGrafikY(p,"Ürün bazında toplam stok",urunler,"#7a193f");
}
function raporY(){
  const p=Y("y-rapor");p.replaceChildren();
  const d=kutuY(p);ekleY(d,"strong","","Depolara göre stok dağılımı");
  if(!depolarY.length)bosY(d,"Aktif depo bulunmuyor.");
  depolarY.forEach(w=>{
    const sat=ekleY(d,"div","y-satir"),sol=miktarYerlesimiY(sat);
    ekleY(sol,"strong","",w.ad);
    ekleY(sol,"small","",stoklarY.filter(s=>ayniY(s.warehouse_id,w.id)&&s.miktar>0).length+" stok/parti kaydı");
    miktarSatiriY(sol,"Kullanılabilir",w.kullanilabilir,ortakBirimY());
    miktarSutunuY(sat,w.toplam,ortakBirimY());
  });
  const q=kutuY(p);ekleY(q,"strong","","Ürün bazında toplam stok");
  if(!urunlerY.length)bosY(q,"Aktif ürün bulunmuyor.");
  urunlerY.forEach(u=>{
    const sat=ekleY(q,"div","y-satir"),sol=miktarYerlesimiY(sat);
    ekleY(sol,"strong","",u.ad);
    ekleY(sol,"small","",u.kod+" · Kritik seviye: "+miktarMetniY(u.kritik,u.birim));
    miktarSatiriY(sol,"Kullanılabilir",u.kullanilabilir,u.birim);
    miktarSutunuY(sat,u.toplam,u.birim);
  });
}
function kritikY(){
  const p=Y("y-kritik");p.replaceChildren();
  const kritik=uyarilarY.critical_products;
  const skt=[...uyarilarY.expired_lots,...uyarilarY.expiring_lots].sort((a,b)=>String(a.expiry_date).localeCompare(String(b.expiry_date)));
  const panel=panelOlustur(p,{baslik:"Kritik stoklar",simge:"uyari",
    renk:kritik.length?"kirmizi":"",sayi:kritik.length});
  if(!kritik.length)ekleY(panel,"p","panel-bos","Kritik stok uyarısı bulunmuyor.");
  kritik.forEach(u=>panel.appendChild(kritikKartiOlustur({
    ad:u.product_name,kod:u.product_code,mevcut:u.available_stock,kritik:u.min_stock,birim:u.unit_name,
    konumlar:konumlariTopla(stoklarY.filter(s=>ayniY(s.product_id,u.product_id)))
  })));
  ekleY(p,"h3","","SKT uyarıları").id="y-skt-baslik";
  if(!skt.length)bosY(p,"SKT'si geçmiş veya 2 gün içinde dolacak parti yok.");
  skt.forEach(s=>{
    const g=Number(s.days_remaining??gunY(s.expiry_date));
    const d=kutuY(p,"y-uyari"),ust=ekleY(d,"div"),sol=miktarYerlesimiY(ust);
    ekleY(sol,"strong","",(g<0?"SKT geçmiş":g===0?"SKT bugün":"SKT yaklaşıyor")+" · "+s.product_name);
    const u=urunlerY.find(x=>ayniY(x.id,s.product_id));
    ekleY(sol,"small","y-muted","Parti "+s.lot_number+" · SKT: "+sktY(s.expiry_date)+
      " ("+(g<0?Math.abs(g)+" gün geçmiş":g+" gün kaldı")+")");
    miktarSutunuY(ust,s.quantity,u?.birim);
    stoklarY.filter(x=>ayniY(x.lot_id,s.lot_id)&&x.miktar>0).forEach(x=>
      detayMiktarY(d,x.depo+" / "+x.raf,x.miktar,x.birim||u?.birim));
  });
}
function hareketY(){
  const p=Y("y-hareket");p.replaceChildren();
  if(!hareketlerY.length){bosY(p,"Henüz işlem geçmişi bulunmuyor.");return;}
  if(hareketlerY.length>=500)ekleY(p,"p","y-muted","Son 500 işlem kaydı görüntüleniyor.");
  hareketlerY.forEach(h=>hareketKartY(p,h));
}
function transferDurumY(){
  const p=Y("y-transfer");p.replaceChildren();
  const durumlar=["pending","success","rejected","cancelled"];
  if(!durumlar.some(k=>Number(transferSayilariY[k]||0)>0)){
    bosY(p,"Henüz transfer talebi bulunmuyor.");return;
  }
  // Sayımlar tüm geçmişten, detay listesi en fazla 500 kayıttan gelir.
  durumlar.forEach(k=>{
    const n=Number(transferSayilariY[k]||0);
    const d=kutuY(p,k==="pending"&&n?"y-uyari":""),sol=miktarYerlesimiY(d);
    ekleY(sol,"strong","",transferDurumAdlariY[k]);
    miktarSutunuY(d,n,"transfer");
  });
  const toplam=durumlar.reduce((n,k)=>n+Number(transferSayilariY[k]||0),0);
  if(toplam>transferY.length)ekleY(p,"p","y-muted","En fazla 500 transfer kaydı gösteriliyor; bekleyen talepler önceliklidir.");
  // Önce bekleyenler: karttan gelindiğinde neyin beklediği doğrudan görünür.
  const bekleyen=transferY.filter(t=>t.status==="pending"),biten=transferY.filter(t=>t.status!=="pending");
  const panel=panelOlustur(p,{baslik:"Onay bekleyen talepler",simge:"transfer",
    renk:bekleyen.length?"turuncu":"",sayi:bekleyenY()});
  panel.id="y-bekleyen";
  if(!bekleyen.length)ekleY(panel,"p","panel-bos","Onay bekleyen talep yok.");
  transferSatirlariY(panel,bekleyen);
  if(biten.length){ekleY(p,"h3","","Sonuçlanan talepler");transferSatirlariY(p,biten);}
}
function transferSatirlariY(p,liste){
  liste.forEach(t=>{
    const row=ekleY(p,"div","y-satir"),sol=miktarYerlesimiY(row);
    ekleY(sol,"strong","",t.product_name || t.product_code || "Ürün");
    ekleY(sol,"small","",(t.product_code||"-")+" · Parti "+(t.lot_number||"-"));
    ekleY(sol,"small","",(t.source_warehouse||"-")+" → "+(t.target_warehouse||"-"));
    ekleY(sol,"small","","Talep eden: "+(t.user_name||"Kullanıcı")+" · "+tarihY(t.created_at));
    if(t.approved_by_name)ekleY(sol,"small","","Karar veren: "+t.approved_by_name+(t.approved_at?" · "+tarihY(t.approved_at):""));
    if(t.approval_note)ekleY(sol,"small","",t.approval_note);
    miktarSutunuY(row,t.quantity,t.unit_name,"",t.status,true);
  });
}

Y("y-ara-input").addEventListener("input",araY);
Y("y-ara-temizle").addEventListener("click",()=>{Y("y-ara-input").value="";araY();});
function bolumAcY(bolum){
  if(!bolum)return;
  aktifBolumY=bolum;
  panelKarsilamaGuncelle(Y("y-ozet"),bolum==="genel");
  document.querySelectorAll(".y-alt-nav button").forEach(x=>x.classList.toggle("aktif",x.dataset.bolum===bolum));
  document.querySelectorAll(".y-bolum").forEach(x=>x.classList.toggle("aktif",x.id==="y-bolum-"+bolum));
  document.querySelector(".y-icerik").scrollTop=0;
  yenileY().catch(()=>{});
}
document.querySelectorAll(".y-alt-nav button").forEach(b=>b.addEventListener("click",()=>bolumAcY(b.dataset.bolum)));
Y("y-cikis").addEventListener("click",async()=>{
  try{await guvenliCikis();}catch(e){mesajY("Çıkış yapılamadı: "+e.message);}
});

(async function baslatY(){
  document.body.style.visibility="hidden";
  try{
    const kullanici=await oturumKontrol("observer");
    if(!kullanici)return;
    aktifYonetici=kullanici.ad||"Kullanıcı";
    Y("y-kullanici").textContent="Kullanıcı: "+(kullanici.tamAd||aktifYonetici);
    hazirY=true;document.body.style.visibility="visible";
    mesajY("Veriler yükleniyor...");
    await yenileY().catch(()=>{});
    window.addEventListener("focus",()=>{if(hazirY)yenileY().catch(()=>{});});
    setInterval(()=>{if(hazirY&&!document.hidden)yenileY().catch(()=>{});},30000);
  }catch(e){
    document.body.style.visibility="visible";
    mesajY("Oturum açılamadı: "+e.message);
  }
})();
