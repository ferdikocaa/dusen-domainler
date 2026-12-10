# Düşen Değerli Domainler

Süresi dolmuş, yenilenmemiş ve özellikle henüz teklif verilmemiş (0 teklif) potansiyelli domainleri takip etmek ve filtrelemek için hazırladığım küçük bir araç.

**Canlı Sayfa:** https://ferdikocaa.github.io/dusen-domainler/

## Ne yapar?
- Dynadot Expired Auctions ve Park.io listelerini düzenli aralıklarla tarar (GitHub Actions ile 6 saatte bir güncellenir).
- Domainleri uzantı, harf uzunluğu, TLD yaygınlığı, tahmini değerleme, yaş ve teklif durumuna göre 0–100 arası puanlar.
- Tekil domainler için RDAP üzerinden boşta mı / bitiş tarihi ne zaman kontrolü yapar.
- Her satırdan doğrudan Google arama, Wayback Machine geçmişi ve açık artırma / backorder sayfalarına yönlendirir.

## Yerelde Çalıştırmak İçin
Ek paket kurmadan doğrudan Python 3 ile çalıştırabilirsiniz:

```bash
PYTHONPATH=. python3 app/server.py
```

Ardından tarayıcıda `http://127.0.0.1:8000` adresini açın.

## Geri Bildirim & Öneri
Yeni kaynak ekleme, puanlama algoritması veya arayüzle ilgili fikirleriniz için [Issues](https://github.com/ferdikocaa/dusen-domainler/issues) kısmından yazabilirsiniz.
