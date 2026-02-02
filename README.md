# YKS Öğrenci Platformu (TYT + AYT)

Bu proje **GitHub Pages** üzerinde çalışacak şekilde **tamamen statik** (frontend-only) hazırlandı.
Veriler cihazında saklanır (**localStorage**). İstersen tek tıkla JSON yedeği indirip başka cihazda içeri aktarabilirsin.

## Özellikler
- **Dashboard:** kalan gün, seri, haftalık soru, 14 günlük grafik, zayıf dersler, önerilen odak
- **Konu Takibi:** TYT/AYT sekmesi, ders/konu filtreleme, durum (başlamadım/çalışıyorum/tamam/tekrar), öncelik, not, hatırlatma
- **Soru Takibi:** günlük kayıt, doğruluk, trend grafiği, kayıt düzenleme/silme
- **Günlük Notlar:** tarih bazlı not + ruh hali
- **AI Analiz (Offline):** verilerinden kural tabanlı yorum + otomatik 7 günlük taslak plan
- **Yedek / İçe Aktar:** tek dosyayla taşıma

## Kurulum (GitHub Pages)
1. Bu repo'yu indir / klonla.
2. İçeriği (index.html, app.js, styles.css, data.default.json, README.md) **repo köküne** koy.
3. GitHub → **Settings → Pages**
   - Source: *Deploy from a branch*
   - Branch: `main` / `/ (root)`
4. Site birkaç dakika içinde yayına gelir.

## topics.json ile konu listesini değiştirme
Ayarlar ekranından `topics.json` yükleyebilirsin.

Örnek format:
```json
{
  "topics": {
    "TYT": {
      "Matematik": [
        {"name":"Problemler", "priority":"high"},
        {"name":"Kümeler", "priority":"mid"}
      ]
    },
    "AYT": {
      "Fizik": [
        {"name":"Elektrik - Manyetizma", "priority":"high"}
      ]
    }
  }
}
```

## “Gerçek AI” (opsiyonel)
GitHub Pages statik olduğu için API anahtarı tarayıcıda saklanmaz.
İstersen `backend/` içindeki örnek Node sunucusunu **Vercel/Render** gibi bir yere deploy edip,
frontend'den oraya istek atarak “AI analiz metni” ürettirebilirsin.

> Not: Bu repo şu anda offline/yerel analiz yapar. API entegrasyonu opsiyoneldir.
