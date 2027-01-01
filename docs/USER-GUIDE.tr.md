# Cadence — Kullanım kılavuzu

Günlük kullanım, yedekler, kurtarma ve depolama için pratik bir kılavuz. Kurulum ve geliştirici belgeleri için [README](../README.md) dosyasına bakın.

**Uygulamada:** **Ayarlar → Hakkında → Kullanım kılavuzu** bölümünü açın, **⌘K**'ye basıp *Kullanım kılavuzunu aç* komutunu seçin ya da `/guide` adresine gidin.

---

## Hızlı başlangıç

1. **Hesap oluşturun** (masaüstünde ilk açılışta) ya da web uygulamasında giriş yapın. Parolanız, diskteki çalışma alanı dosyasını şifreler.
2. **Kenar çubuğunu kullanın:** her gün açtığınız yerler buradadır: Ana sayfa, Ajanda, Planlama, Yapılacaklar, Notlar, Etiketler, Çizim, Belge, JSON / YAML ve Ekipler. Bulunduğunuz sayfanın satırı dolgulu görünür. Üst çubuğun sağındaki düğmeler gerisini açar: **Araçlar** (zaman, ER diyagramı, kodlama, hash, metin ve kod üretimi), **İstatistikler**, **Oyunlar** (açıksa) ve **Yapay zekâ** menüsü (yapay zekâ açıksa). Hesap, tema, Arşiv ve Ayarlar kenar çubuğunun altındadır. Pencere daraldığında kenar çubuğu yalnızca simgelere iner; adını görmek için imleci simgenin üzerine getirin. Kenar çubuğunda hangi yerlerin görüneceğini **Ayarlar → Kenar çubuğu** bölümünden seçersiniz (bkz. [Kenar çubuğunu özelleştirme](#kenar-çubuğunu-özelleştirme)).
3. Komut paletini açmak için her yerde **⌘K** (Mac) ya da **Ctrl+K** (Windows/Linux) tuşuna basın: notlarda, görevlerde ve ekip kayıtlarında başlıkları ve içerikleri arar.
4. **Ayarlar → Veri ve yedek → Yedekleme ve kurtarma** güvence alanınızdır: dışa aktarma, içe aktarma ve (masaüstünde) otomatik yedekleri geri yükleme buradadır.
5. **Kurtarma kodları** (isteğe bağlı ama masaüstünde önerilir): **Ayarlar → Hesap ve güvenlik → Kurtarma kodları** bölümünden oluşturun. Böylece hesap parolanızı bu cihazda veri kaybetmeden sıfırlayabilirsiniz.

---

## Günlük kullanım

### Yapılacaklar

- Görevler **listelerde** (gruplarda) durur. Her listenin kendi önceliği vardır ve liste sabitlenebilir.
- Her görevin bir **durumu** vardır: Yapılacak, Devam ediyor, Bitti ya da İptal edildi.
- **Eklemek** için listedeki **+** düğmesini kullanın: Enter görevi ekler ve alan bir sonraki görev için açık kalır, ⇧ Enter görevi ekleyip açıklamasını açar, Esc alanı kapatır.
- Bir görevi kendi satırında **düzenleyin**: kalem simgesi, çift tıklama ya da **E** tuşu. Açıklama, Notlar'daki düzenleyicinin aynısıdır. Başlıkta Enter ya da ⌘/Ctrl+Enter kaydeder; Esc vazgeçer ve **Geri al** seçeneği sunar. Sayfadan ayrılmak ya da uygulamadan çıkmak, yazdıklarınızı kaydeder.
- **Bir görevin işlemleri**, imleci üzerine getirdiğinizde tarihinin yanında görünür. Dar pencerede ya da dokunmatik ekranda ⋯ menüsündedir.
- **Seçili görevde tuşlar:** ↑ ↓ görevden göreve geçer, → işlemlerine gider. **E** düzenler, **P** önceliği, **S** durumu, **D** tarihi ayarlar, **A** alt görev ekler, **L** not bağlar, **T** etiketlerini açar, **Delete** siler (iki kez basın).
- **Alt görevler:** bir görevde **Alt görev ekle** komutunu kullanın ya da bir görevi başka bir görevin ortasına sürükleyin. Görevin önündeki ok alt görevleri açıp kapatır. Her alt görevin kendi durumu, tarihi ve açıklaması vardır. Üst görevi taşımak ya da arşivlemek alt görevleri de götürür; silmeden önce sorulur ve **Geri al** her şeyi geri getirir.
- **Hızlı ekle** (yüzen + düğmesi) her sayfadan görev ya da not oluşturur.
- **Yinelenen hatırlatıcılar** (her gün / her hafta / her ay), uygulama arka plandayken masaüstü bildirimi olarak gelir.

### Notlar

- İki bölmeli düzen: solda liste, sağda düzenleyici. Genişliği ayarlamak için aradaki ayırıcıyı sürükleyin (220–560 px).
- Masaüstünde, düzenleyiciyi tam genişlikte kullanmak için liste başlığındaki **←** ile kenar çubuğunu gizleyin; not başlığındaki **☰** geri getirir.
- Varsayılan görünüm **Önizleme**'dir; biçimlendirme araç çubuğu için **Yaz**'a geçin.
- Önemli notları **En üste sabitle** ile sabitleyin; sabitlenenler arasında sürükleyerek sıralamak için **Elle** sıralamayı seçin.
- **Notun içinde:** bloklar için `/` yazın, biçim balonu için metin seçin, bir görseli büyütmek için çift tıklayın, bir bağlantıyı açmak için **⌘-tıklayın** (Windows'ta **Ctrl+tıklama**).
- Bir notu listesi içinde yeniden sıralamak için **sürükleyin** (bu, sıralamayı **Elle** yapar); başka bir listeye taşımak için o listenin üzerine bırakın.
- **Listelerinizi sıralayın:** bir listeyi sürükleyin, sağ tıklayıp **Yukarı taşı** / **Aşağı taşı** seçin ya da listeye odaklanıp **⌥↑** / **⌥↓** (Windows'ta **Alt+↑** / **Alt+↓**) tuşlarına basın. Liste, yanındaki listeler arasında alt listeleri ve notlarıyla birlikte yer değiştirir; başka bir listenin içine koymak için **Taşı** komutunu kullanın. Yeni listeler yine en üstte başlar.
- **Başlık**: bir notun ilk satırı onun başlığıdır. Kendi başlığıyla gelen bir not (içe aktarılan dosya, Araçlar'dan taşınan sekme, yapay zekâ özelliğinin kaydettiği metin) bu başlığı metnin üstünde gösterir ve siz yazarken korur. Oradan değiştirebilirsiniz; boş bırakırsanız ilk satır yeniden başlık olur.
- Hassas notları **Notu kilitle** komutuyla, Notlar parolasıyla kilitleyin (PBKDF2 → AES-256-GCM). Kilit notun metnini korur, başlığını, etiketlerini ve ekli dosyalarını korumaz. **Hesap parolamla kurtarmayı aç** seçeneğini açık bırakırsanız kilitli notları hesap parolanız da açar: Cadence Notlar parolasını sorduğunda **Parolayı mı unuttunuz?** düğmesini kullanın. Bu seçenek kapalıysa, parolasını unuttuğunuz notlar bir daha açılamaz.
- **Sürüm geçmişi** (masaüstü): bir nottaki saat simgesini açarak önceki sürümlere göz atın ve geri dönün.
- **Yapışkan notlar** (macOS masaüstü uygulaması): **Masaüstüne sabitle** (not başlığındaki yapışkan not simgesi ya da listede nota sağ tıklama), notu masaüstünüzde, her Space'te görünen küçük bir pencere olarak gösterir. Yapışkan not, notu salt okunur gösterir; içindeki görev kutularını işaretleyebilirsiniz; çift tıklama ya da **Cadence'te aç** notu Cadence'te açar. En fazla 8 not sabitlenebilir; kilitli notlar sabitlenemez. Yapışkan notun yeri, boyutu ve rengi yalnızca bu Mac'te hatırlanır ve çalışma alanınızın parçası değildir. Cadence kilitliyken tüm yapışkan notlar gizlenir ve içleri boşaltılır. En son eski markdown biçiminde kaydedilmiş bir not, Cadence'te bir kez düzenlenene kadar görev kutularını salt okunur gösterir. **⌘H** (**Cadence'i Gizle**) ve **Diğerlerini Gizle** yapışkan notları da gizler.

### Etiketler

Etiketler, notları ve görevleri listelerden bağımsız olarak bir araya getirir. İkisi de aynı renkli etiketleri kullanır; bir notta ya da görevde birden çok etiket olabilir.

- **Eklemek ya da kaldırmak için:** açık notta metnin üstündeki **Etiket ekle** düğmesini, seçili bir ya da daha çok notta sağ tıklayıp **Etiketler…** seçeneğini, görevde **T** tuşunu ya da ⋯ → **Etiketler…** seçeneğini kullanın. Yazarak arayın; olmayan bir ad yazarsanız yeni etiket oluşur.
- **Bir etiketi taşıyan her şeyi görmek için:** etiketi **Etiketler** sayfasında (kenar çubuğu), bir görevde, açık notta ya da ⌘K ile seçin. Notlar ve görevler orada bir arada durur; **Arşivdekileri göster** arşivdekileri de ekler.
- **Listeyi filtrelemek için:** notların üstündeki etiket düğmesini ya da Yapılacaklar'da aramanın yanındaki **Etiketler** düğmesini kullanın. Birden çok etiket seçerseniz yalnızca hepsini taşıyanlar görünür; en az birini taşıyanları görmek için seçicide **Herhangi biri**'ni seçin. Bir etiketin yanındaki göz (ya da ⇧ Enter) o etiketi taşıyanları gizler. Aramanın altındaki satır neyin gösterildiğini söyler, örneğin *Yalnızca: Ada veya Baskı · Hariç: Fikir*; × bir etiketi filtreden çıkarır. Bu sırada eklediğiniz not ya da görev, filtre tam olarak hangi etiketleri istiyorsa onları alır; birkaç etiketten *herhangi biri* seçiliyken hiçbir etiket almaz ve filtreyi değiştirene kadar görünür kalır. Hariç tutulan bir etiket hiçbir zaman eklenmez. *Tümünü tamamla* ve *Kapananları sil* listenin tamamına uygulandığı için, arama ya da bir filtre bu işlemlerin değiştireceği bir görevi gizlediği sürece bekler. Filtre hatırlanmaz; yeni bir liste oluşturduğunuzda da temizlenir. Yapılacaklar'daki arama ve ⌘K, etiket adlarını da bulur.
- **Önceliğe göre filtrelemek için (Yapılacaklar):** **Filtreler** → *Öncelik*: Acil, Yüksek, Normal ve Düşük'ten bir ya da birkaçını seçin. Önceliği olmayan görev Normal sayılır. Seçtikleriniz aramanın altında, her biri kendi ×'iyle görünür kalır. Tek bir öncelik seçiliyken eklenen görev o önceliği alır; birkaçı seçiliyken hiçbirini almaz ve filtreyi değiştirene kadar görünür kalır. Etiket filtresi gibi bu da hatırlanmaz.
- **Ad ve renk değiştirme, silme:** Etiketler sayfasındadır. Bir etiketi silmek onu notlardan ve görevlerden kaldırır, hiçbirini silmez; **Geri al** etiketi yerine koyar.
- Kilitli bir notun etiketleri, başlığı gibi, kilidi açmadan okunabilir. Hızlı not ve hızlı ekleme pencerelerinde etiket alanı yoktur; etiketi sonradan ekleyin.

### Notlardaki dosyalar

- **Dosya eklemek** için notun araç çubuğundaki **ataç düğmesini** kullanın, dosyayı yapıştırın ya da notun üzerine bırakın. Bir dosya en fazla 25 MB, ekli dosyaların tümü birlikte en fazla 500 MB olabilir. Bırakılan `.md`, `.txt` ya da `.html` dosyası ek olmak yerine yeni not olarak açılır; böyle bir dosyayı eklemek için düğmeyi kullanın.
- **Aç** (masaüstü), belgeleri, resimleri, ses ve videoları bilgisayarınızın onlar için kullandığı programda gösterir. Bu bir **salt okunur kopyadır**: orada yapılan değişiklikler nota kaydedilmez. Kopya şifrelenmez; Cadence kopyayı kilitlendiğinde, çıkış yaptığınızda ve uygulamadan çıktığınızda siler.
- **Kopyasını kaydet**, dosyayı seçtiğiniz yere koyar. Programlar, betikler, web sayfaları, arşivler ve makro içerebilen Office dosyaları yalnızca kaydedilebilir, nottan açılamaz: böyle bir dosyanın nereden geldiğinden emin olun.
- Dosyayı nottan diğer metinler gibi **silin**. Geri al dosyayı geri getirir; dosyanın kendisi (görsel de olsa) hiçbir not ya da kayıtlı sürüm onu en az 7 gündür kullanmıyorsa silinir.
- Dosyalar otomatik yedeklere, günlük yedeklere ve **Yedeği dışa aktar** dosyasına dahildir; bu yüzden büyük dosyalar bu yedeklerin her birini büyütür (otomatik yedekler dosyaları paylaşır). Tarayıcı 250 MB'tan büyük bir yedeği içe aktaramaz; masaüstü uygulaması aktarabilir. Google Drive eşitlemesi görselleri ve dosyaları yüklemez.
- Cadence'in eski bir sürümü yalnızca dosyanın adını gösterir. Dosya korunur.

### Finder'dan dosya açma (Dosya modu, masaüstü uygulaması)

Bir `.md`, `.markdown` ya da `.txt` dosyasına çift tıklayıp Cadence'i seçin (Finder'da **Birlikte Aç → Cadence**), dosyayı Cadence simgesinin üzerine sürükleyin ya da **Dosya → Dosya Aç…** (**⌘O**) komutunu kullanın. Dosya **Dosya modunda** açılır: dosyanın kendisini düz metin olarak düzenlersiniz; Markdown için yanında canlı önizleme vardır (**Önizleme** onu kapatır). Çalışma alanınıza hiçbir şey eklenmez.

- **⌘S ile kaydedin** (ya da **Kaydet**). Cadence dosyayı hiçbir zaman kendiliğinden kaydetmez. Adın yanındaki nokta, kaydedilmemiş değişiklikler olduğunu gösterir. Satır sonları, bayt sırası işareti ve karakter kodlaması olduğu gibi kalır.
- Cadence yazmadan önce dosyanın önceki sürümünün bir kopyasını kendi veri klasöründe saklar (dosya başına son 5 sürüm ve her zaman ilki: dosyanın Cadence ilk kez değiştirmeden önceki hâli). Bu kopya alınamazsa dosya kaydedilmez.
- Bu kopyalar yalnızca dosya açıkken vardır. Dosyayı kapattığınızda, Cadence penceresini kapattığınızda, çıkış yaptığınızda, başka bir hesap giriş yaptığında ya da Cadence'ten çıktığınızda silinir; bir çökmeden kalanlar Cadence'in bir sonraki açılışında silinir. Pencere yeniden yüklenirse ya da sayfası çökerse kopyalar, o dosyayı yeniden kapatana, çıkış yapana ya da uygulamadan çıkana kadar kalır.
- Tek bir istisna var: bir kaydetme yarıda kaldıysa (ya da Cadence kaydetmenin ortasında kapandıysa) ve dosya sizdeki hâli olmayabilirse, kopyaları siz silene kadar, sonraki kaydetmelerden sonra bile korunur. Aynı dosyayı aynı hesapla yeniden açın: Cadence bir kaydetmenin yarıda kaldığını söyler ve **Yedekler** bölümünde önceki sürüm durur; **Kurtarma kopyasını sil** bu kopyaları bırakır.
- **Yedekler** (üst çubuk) bu kopyaları zamanlarıyla listeler: *Kaydetmeden önceki dosya* ve diskteki sürümü yüklediğinizde saklanan *Metniniz* (dosyanın sürümlerinden son 5'i ve ilki; metninizin ise dosyayı kapatana kadar her kopyası). **Metnimi yeni dosya olarak kaydet…** sonrasında özgün dosyanın kopyaları listede kalır. Okumak için birini seçin; **Kopyala** metnini panoya alır, **Yeni dosya olarak kaydet…** onu yeni bir dosyaya yazar. Açık dosya değişmez.
- Dosya, siz açtıktan sonra **diskte değiştiyse** (başka bir uygulama kaydettiyse) Cadence dosyanın üzerine yazmaz. **Metnimi yeni dosya olarak kaydet…**, **Farkları göster** ya da **Diskteki sürümü yükle** seçeneklerinden birini seçin (son seçenekte metniniz önce **Yedekler** bölümüne gider ve bu dosyayı kapatana, pencereyi kapatana, çıkış yapana ya da Cadence'ten çıkana kadar orada kalır).
- Kaydetme, dosyayı yeni bir kopyayla değiştirir. İzin bitleri korunur; macOS'ta Finder etiketleri, diğer genişletilmiş öznitelikler ve erişim denetim listeleri (ACL) de korunur. Bunlar kopyalanamazsa dosya yine de kaydedilir, ama onlarsız. Sahip bilgisi ve oluşturulma tarihi korunmayabilir. Klasör yeni dosya oluşturmaya izin vermiyorsa Cadence doğrudan dosyanın içine yazar; bu yarıda kalırsa önceki sürümü hemen geri koyar (koyamazsa size söyler: önceki sürüm o zaman **Yedekler** bölümündedir).
- Cadence dosyayı yazmadan hemen önce denetler; ama başka bir uygulama aynı dosyayı tam o anda kaydederse onun değişikliğinin üzerine yazılabilir. Cadence'in değiştirdiği sürüm **Yedekler** bölümündedir.
- Bazı dosyalar nedeni gösterilerek **salt okunur** açılır: yazma izniniz olmayan bir dosya, diskte birden fazla adı olan bir dosya (hard link), farklı satır sonlarını karışık kullanan bir dosya ya da Cadence'in birebir geri yazamayacağı bir metin.
- **Not olarak içe aktar**, ekrandakinden yeni bir not oluşturur. Dosya değişmez.
- Dosya modu geçicidir: bir dosya yalnızca sayfası ekrandayken açıktır. Sayfadan herhangi bir şekilde ayrılmak (**Kapat**, başka bir sayfa, **Geri**, başka bir dosya açmak) dosyayı kapatır; kaydedilmemiş değişiklikler varsa Cadence önce **Kaydet / Kaydetme / Vazgeç** diye sorar. **Vazgeç** ya da başarısız olan bir kaydetme sizi metninizle birlikte dosyaya geri götürür (yeni açtığınız dosya ise **Bunlar da açıldı** altında bekler). Cadence'ten çıkmak, pencereyi kapatmak ve **çıkış yapmak** da aynı soruyu sorar; ardından çıkış yapılamazsa bıraktığınız hiçbir şey silinmez ve dosyalarınız olduğu gibi açık kalır. Cadence kilitliyken kaydedemezsiniz: önce kilidi açın ya da **Kaydetme** / **Vazgeç** seçin.
- **Diskteki sürümü yükle** sonrasında önceki metniniz yalnızca **Yedekler** bölümündedir ve dosya kapanınca silinir. Bu yüzden dosyadan ayrılmak, uygulamadan çıkmak, pencereyi kapatmak ya da çıkış yapmak, kaydedilmemiş bir şey olmasa bile önce bunu sorar: **Yedekleri aç** (dosyada kalırsınız), **Sil ve kapat** ya da **Vazgeç**. Kaydedilmemiş değişiklikler de varsa önce **Kaydet / Kaydetme / Vazgeç** gelir; **Kaydetme** önceki metni silmez, onun için ayrı soru ardından gelir.
- Kaydetmesi yarıda kalmış bir dosyanın kaydetmesi bir kez daha tamamlanmazsa dosyadaki uyarı bunu söyler ve o dosyanın bir kaydetmesi başarılı olana kadar **Kurtarma kopyasını sil** kapalı kalır.
- Birkaç dosyayı aynı anda açtığınızda ilki açılır, diğerleri **Bunlar da açıldı** altında (sağ altta) bekler; açmak için birine tıklayın.
- Önceden kapattığınız bir dosyaya **Geri** ya da bir bağlantıyla dönerseniz, kısa bir uyarıyla daha önce bulunduğunuz sayfaya gidersiniz: dosyayı Finder'dan yeniden açın.
- Açtığınız dosyalar onları açan hesaba aittir; bu Mac'te giriş yapan başka bir hesap onları hiçbir zaman görmez.
- Cadence kilitliyken açtığınız dosya, kilidi açana kadar bekler; o zamana kadar okunmaz.
- Markdown önizlemesi internetten ya da diskinizden hiçbir şey yüklemez: görseller yalnızca dosyanın içine gömülüyse (`data:` görselleri) gösterilir; değilse açıklamaları gösterilir.

### Geliştirici araçları: Belge ve JSON / YAML

**Geliştirici araçları** altındaki karalama alanları. Not ya da görev değildirler, ama diğer her şey gibi çalışma alanınızla birlikte kaydedilirler.

- **Belge** ve **JSON / YAML** sekmelerle çalışır: **＋** sekme ekler, çift tıklama (ya da **F2**) yeniden adlandırır, **←/→** sekmeler arasında geçer. İçeriği olan bir sekmeyi kapatmadan önce sorulur.
- **JSON / YAML** düğmeleri metnin ne olduğunu gösterir; ötekine tıklamak metni dönüştürür. Bir şey aktarılamayacaksa (örneğin YAML yorumları) Cadence önce sorar; *Vazgeç* metni ve dili olduğu gibi bırakır, **⌘Z** dönüştürmeyi geri alır. JSON sekmesine yapıştırılan YAML'ın yalnızca etiketi düzeltilir; söz dizimi hatası olan metin dönüştürülmez. **Karşılaştır**'ın her iki tarafının kendi dili vardır.
- **Notlara taşı**, açık sekmeyi nota çevirir ve Geliştirici araçları'ndan kaldırır. Bir liste seçin ya da listesiz bırakın. JSON / YAML sekmesi, kod bloğu içeren bir not olur.
- **⌘S** hemen kaydeder. **⇧⌘S** açık sekmeyi dosya olarak kaydeder: kaydetme penceresinde istediğiniz uzantıyı yazın (Belge: `.md`, `.txt` ya da `.html`; JSON / YAML: herhangi biri).
- Not listeleri sarı klasörle gösterilir.

### Ajanda

- Önümüzdeki yedi günün hatırlatıcılarını, son tarihlerini ve yinelenen görevlerini, ayrıca **Gecikmiş** olanları gösteren salt okunur bir takvim.
- İlgili nota ya da göreve gitmek için bir güne ya da kayda tıklayın.

### Planlama

- **Planlama** (kenar çubuğu) kişisel Eisenhower matrisinizdir: görevleri aciliyetine ve önemine göre **Hemen yap**, **Zaman ayır**, **Devret** ya da **Yapma** kutularına sürükleyin.
- Görevler kişisel yapılacaklar listelerinizden gelir; matris ayrı bir kopya değil, bir görünümdür.
- Kaç görev planlayacağınızın sınırı yoktur. **Bugünün odağı** en fazla 10 görev alır. Alt görev kendi başına bir karttır ve üst görevinin adını gösterir.

### Kişiler ve ekipler

- Çalışma arkadaşlarınızı **ekiplerde** toplayın. Her ekibin bir karalama alanı ve süregiden bir gündemi vardır.
- **1:1 modu**, her kişinin çalışma alanında (Me, yönetici, bir üst yönetici ve ekip listesi) ortak bir toplantı gündemi tutar. **Şablon uygula** iki dilli (EN/TR) bir taslak ekler; **Rehber**, iki tarafı da eşit gören bir çalışma notu açar (söz süresini dengeleyin, durum bilgisini başka yerde tutun, önceden hazırlanın, açık konuşun, sorumlularla ayrılın). Bu iki düğmenin adı, seçtiğiniz şablon dilini izler (İngilizcede *Apply template* ve *Guide*). İşaretlenmemiş `- [ ]` maddeleri arşivlediğinizde bir sonraki gündeme taşınır.
- Kişi sayfasındaki **Zaman çizelgesi**, değerlendirmelere hazırlanmanıza yardım eder.

### İstatistikler

- **İstatistikler → Genel bakış**: tamamlanma oranı, oluşturulan ve tamamlanan görev grafiği, ekip bazında performans.
- **İstatistikler → Çalışma özeti**: neyin ne zaman değiştiğini gösteren, tamamen yerel, zaman sıralı bir çalışma raporu. Biten ve iptal edilen görevler, arşivledikten sonra da bitirdiğiniz tarihte, *Arşivde* işaretiyle burada kalır.

---

## Aktif ve arşivlenmiş

Notlar ve yapılacaklar kenar çubuğunda **Aktif | Arşivlenenler** seçimini destekler:

| İşlem | Ne olur |
|--------|----------------|
| **Arşivle** | Kaydı aktif görünümlerden ve (notlarda) ⌘K aramasından gizler. Veriler çalışma alanı dosyanızda kalır. |
| **Arşivlenenler** | Göz atmak ya da arşivden çıkarmak için seçimi Arşivlenenler'e getirin. |
| **Sil** | Kalıcı olarak kaldırır (onay istenir). |

Arşivlenen kayıtlar, siz silene kadar **Ayarlar → Depolama ve önbellek → Veri içeriği** hesabına dahil olmaya devam eder. Geçmişi kaybetmeden ortalığı toplamak için arşivi kullanın.

---

## Hesap kurtarma kodları

Kurtarma kodları **isteğe bağlıdır** ve **yalnızca bu cihazda geçerlidir**; bir kripto cüzdanının kurtarma ifadesi gibi düşünün.

| Konu | Ayrıntı |
|-------|--------|
| **Ne zaman oluşturulur** | İlk kayıtta (karşılama turunda) ya da istediğiniz zaman **Ayarlar → Kurtarma kodları** bölümünden. |
| **Ne işe yarar** | Hesap parolanızı unutursanız, şifreli verileri silmeden **hesap parolanızı** bu makinede sıfırlamanızı sağlar. |
| **Ne yapmaz** | Başka cihazlarla ya da Cadence sunucularıyla eşitlenmez. |
| **Parola değiştirildikten sonra** | Eski kodlar silinir; Ayarlar'dan yeni bir set oluşturun. |
| **Parolayı unuttuysanız** | Giriş ekranında **Kodlarla kurtarın** → **Hesabı kurtar** sayfasında e-postanızı, 8 kodun tamamını ve yeni bir parolayı girin. |

**Bu Mac'te sakla (isteğe bağlı, macOS uygulaması):** kodlar gösterilirken *Bu Mac'te sakla*, onları Mac'in Secure Enclave'iyle kilitli olarak burada da saklar. Hem parolayı hem kodları kaybederseniz, kurtarma sayfası Touch ID'den ya da Mac parolanızdan sonra bu kopyayı kullanabilir. Zaten bir hesabınız varsa **Ayarlar → Kurtarma kodları** bölümünden yeni bir set oluşturup bu seçeneği orada seçin; yenilerini onayladığınızda eski kodlar çalışmaz olur. Touch ID ya da Mac parolasıyla onay verebilen herkes, PIN ayarlı olsa bile bu kopyayı kullanabilir ve Mac'le birlikte bu kopya da kaybolur; bu yüzden kodları başka bir yere de kaydedin. Apple silicon ya da T2 çipli bir Mac gerekir.

**Hatırlatma:** Cadence'te herhangi bir şeyiniz varsa ama kaydedilmiş kodunuz ve son 30 güne ait Cadence dışında bir yedeğiniz yoksa, bir uyarı bandı bunu söyler. *Sonra* onu iki hafta gizler. Çıkış yapmadan önce sorulur, çünkü çıkıştan sonra notlarınızı yalnızca parola açar.

**Cadence önceki parolanızı mı soruyor?** Parolanızı 2026.10.82, 2026.10.83 ya da 2026.10.84 sürümüne geri döndüğünüz sırada değiştirdiniz ya da sıfırladınız; bu da görselleri, ekli dosyaları ve not sürümlerini bir önceki parolayla kilitli bıraktı. **Bunları aç** düğmesine basın ve o değişiklikten önceki parolanızı (ya da kurtarma kodlarınızı) girin. İkisini de bilmiyorsanız **Sonra**'yı seçin: hiçbir şey silinmez.

**Parolayı da kodları da mı kaybettiniz?** README'deki *I forgot my account password* bölümüne bakın. Cadence'te hâlâ oturumunuz açıksa çıkış yapmadan önce bir yedek dışa aktarın.

**Önemli:** Kodları güvenli bir yerde saklayın (parola yöneticisi ya da çıktı). Cadence kodların düz hâlini hiçbir zaman saklamaz; yalnızca şifreli bir zarfını saklar. Kodları yeniden oluşturduğunuzda, yeni seti kaydettiğinizi onaylayana kadar önceki set geçerli kalır.

---

## Yedekler ve kurtarma

Her şey **Ayarlar → Veri ve yedek → Yedekleme ve kurtarma** altındadır. Gördüğünüz düğmeler platformunuza göre değişir (masaüstü, tarayıcı ya da telefon).

### Otomatik yedekler (yalnızca masaüstü)

Cadence açılışta, girişte ve kaydetmelerden önce **en fazla 50 dönüşümlü otomatik yedek** (varsayılan) tutar. İçe aktarma, geri yükleme, parola değişikliği ya da hesap kurtarmadan önce alınan güvenlik kopyaları **ayrı** tutulur (en yeni 50 tanesi); böylece düzenli yedekler onları hiçbir zaman dışarı itmez. Doğru yedeği seçebilmeniz için her yedekte ekip / görev / not sayıları gösterilir.

- **Kaç tane saklanacağı:** **Kaç yedek saklansın** altında 10 / 20 / 30 / 50 düzenli yedek ve 3 / 7 / 14 / 30 günlük yedek klasörü seçebilirsiniz. Görseller ve dosyalar yedekler arasında paylaşılır ve diskte az yer kaplar; her günlük klasör ise bunların tam bir kopyasını tutar, bu yüzden disk kullanımını belirleyen ayar odur.
- **Bir değeri düşürmek eski yedekleri siler.** Cadence kaç yedeğin silineceğini söyler ve onayınızı bekler; Vazgeç hiçbir şeyi değiştirmez. En yeni yedek her zaman korunur; bir değeri yükseltmek hiçbir şeyi silmez.

- **Geri yükle** her zaman önce *mevcut* durumunuzun bir yedeğini alır; kötü giden bir geri yüklemeyi geri alabilirsiniz.
- **Veri klasörünü aç**, Cadence veri klasörünü Finder'da / Explorer'da açar.
- Bir yedek satırındaki **Göster**, o dosyayı işletim sisteminin dosya yöneticisinde gösterir.

### Elle dışa ve içe aktarma

**Ayarlar → Veri ve yedek → Yedekleme ve kurtarma** bölümünde tek bir **Yedeği dışa aktar** ve tek bir **Yedeği içe aktar** vardır.

- **Yedeği dışa aktar** tek bir `.zip` dosyası kaydeder. Masaüstü uygulamasında her şeyi içerir: notlar, görevler, ekipler, ayarlar, **tüm görseller ve ekli dosyalar** ve **not sürüm geçmişi**. Tarayıcıda notları, görevleri, ayarları, görselleri ve dosyaları içerir (sürüm geçmişi yalnızca masaüstü uygulamasında vardır). Yapay zekâ anahtarları hiçbir zaman dahil edilmez ve dosya **şifrelenmez**; bu yüzden onu kimseyle paylaşmayın.
- **Yedeği içe aktar** dosyayı açar ve **önce içinde ne olduğunu gösterir** (kaç not, görev, görsel ve geçmiş sürümü olduğunu ve ne zaman oluşturulduğunu). Ardından seçim yaparsınız:
  - **Buradakilere ekle** (varsayılan): şu anda olan her şeyi korur ve eksik olanları ekler. Hiçbir şeyin üzerine yazılmaz, hiçbir şey silinmez. Aynı dosyayı iki kez içe aktarmak hiçbir şeyi değiştirmez.
  - **Buradakileri bu yedekle değiştir**: notlarınız, görevleriniz ve ayarlarınız tam olarak bu yedekteki gibi olur. Önce mevcut verilerinizin bir güvenlik kopyası kaydedilir ve *Otomatik yedekler* bölümünden geri yüklenebilir.
- İçe aktarma sırasında Cadence kapanır ya da bilgisayar durursa, bir sonraki açılışta bu söylenir ve **İçe aktarmayı tamamla** önerilir (masaüstü). O arada yazdıklarınız olduğu gibi kalır.
- İçe aktarmadan sonra Cadence neyin geri geldiğini söyler. Bazı görseller ya da geçmiş geri getirilemediyse bunu söyler ve notlarınızın ve görevlerinizin geri yüklendiğini belirtir.

**Gelişmiş** altında (masaüstü): çok büyük kitaplıklar ya da eski sürümlerin oluşturduğu klasörler için *Klasör olarak dışa aktar* ve *Yedek klasörünü içe aktar*, ayrıca *JSON olarak dışa aktar* (yalnızca metin: görsel yok, geçmiş yok).

Eski sürümlerin oluşturduğu yedekler (taşınabilir ZIP, tam yedek klasörü, JSON) eskisi gibi içe aktarılır. Bir yedek klasörünü bilgisayarınızın kendi "Sıkıştır" komutuyla ZIP'leyip onu da içe aktarabilirsiniz.

**Hesaplar arası ipucu:** verilerinizi ikinci bir hesaba taşımak için birinci hesaptan bir yedek dışa aktarın ve ikinci hesapta içe aktarın.

### Tarayıcı (PWA)

- Yedeği dışa ve içe aktarma (`.zip` ya da yalnızca metin içeren JSON) tarayıcıda çalışır.
- Diskte otomatik yedek yoktur; düzenli olarak dışa aktarın. Site verilerini temizlemek çalışma alanınızı siler.
- Not sürüm geçmişi yalnızca masaüstü uygulamasında tutulur (ve yedeklenir).

### Güncellemeden sonra veriler yanlış görünüyorsa

1. Açılışta (gösteriliyorsa) sarı **bütünlük uyarısına** bakın; kurtarmaya bağlantı verir.
2. **Yedekleme ve kurtarma** bölümünü açın ve yedeklerdeki sayıları karşılaştırın (masaüstü).
3. Beklediğiniz sayıları gösteren en yeni yedeği geri yükleyin.
4. Boş görünen yapılacaklar için: **Arşivlenen listeleri göster** seçeneğini açın; o yedekte tüm listeler arşivlenmiş olabilir.

---

## Güvenli güncelleme (veri kaybı olmadan)

Cadence, **mevcut kullanıcıların hiçbir zaman taşımaya zorlanmaması** için tasarlanmıştır:

- Yeni alanlar (`recoveryEnvelope`, ekler, not sürümleri) **isteğe bağlıdır**; eski çalışma alanı dosyaları değişmeden yüklenir.
- Kurtarma kodları ya da taşınabilir yedekler için **şema sürümü yükseltmesi gerekmez**.
- **Geliştirici araçları → Belge** sekmeleri yeni, isteğe bağlı alanlardır; mevcut tek belgeniz ilk sekme olur ve eski alana dokunulmaz, böylece eski bir sürüme dönseniz bile belgeniz orada olur.
- İçe aktarma her zaman `normalizeData()` üzerinden geçer ve yerine koymadan önce mevcut durumunuzun yedeğini alır (masaüstü).
- Güncellemeden sonra bir şey yanlış görünüyorsa **Yedekleme ve kurtarma** bölümünü kullanın; dosyaları elle silmeyin.

### Beta sürümler (masaüstü)

**Ayarlar → Hakkında → Otomatik güncellemeler** bölümünde iki seçenek var: **Yalnızca kararlı sürümler** (varsayılan) ve
**Kararlı ve beta sürümler**. Beta sürüm, kararlı sürümden önce gelir ve hata içerebilir; yüklemeden önce bir yedek dışa aktarın.

- Beta bir kurulumda beta seçeneği işaretli gelir. Kararlı bir sürüme güncellendikten sonra, beta seçeneğini kendiniz
  işaretlemediyseniz yalnızca kararlı sürümler gelir.
- Beta seçeneği işaretliyken, herkese açılmadan önce bir kararlı sürüm de size sunulabilir.
- **Yalnızca kararlı sürümler** seçeneğine dönmek hiçbir zaman daha eski bir sürüm yüklemez: daha yeni bir kararlı sürüm
  çıkana kadar kullandığınız sürümde kalırsınız. Daha eski bir kararlı sürüme dönmek için bir yedek dışa aktardıktan sonra
  o sürümün `.dmg` dosyasını elle yükleyin.
- İndirilmiş bir beta, Cadence kapanınca yine de yüklenir; ekranda bu yazar. İndirilmekte olan bir beta durdurulur.

### Yenilikler

Masaüstü uygulama bir güncellemeden sonra, oturumunuz açıkken ve bir işle meşgul değilken, önceki sürümünüzden bu yana
nelerin değiştiğini bir kez gösterir; en yeni sürüm en üstte. Aynı sürüm için yeniden açılmaz. İstediğiniz zaman
**Ayarlar → Hakkında → Uygulama sürümü → Yenilikler** ile yeniden açabilirsiniz (web uygulamasında: **Web uygulaması
sürümü**). Sürüm notları İngilizcedir ve internet olmadan da açılır; tüm liste web sitesindeki What's new sayfasındadır.
Kararlı bir kurulum kararlı sürümleri, beta bir kurulum beta sürümleri de gösterir.

---

## Depolama (masaüstü)

**Ayarlar → Depolama ve önbellek** şunları gösterir:

- **Veri içeriği**: alanlara göre tahmini JSON boyutu (notlar, görevler, ekipler, ayarlar).
- **Şifreli çalışma alanı dosyaları**: diskteki toplam boyut (otomatik yönetilir).
- **Yedekler**: dönüşümlü otomatik yedek klasörünün boyutu.
- **Tarayıcı önbelleklerini temizle**: yalnızca Chromium önbelleğini boşaltır; görevlere, notlara, anahtarlara ya da yedeklere hiçbir zaman dokunmaz.

---

## Verileri cihazlar arasında taşıma

Cadence'in bir eşitleme hizmeti yoktur. Yerel ağ üzerinden canlı eşleştirme ve Google Drive eşitlemesi kaldırıldı.

- **Çevrimdışı cihaz aktarımı**: taşınabilir bir yedek dosyası dışa aktarın (düz bir ZIP'tir, **şifrelenmez**; bu yüzden kimseyle paylaşmayın), diğer cihaza götürün (AirDrop / Dosyalar / USB) ve orada içe aktarın (*Ayarlar → Veri ve yedek → Yedeği içe aktar → Buradakilere ekle*). Yalnızca ekler, hiçbir şey kaybolmaz; bulut yok, cihazlar arasında ağ bağlantısı yok.
- Birleştirme, hedef cihazdakini korur. Aynı kayıt iki cihazda da düzenlendiyse hedef cihazdaki kopya kalır. Silmeler aktarılmaz.

---

## Yapay zekâ (isteğe bağlı)

**Ayarlar → Entegrasyonlar → Yapay zekâ asistanı**

- **Kendi yapay zekâ ağ geçidinizi bağlayın** (bir yönlendirici, proxy ya da model sunucusu; şirketinizin işlettiği biri de olabilir). Onu işleten kişiden üç bilgi alıp girin: **ağ geçidi adresi** (genellikle `/v1` ile biter, örneğin `https://gateway.example.com/v1`), gerekiyorsa bir **API anahtarı** ve ağ geçidinin listelediği biçimiyle birebir **model** adı. *Kaydet*'e, ardından *Bağlantıyı dene*'ye basın.
- **Daha önce Anthropic, OpenAI ya da Gemini'yi doğrudan kullandıysanız:** bu seçenekler kapatıldı. Ekran bunu söyler; anahtarınız kullanılmadan bu cihazda kalır ve Cadence onun yerine başka bir bağlantıya hiçbir şey göndermez. Yapay zekâyı yeniden kullanmak için bir ağ geçidi kurun ya da *Kayıtlı anahtarı sil* düğmesine basın.
- **1:1 notları ve geri bildirimler, siz izin vermedikçe dışarıda kalır.** *Yapay zekâ 1:1 notlarını ve geri bildirimleri okuyabilir* anahtarı bunları, bir kişinin kendi görevleri ve hedefleri üzerindeki Yapay zekâya sor'u ve geri bildirimi yeniden yazmayı kapsar. Bu bilgisayarda çalışan bir modele varsayılan olarak izin verilir (o adres, isteği bir bulut sağlayıcıya ileten bir yönlendiriciyse anahtarı kapatın).
- **Deneme, yapılandırılmış yanıtların iyi çalışmayacağını söylüyorsa**, bunlara ihtiyaç duyan araçlar (Görevleri çıkar, Sorgula, Adımlara böl, geri bildirimi yeniden yazma) o bağlantıda engellenir. Modelin bunu yapabildiğini biliyorsanız *Deneme başarısız olsa da Görevleri çıkar gibi araçlarda kullan* seçeneğini açın.
- **Diğer seçenekler**, daha fazlasına ihtiyaç duyan ağ geçitleri içindir. Ağ geçidinizi işleten kişi aksini söylemedikçe kapalı bırakın.
  - **API biçimi**: *OpenAI Chat Completions* (varsayılan ve en yaygın olanı), *OpenAI Responses*, *Anthropic Messages* ya da *Google Gemini*. Ağ geçidiyle zaten kullandığınız araçlar (Codex, OpenCode, …) genellikle hangi sağlayıcı türünü kullandıklarını söyler.
  - Anahtarın gönderildiği başlık (örneğin `api-key` ya da `x-api-key`), anahtarın `Bearer <key>` olarak mı, tek başına mı gönderildiği ya da hiç başlık olarak gönderilmediği, kiracı kimliği gibi ek başlıklar (her satıra bir `Name: value`) ve ağ geçidiniz standart yolu kullanmıyorsa istek yolu. Yol bir `?query` ile bitebilir (örneğin `?api-version=2024-02-01`); `{model}` ve `{apiKey}` model adıyla ve anahtarınızla değiştirilir. Oradaki bir satır, isteklerin gittiği adresi tam olarak gösterir.
  - Görsel okuma ve canlı yanıt denemeleri, ayrıca anlama göre arama için isteğe bağlı model.
- **Birden fazla ağ geçidi kullan** daha fazla bağlantı ekler (örneğin bir şirket ağ geçidi ve yerel bir Ollama) ve hangisinin *Notlar ve görevler* için, hangisinin *Bir kişinin 1:1 notları, geri bildirimleri ve görevleri* için kullanılacağını seçmenizi sağlar.
- **Bağlantıyı dene başarısız olursa** **Tanılama ayrıntıları** bölümünü açın: adresi, başlık adlarını (değerler gizli), HTTP durum kodunu ve yanıtın başını anahtarınız maskelenmiş olarak listeler; bu yüzden bir hata raporuna yapıştırmak ya da ağ geçidinizin yöneticisine göndermek güvenlidir.
- Düz `http://` yalnızca localhost ve özel ağ adresleri için kabul edilir; uzaktaki her şey için `https://` kullanın. Masaüstü uygulamasında isteği Cadence'in kendisi yapar, bu yüzden ağ geçidinin tarayıcı (CORS) isteklerine izin vermesi gerekmez; web uygulamasında gerekir. Biçimlerin ve sınırların tam listesi için [yapay zekâ entegrasyonu](./AI-INTEGRATION.md) belgesine bakın.
- **Yapay zekâ nereden başlar:** bir notta `/extract`, `/visualize` ya da `/challenge` yazın, metin seçip ✨ menüsünü kullanın, ⌘K'ye basıp *Yapay zekâ: Notlardan görev çıkar*, *Yapay zekâ: Haftalık özet*, *Yapay zekâ: Çalışma alanınıza sorun* ya da *Yapay zekâ: Ekran görüntüsünden diyagram* komutunu seçin veya bir görevde *Yapay zekâya sor* ve *Adımlara böl* kullanın. Yapay zekâya sor'da *Odak*, bir plan, bir risk kontrolü ve ilk 15 dakikanın listesi arasında geçiş yapar. Her sonuç neyin okunduğunu gösterir; tam olarak neyin gönderildiğini görmek için ona tıklayın.
- **Görev çıkarıcı**, toplantı notlarını sıralı bir görev listesine çevirir.
- **Koçluk**, takılıp kalmış tek bir görev için sonraki adımları önerir.
- **Görselleştir**: bir notta metin seçin (ya da `/visualize` kullanın) ve onu Mermaid akış şemasına, sıralama ya da durum diyagramına çevirin. Önce resmi görürsünüz; *Diyagramı ekle* onu seçiminizden sonra yeni bir blok olarak ekler.
- **Fikrimi sorgula**: `/challenge` ya da ✨ menüsü: metindeki varsayımlar, riskler, alternatifler ve açık sorular. *Nota ekle* bunları notun sonuna ayrı bir blok olarak koyar.
- **Adımlara böl**: bir görevdeki liste düğmesi, görevi düzenleyebileceğiniz adımlara ayırır. Bunları görevin ayrıntılarına kontrol listesi olarak ekleyin ya da aynı listede ayrı görevler olarak oluşturun.
- **SBI ile yeniden yaz**: bir kişinin *Geri bildirimler* kaydında geri bildirim metnini seçip ✨ menüsünü kullanın: metin, yalnızca sizin yazdıklarınız kullanılarak Durum, Davranış ve Etki olarak yeniden ifade edilir (belirtmediğiniz bir öğe dışarıda bırakılır). İletişim kutusu ayrıca *Radical Candor* (önemseme ve meydan okuma) ve *Değerlendirme taslağı* (dağınık notlardan özet, güçlü yönler ve gelişim alanları) sunar. Bu kişi verisidir; bu yüzden yalnızca buna izin verdiğiniz bir bağlantıya gider. İstemediğiniz bir öğenin işaretini kaldırabilirsiniz; ardından *Seçimi değiştir* kalanını yerine koyar; ⌘Z metninizi geri getirir. 8.000 karakterden uzun bir metin okunabilir ve kopyalanabilir ama yerine konamaz, çünkü yalnızca ilk 8.000 karakter gönderilir.
- **Yapay zekâ ile sınıflandır**: Planlama matrisinde, yerleştirilmemiş görevler varken: her birinin önemli ve acil olup olmadığını önerir (bir seferde en fazla 40 görev). *Devret* kutusuna düşen bir görev için bir ekip üyesi seçip görevi ona yeni bir görev olarak ekleyebilirsiniz; özgün göreviniz olduğu gibi kalır. Yalnızca bu iki ayar, yalnızca işaretli bıraktığınız satırlar için değişir ve **Geri al** düğmesi bunları eski hâline getirir.
- **Anlatımdan çizim**: ⌘K, sol menüdeki **Yapay zekâ** grubu, Geliştirici araçları → Çizim'deki *Yapay zekâ ile çiz* ya da Geliştirici araçları'ndaki kart: bir sistemi ya da akışı sözcüklerle anlatın, Mermaid (akış şeması, sıralama ya da durum) ya da Çizim (basit kutular ve oklar) seçin ve sonucu önizleyin. *Yeni not olarak ekle* ya da *Yeni pano olarak ekle* onu saklar; açık çiziminiz ve notlarınız hiçbir zaman değişmez. Ek istekler için *Değiştir*'i kullanın ("ağ geçidinden sonra bir önbellek ekle" gibi); mevcut diyagram istekle birlikte gönderilir.
- **Bu belgeyi toparla**: Geliştirici araçları → Belge'deki *Yapay zekâ ile düzenle*, seçtiğiniz biçimde yeni bir sekme olarak bir kopya oluşturur: Ana hatlar (başlık, bölümler, listeler), RFC, Toplantı özeti (kararlar ve aksiyonlarla birlikte) ya da Tablo. Belgeniz değişmez. Ardından *Mermaid olarak çiz*, düzenlenmiş kopyanın diyagramını yeni bir not olarak; *Çizim panosu olarak çiz* ise basit kutuları ve okları Geliştirici araçları → Çizim'de yeni bir pano olarak ekler (mevcut hiçbir şey değiştirilmez).
- **Örnek veri**: Geliştirici araçları → JSON / YAML'daki *Yapay zekâ ile örnek veri* (içeriği olan bir JSON sekmesinde), örneğinize benzeyen en fazla 50 kayıt daha üretir ve yeni bir JSON sekmesine koyar.
- **Yapay zekâ ile tasarla**: Geliştirici araçları → ER diyagramı'nda: tabloları sözcüklerle anlatın; neyin ekleneceğini siz işaretlersiniz. Yalnızca ekler; mevcut tablolar, sütunlar ve ilişkiler hiçbir zaman değiştirilmez ya da kaldırılmaz.
- **Mermaid'e dönüştür**: Geliştirici araçları → Çizim'de: şekillerinizin etiketleri ve aralarındaki oklar bilgisayarınızda okunur ve yeni not olarak eklenen bir Mermaid diyagramına çevrilir. Çizimin kendisi gönderilmez ve değişmez.
- **Ekran görüntüsünden diyagram**: ⌘K ya da Geliştirici araçları: bir resim seçin ya da yapıştırın (PNG, JPEG, WebP ya da GIF, en fazla 5 MB) ve göndermeden önce görün. Sonuç, yeni not olarak eklenen bir Mermaid diyagramı ya da bir HTML taslağıdır (betik çalıştırmayan bir çerçevede gösterilir). *Görselleri dene* ile onaylanmış bir bağlantı gerekir.
- **Haftalık özet**: ⌘K, üst çubuktaki **Yapay zekâ** menüsü ya da Ana sayfa'daki kutucuk (hafta sonunda kutucuk bunu önerir). Bir yöneticinin ya da bir üst yöneticinin sayfasında *Güncelleme hazırla* onu bir durum güncellemesi olarak açar. Seçilen dönemde hiçbir şey değişmediyse yazmak yerine bunu söyler: görevlerinizin ve notlarınızın 7, 14 ya da 30 gündeki başlıklarından ve sayılarından yazılmış bir geriye dönük değerlendirme ya da yukarıya gönderilecek bir durum güncellemesi. Not metni yalnızca işaretlediğiniz notlar için gönderilir. Kilitli notlar ve kişi kayıtları hiçbir zaman okunmaz. Metin yazıldıkça görünür; *Not olarak kaydet* onu saklar.
- **1:1 görüşmesine hazırlan**: bir kişinin 1:1 alanındaki *Yapay zekâyla hazırlan*: o kişinin kayıtlı öğelerinden takip edilecekler, açık hedefler, verilecek geri bildirimler ve sorular (adı gönderilmez). Bu kişi verisidir. *Not olarak ekle* kişiye bir not kaydı ekler.
- **Çalışma alanınıza sorun**: ⌘K: bir soru sorun ve kendi notlarınızı ve görevlerinizi [1], [2] olarak kaynak gösteren, her biri bağlantı olan bir yanıt alın. En iyi eşleşmeler bilgisayarınızda bulunur ve yalnızca kısa alıntılar gönderilir. 1:1 kayıtlarında da aramak için *Kişi kayıtlarını da ekle* seçeneğini işaretleyin (bu, onları kişi verisi olarak gönderir). Bağlantıda bir *Embedding modeli* ayarlarsanız eşleşmeler anlama göre de yeniden sıralanır.
- Bir bağlantıda **Görselleri dene** ve **Canlı yanıtı dene** bu yetenekleri sınar; **Embedding modeli** (isteğe bağlı) yalnızca Çalışma alanınıza sorun tarafından kullanılır.
- Bu özelliklerden hiçbiri siz düğmeye basana kadar bir şey yazmaz. Bir nottaki ya da geri bildirim metnindeki değişiklik tek bir geri alma adımıdır (⌘Z); bir not için Cadence önce sürüm geçmişine *Yapay zekâ değişikliğinden önce* adlı bir geri dönüş noktası kaydeder. Yapılacaklar sayfasında *Adımlara böl* (kontrol listesi) ve *Göreve kaydet* bir **Geri al** düğmesi gösterir (imleç üzerindeyken ya da odaktayken bekler); bu düğme yalnızca görev o zamandan beri düzenlenmediyse geri alır. Bir kişinin sayfasında *Göreve kaydet*'in Geri al düğmesi yoktur. Oluşturulan görevler, silebileceğiniz sıradan görevlerdir. Her sonuçta ayrıca **Kopyala** vardır.
- **Dışa aktarılan dosyalar yapay zekâ anahtarlarınızı içermez.** Yedek dosyaları (`.zip`, JSON ve klasörler) API anahtarlarını ve ek bağlantı başlıklarını dışarıda bırakır; bu cihazda geri yükleme, cihazdaki anahtarları (aynı adres için) korur; yeni bir cihazda onları yeniden girersiniz.
- Anahtarı boş bırakın; Cadence'in geri kalanı aynen çalışır.

---

## Mac'inizdeki yapay zekâ asistanları (isteğe bağlı)

Mac'inizdeki bir yapay zekâ asistanı (ChatGPT uygulaması, Codex, Claude Code, Cursor ya da OpenCode gibi), seçtiğiniz notları ve görevleri okuyabilir, Planlama'da görebilir ve izin verdiğiniz listelere ekleme yapabilir. Hiçbir zaman bir şey silemez. Siz açana kadar kapalıdır ve bir PIN gerektirir.

1. **Ayarlar → Entegrasyonlar → Asistan erişimi** bölümünü açın, **Asistan bağla** düğmesine basın ve asistanınızı seçin.
2. Okuyabileceği not ve görev listelerini, bir listenin yanında da orada ekleme ya da değişiklik yapıp yapamayacağını işaretleyin ve PIN'inizi girin. Henüz PIN'iniz yoksa burada hesap parolanızla bir PIN belirlersiniz.
3. Cadence, asistanın kendi ayarlarına eklediği tek girdiyi gösterir. **Bağlan** düğmesine basın. Cursor kendi penceresinde bir kez daha sorar. OpenCode ve diğer asistanlar için ya da isterseniz, Cadence neyi kendiniz eklemeniz gerektiğini gösterir.
4. ChatGPT uygulamasından çıkıp yeniden açın ya da asistanınızda yeni bir oturum başlatın. Sonra bir şey sorun, örneğin "Cadence notlarımdan ve görevlerimden bana bugün için bir plan çıkar". Cadence yeniden sormaz: PIN'iniz, asistanın bağlantısını kesene kadar izin yerine geçer. Daha önceki bir sürümle bağladığınız bir asistan için bir kez daha sorulur.

| Seçin | Cadence'i şurada kullanın |
|---|---|
| Claude Code | terminalde ve Claude uygulamasının Code sekmesinde (yeni bir yerel oturum) |
| ChatGPT ve Codex | bu Mac'teki ChatGPT uygulamasında (Work with this computer seçiliyken ve Codex'te), terminalde ve düzenleyicinizde. Sıradan sohbet, bulutta çalışan işler ve web'deki ChatGPT, Cadence'i sunmayabilir |
| Cursor | Cursor uygulamasında ve onun terminal asistanında |

**Ya da sohbetten başlayın.** Mac'inizde komut çalıştırabilen bir asistan aynı pencereyi sizin için açabilir. Bunu ChatGPT'ye (Work on this computer ya da Codex) yapıştırın: *Connect Cadence: run `open "cadence://connect?agent=chatgpt"`*. Claude Code'da: *Connect Cadence: run `open "cadence://connect?agent=claude-code"`*. Cadence açık ve kilidi açık olmalıdır. Komut yalnızca pencereyi açar; listeleri seçmek ve PIN'i girmek size kalır.

Bilmeniz gerekenler:

- Bağlı tüm asistanlar aynı açık listeleri paylaşır. *Görebilecekleri* altındaki **Değiştir** onları açar; bir listenin yanındaki **Önizleme**, listeyi bir asistanın gördüğü gibi gösterir ve tek tek notları ve görevleri gizlemenizi sağlar.
- **Bir asistanın neleri değiştirebileceği:** *Not ekleyip etiketleyebilir* açık bir not listesinde yeni not ekleyebilir, oradaki notlara etiket koyabilir ya da etiketlerini kaldırabilir. *Notları düzenleyebilir* açık bir not listesinde (başlangıçta kapalıdır ve not eklemeden ayrı bir izindir) bir notun başlığını değiştirebilir, sonuna metin ekleyebilir ya da içindeki bir ifadeyi değiştirebilir; notun tamamını hiçbir zaman baştan yazamaz, tablolar, görseller ve dosyalar olduğu gibi kalır. *Görev ekleyip değiştirebilir* açık bir görev listesinde görev ve alt görev ekleyebilir, başlığı, son tarihi ya da önceliği değiştirebilir, açıklamaya ekleme yapabilir ya da içindeki bir ifadeyi değiştirebilir, görevleri yapılacak, devam ediyor, bitti ya da iptal edildi olarak işaretleyebilir ve görevleri listeler arasında, başka bir görevin altına ve Planlama'nın kutuları arasında taşıyabilir, biten bir görevi arşivleyebilir. Oradaki bir görevi okuyabildiği bir nota da bağlayabilir; bağlantı notta da görünür, notun metni değişmez. Oradaki görevleri de, yeni etiketlerle de olsa, etiketleyebilir. Gizlenmiş bir parolanın ya da anahtarın yanındaki metin olduğu gibi kalır. *Görev listesi oluşturabilir* açıkken (başlangıçta kapalıdır) görev listeleri de oluşturabilir ve sonra bunlara yazabilir; bu listeler *Asistan yazabilir* olarak işaretlenir. Bunu her liste için PIN'inizle açarsınız; bağlı her asistan bu izni alır.
- **Geri alma:** *Diğer* altındaki *Asistanların yaptıklarını göster*, 30 gün boyunca her değişikliği listeler. Bir asistan bir notu değiştirmeden önce notun eski hâli sürüm geçmişine kaydedilir; bu yapılamazsa not değiştirilmez. Açık olan ya da masaüstüne sabitlenmiş bir not değiştirilmez. **Geri al**, eklenen bir notu ya da görevi arşive taşır; bir metni, tarihi, durumu ya da yeri, siz o zamandan beri değiştirmediyseniz eski hâline getirir ve asistanın yaptığı bir bağlantıyı kaldırır. Arşivlediği bitmiş görev geri gelir.
- **Neleri bitirdim?** Bir asistan, açtığınız görev listelerinden iki tarih arasında bitirdiğiniz ya da iptal ettiğiniz görevleri listeleyebilir. Sonradan arşivledikleriniz de başlıklarıyla birlikte listeye girer; listenin yanındaki **Önizleme** bunları gösterir ve tek tek gizlemenizi sağlar. Arşivdeki diğer her şey kapalı kalır.
- Asistanın kendi uygulaması bir şeyi değiştirmeden önce yine de size sorabilir; bu soru Cadence'ten değil, o uygulamadan gelir.
- Bir asistanın yanındaki ⋯ menüsündeki **Bağlantıyı kes**, asistanın anahtarını siler ve onun ayarlarından yalnızca Cadence'in kendi girdisini çıkarır. Sizin ya da başka programların yaptığı girdiler hiçbir zaman değiştirilmez. Cadence bir ayar dosyasını kendisi değiştirmeden önce dosyanın bir kopyasını kendi veri klasöründe saklar.
- Bir asistanın okuduğu her şey, o asistanın kullandığı yapay zekâ sağlayıcısına gider. Yalnızca ihtiyaç duyduğu listeleri açın.
- Parola, anahtar, kart numarası, IBAN ya da T.C. kimlik numarasına benzeyen değerler `⟦hidden:…⟧` ile değiştirilir. Cadence her gizli bilgiyi tanıyamaz; bu yüzden önce önizlemeye bakın.
- Kilitli notlar, arşivlenmiş notlar, bitmemiş arşivlenmiş görevler, kişiler, ekipler, görseller ve sürüm geçmişi hiçbir zaman verilmez. Cadence kilitliyken asistanlar hiçbir şey alamaz.
- Açık bir listeye taşıdığınız not ya da görev okunabilir hâle gelir. Açık bir listenin içinde oluşturduğunuz liste kapalı başlar.
- **Cadence kapalıyken:** Pencereyi kapatmak bir şeyi değiştirmez, Cadence menü çubuğunda çalışmayı sürdürür. Cadence'ten çıktıktan sonra bir asistan soru sorarsa Cadence arka planda, pencere göstermeden yeniden açılır. O sırada kilitlidir: bir bildirim bunu söyler, PIN'inizi girince asistan devam eder. Çıktıktan sonraki ilk yarım dakikada kapalı kalır; asistan için açılan Cadence'ten hiç bakmadan çıkarsanız bir saat. Siz açana kadar kapalı kalmasını isterseniz **Ayarlar → Arka plan ve menü çubuğu** bölümünde *Bir asistan sorduğunda Cadence'i aç* seçeneğini kapatın.
- **Bir güncellemeden ya da yeniden başlatmadan sonra** Cadence önce PIN'inizi sorar; siz girene kadar asistanlar hiçbir şey alamaz, bu arada soru soran bir sohbete Cadence'in kilitli olduğu söylenir. Cadence kilitliyken bir asistan soru sorduysa kilit ekranı ve menü çubuğu menüsü bunu, neyi sorduğunu göstermeden, tek satırla belirtir.
- *Asistanlar* altındaki **Bağlantıyı yenile**, kullanılmayan bağlantıları bırakır, yardımcı programla Cadence'e giden yolu dener ve asistanların Cadence'e ulaşıp ulaşamadığını ya da ne yapmanız gerektiğini tek satırla söyler. Hiçbir ayarı değiştirmez, süren bir soruyu kesmez. Ardından bir sohbet hâlâ Cadence'e ulaşamıyorsa o asistanda yeni bir sohbet başlatın.
- İki kez hayır derseniz, siz sürdürene kadar o asistan duraklatılır. Kısa sürede çok fazla not ya da değişiklik olursa Cadence devam etmeden önce sorar.
- *Diğer* altındaki **Tümünü duraklat** ve **Asistan erişimini kapat** hemen etkili olur; **Asistan erişimini duraklat** menü çubuğu menüsünde de vardır. Bir asistanın önceden okuduğu bilgiler onda kalır.
- Bir yedeği geri yükledikten sonra, listeleri yeniden onaylayana kadar asistanlar hiçbir şey alamaz.

**Terminalden:** aynı ekranda *Diğer* altındaki *cadence komutunu yükle*, `cadence` komutunu ekler. `cadence today`, `cadence search kafka`, `cadence tasks --due 7` ve `cadence read <id>` aynı açık listeleri, aynı şekilde maskelenmiş olarak gösterir. Cadence her komuttan önce sorar; `eval "$(cadence session)"` o terminalde soruları 15 dakika durdurur; çıktısı bir pipe'a ya da dosyaya giden komutlar bunun dışındadır.

Şirket tarafından yönetilen bir kurulumda bu bölüm yalnızca BT yöneticiniz açtıysa görünür.

---

## Oyunlar

Üst çubuktaki **Oyunlar** düğmesi üç oyunlu küçük bir mola odası açar: 2048, Pathway ve Sudoku. Oyunlar bu cihazda çevrimdışı çalışır. En iyi skorunuz, çözdüğünüz bulmacalar, en iyi süreleriniz ve süren oyun yalnızca bu cihazda, hesap başına kaydedilir; çalışma alanınızın, yedeklerin ya da eşitlemenin parçası değildir ve bir yedek bunları taşımaz. Bir oyundan istediğiniz an ayrılın; bıraktığınız yerde sizi bekler. Şirket tarafından yönetilen bir kurulumda Oyunlar düğmesi yalnızca BT yöneticiniz açtıysa görünür.

2048: tahta seçiliyken ok tuşlarını ya da W, A, S, D tuşlarını kullanın veya dokunmatik ekranda kaydırın. Eşit taşlar birleşir; 2048'e ulaşın ve devam edin. **Yeni oyun** mevcut tahtayı değiştirir ve en iyi skorunuzu korur.

Pathway: 1'den başlayıp sayılardan sırayla geçerek her hücreden geçen tek bir yol çizin. Komşu hücrelere tıklayın ya da üzerlerinden sürükleyin veya tahta seçiliyken ok tuşlarını kullanın; Backspace (ya da önceki bir hücreye tıklamak) yolu kısaltır. 5×5, 6×6 ya da 7×7 seçin; her boyutun kendi süren bulmacası vardır. Süre ilk hamlenizle başlar ve sayfa açıkken, bulmaca çözülmemişken işler. Sayfa, başladığınız bir bulmacası olan ilk boyutla açılır.

Sudoku: tabloyu, her satırda, sütunda ve kutuda her rakam bir kez olacak şekilde doldurun. Mini (6×6), Kolay, Orta ya da Zor seçin; her birinin kendi süren bulmacası vardır. Bir hücre seçip bir rakam yazın (ya da tablonun altındaki rakam tuşlarını kullanın); Backspace siler. **Notlar** küçük kurşun kalem işaretlerine geçer. Bir satırda, sütunda ya da kutuda çakışan rakamlar kırmızı dalgalı alt çizgi ve ünlem işaretiyle gösterilir. Çözüm hiçbir zaman gösterilmez. Süre ilk rakamınızla ya da notunuzla başlar; sayfa, başladığınız bir bulmacası olan ilk zorluk düzeyiyle açılır.

Pathway ve Sudoku'da **Yeni oyun** yalnızca bulunduğunuz boyutu ya da zorluk düzeyini değiştirir. Her oyunun başlığının yanındaki **i** düğmesi nasıl oynandığını anlatır. **Oyunu bitir**, bulunduğunuz oyunu bırakır ve Oyunlar'a döner: hamle yaptıysanız önce "Oyun bitirilsin mi?" diye sorar (Escape ya da **Oynamaya devam et** vazgeçer). Pathway ve Sudoku'da yalnızca mevcut boyut ya da zorluk düzeyi temizlenir; çözdüğünüz bulmaca sayısı ve en iyi süreniz kalır. 2048'de oyun temizlenir, en iyi skorunuz kalır.

### Mola hatırlatıcısı (isteğe bağlı)

Cadence, uzun bir çalışmadan sonra kısa bir mola önerebilir. Siz **Ayarlar → Görünüm** bölümünden ya da Oyunlar sayfasından açana kadar **kapalıdır**; süreyi de orada 45, 60 ya da 90 dakika olarak seçersiniz. Yalnızca görünür bir pencerede etkin olarak yazdığınız ya da tıkladığınız süreyi sayar; beş dakika ya da daha uzun bir ara sayımı baştan başlatır. Ardından sağ alt köşede **Oyun oyna**, **Şimdi değil** ve **Hatırlatıcıları kapat** düğmeleri olan küçük bir kart çıkar. Kart, siz yaklaşık on saniye yazmayı bırakana kadar bekler; hiçbir zaman bir iletişim kutusunun üzerinde ya da Oyunlar sayfalarında görünmez, klavye odağını hiçbir zaman almaz, günde en fazla üç kez görünür ve 30 saniye sonra kendiliğinden kaybolur (odak içindeyken Escape kapatır). Ses ya da sistem bildirimi yoktur. Seçim yalnızca bu cihazda, hesap başına kaydedilir; çalışma alanınızın, yedeklerin ya da eşitlemenin parçası değildir. Oyunların kapalı olduğu yerde hatırlatıcı ve ayarları da yoktur.

## Kenar çubuğunu özelleştirme

Sol kenar çubuğunda hangi yerlerin listeleneceğini seçmek için **Ayarlar → Kenar çubuğu** bölümünü açın. **Ana sayfa**, **Planlama**, **Yapılacaklar** ve **Notlar** her zaman oradadır ve kaldırılamaz. **Ajanda**, **Çizim**, **Belge**, **JSON / YAML** ve **Ekipler** siz kapatana kadar gösterilir; **Zaman** ve **ER diyagramı** siz açana kadar gösterilmez. Kenar çubuğu, bir anahtarı değiştirdiğiniz anda güncellenir; **Varsayılana dön** özgün listeyi geri getirir. Sıra sabittir.

Bir yeri gizlemek yalnızca satırını kaldırır: sayfa daha önce açıldığı her yerden yine açılır (komut paletindeki *Ajanda'ya git* gibi komutlar, varsa klavye kısayolu, üst çubuktaki hızlı erişim şeridi, araçlar için Araçlar sayfası ve bağlantılar) ve sayfa yolu onu yine adıyla gösterir. Çizim'in satırı gizliyken sayfası bunun yerine **Araçlar** düğmesini vurgular; Zaman ya da ER diyagramı'nı eklediğinizde Araçlar yerine kendi satırları vurgulanır. **Ekipler**'i gizlemek altındaki ekip bağlantılarını da gizler; bir ekibin kendi sayfaları bağlantılarını korur. Kenar çubuğunun altındaki araç çubuğu (hesap, tema, Arşiv, Ayarlar) ve üst çubuk düğmeleri (Araçlar, İstatistikler, Oyunlar, Yapay zekâ) bu seçimin parçası değildir. Telefondaki web uygulamasında menü her zaman tüm yerleri listeler.

Seçim yalnızca bu cihazda, hesap başına kaydedilir; çalışma alanınızın, yedeklerin ya da eşitlemenin parçası değildir.

## Klavye kısayolları

Tüm kısayolları tek bir kartta görmek için **⌘/** (Windows ve Linux'ta Ctrl+/) tuşlarına basın, **Yardım → Klavye Kısayolları** komutunu seçin ya da komut paletinde (⌘K) *Klavye kısayolları*'nı seçin. Windows ve Linux'ta ⌘ yerine Ctrl okuyun.

**Her yerde (macOS masaüstü uygulaması, Cadence arka planda çalışırken).** Bunlar her uygulamadan, Cadence penceresi kapalıyken de çalışır.

| Kısayol | İşlem |
|----------|--------|
| ⌃⌥⌘N | Hızlı not |
| ⌃⌥⌘T | Yeni görev |
| ⌃⌥⌘C | Cadence'i göster; zaten öndeyse gizle |
| ⌃⌥⌘F | Planlama sayfasında Bugünün odağı'nı aç (siz açana kadar kapalıdır) |
| ⌃⌥⌘S | Masaüstündeki yapışkan notları göster ya da gizle |

Cadence PIN ile kilitliyken Hızlı not, Yeni görev, Bugünün odağı ve yapışkan notlar bunların yerine Cadence penceresini getirir; böylece kilidi açana kadar hiçbir şey gösterilmez ya da oluşturulmaz.

**Uygulama (masaüstü uygulamasının menüleri).**

| Kısayol | İşlem |
|----------|--------|
| ⌘N | Yeni not |
| ⇧⌘N | Yeni görev |
| ⌘O | Dosya modunda bir dosya aç |
| ⌘1 / ⌘2 / ⌘3 / ⌘4 | Yapılacaklar / Ajanda / Planlama / Notlar'a git |
| ⌘, | Ayarlar |
| ⌘/ | Klavye kısayolları |
| ⌘K | Komut paleti (*Kullanım kılavuzunu aç* da burada) |
| ⌘S | Şimdi kaydet (her sayfada); Dosya modunda dosyayı kaydet |
| ⇧⌘S | Açık notu ya da Geliştirici araçları sekmesini dosya olarak kaydet |

**Düzenleyici (zengin metin notları).**

| Kısayol | İşlem |
|----------|--------|
| ⌘F | Bul ve değiştir |
| ⌘B | Kalın |
| ⌘I | İtalik |
| ⇧⌘X | Üstü çizili |

Bağlantı eklemek için metni seçin ve seçimin üzerinde beliren biçimlendirme çubuğundaki **Bağlantı** düğmesini kullanın.

**Planlama (odaklanılmış bir kartta).**

| Kısayol | İşlem |
|----------|--------|
| 1–4 | Kartı o kutuya taşı |
| 0 | Kartı Yerleştirilmemiş'e taşı |

**Kısayolları değiştirme.** Masaüstü uygulamasında **Ayarlar → Klavye kısayolları** bölümünü açın. Bir kısayola tıklayıp istediğiniz tuşlara basın; Esc vazgeçer, Backspace varsayılanı geri koyar. Bir kısayol ⌘ ya da ⌃ (Ctrl) içermelidir; bir Uygulama kısayolu tek başına bir işlev tuşu da olabilir (F5 gibi). Sistemin ihtiyaç duyduğu tuşlar (⌘Q, ⌘Tab ya da ⌘Space gibi), standart menülerin tuşları (⌘C ya da ⌘Z gibi) ve başka bir Cadence kısayolunun zaten kullandığı tuşlar reddedilir. Her arka plan kısayolunun kendi **Açık** anahtarı vardır; **Tümünü sıfırla** tüm kısayolları geri getirir. Bir arka plan kısayolunu başka bir uygulama zaten kullanıyorsa satırında *Başka bir uygulama kullanıyor* yazar; başka tuşlar seçin. Komut paleti, kaydetme, düzenleyici ve Planlama tuşları şimdilik sabittir. Kısayollarınız bu bilgisayarın bir ayarıdır: çalışma alanınızın, yedeklerin ya da eşitlemenin parçası değildir.

---

## Tek paragrafta gizlilik

Çalışma alanı veri dosyanız, görselleriniz, ekli dosyalarınız ve not sürüm geçmişiniz diskte şifrelenir (masaüstü). Her şey yerelde saklanır ve hiçbir zaman Cadence sunucularına gönderilmez. Ağ kullanımı şunlarla sınırlıdır: GitHub Releases (otomatik güncelleme) ve kurduğunuz yapay zekâ ağ geçidi (varsa). Bağladığınız bir yapay zekâ asistanı okuduklarını kendi sağlayıcısına iletir. Telemetri yoktur.

---

## Yardım alma

- **Uygulamada:** Ayarlar → Hakkında → Kullanım kılavuzu ya da ⌘K → *Kullanım kılavuzunu aç*
- [README](../README.md): kurulum, derleme, sorun giderme
- [Durum kontrolü ve yol haritası](./HEALTH-CHECK-AND-ROADMAP.md): sürekli güncellenen ürün yol haritası
- [GitHub Issues](https://github.com/sercancelenk/cadence/issues): hatalar ve özellik istekleri
- [Tanıtım sitesi](https://sercancelenk.github.io/cadence/): özelliklere genel bakış
