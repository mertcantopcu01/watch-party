# Bizim Sinema (Watch Party)

Ktor (Kotlin) + WebSocket tabanlı senkronize film izleme uygulaması.

## 1. Filmleri Cloudflare R2'ye Yükleme (Ücretsiz 10 GB)
1. [Cloudflare](https://dash.cloudflare.com) hesabı aç ve **R2 Object Storage** bölümüne gir.
2. Yeni bir Bucket oluştur (ör. `filmler`).
3. Filmini (`.mp4` veya `.webm` formatında) bu bucket'a yükle.
4. Bucket ayarlarından **Public Access (R2.dev subdomain)** özelliğini aç veya dosya için link al.
5. Aldığın linki uygulamadaki **"Cloudflare R2 film linkini buraya yapıştır"** kutusuna yapıştırıp **Filmi Yükle**'ye bas.

## 2. Uygulamayı Ücretsiz Web Sunucusuna Koyma (Render / Koyeb)
1. Bu klasörü GitHub'a (private veya public repo olarak) yükle.
2. [Render.com](https://render.com) veya [Koyeb.com](https://www.koyeb.com) üzerinde ücretsiz hesap aç.
3. **New Web Service** -> GitHub reponu seç -> Runtime olarak **Docker** seç.
4. İstersen Environment Variables (Ortam Değişkenleri) kısmına `ROOM_PASSWORD` ekleyip odaya şifre koyabilirsin.
5. Deploy bittiğinde sana verilen `https://...onrender.com` linkini kız arkadaşına gönder, ikiniz de aynı anda girip izleyin!
