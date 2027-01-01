/** Turkish texts: settings, backup, restore, import, PIN, passwords and recovery. Keys are the English texts. */
export const settings: Readonly<Record<string, string>> = {
  'Saving has stopped, and changing the language now would lose your changes since then. Export a backup first, then fix the save problem.':
    'Kayıt durdu. Dili şimdi değiştirirseniz o andan beri yaptığınız değişiklikler kaybolur. Önce bir yedek dışa aktarın, sonra kayıt sorununu giderin.',
  'Your latest changes could not be saved, so the language was not changed. Try again after the save problem is gone.':
    'Son değişiklikleriniz kaydedilemediği için dil değiştirilmedi. Kaydetme sorunu giderildikten sonra yeniden deneyin.',
  'This device did not keep the choice, so the language was not changed.':
    'Bu cihaz seçimi saklayamadığı için dil değiştirilmedi.',
  'Something you are editing is not saved yet. Save it, then reload or reopen Cadence to see the new language.':
    'Düzenlediğiniz bir şey henüz kaydedilmedi. Kaydedin, ardından yeni dili görmek için sayfayı yenileyin ya da Cadence\'i yeniden açın.',
  'Menus, buttons and messages. Your notes and tasks stay as you wrote them.':
    'Menüler, düğmeler ve mesajlar. Notlarınız ve görevleriniz yazdığınız gibi kalır.',
  'An exported backup is not encrypted: anyone who gets the file can read it. Keep it somewhere private and delete it when you no longer need it.':
    'Dışa aktarılan yedek şifrelenmez: dosyayı ele geçiren herkes içeriğini okuyabilir. Yedeği kimsenin erişemeyeceği bir yerde saklayın, işiniz bittiğinde silin.',
  'The file is not encrypted — keep it private.': 'Dosya şifreli değil; başkalarıyla paylaşmayın.',
  '1 image or file could not be read and is not in this backup, so it is not complete. Keep your current data too.':
    '1 görsel ya da dosya okunamadığı için bu yedekte yok; yedek eksik. Şu anki verilerinizi de saklayın.',
  '{n} images or files could not be read and are not in this backup, so it is not complete. Keep your current data too.':
    '{n} görsel ya da dosya okunamadığı için bu yedekte yok; yedek eksik. Şu anki verilerinizi de saklayın.',
  'Today and yesterday (newest 2 daily folders) (default)':
    'Bugün ve dün (en yeni 2 günlük klasör) (varsayılan)',
  'Today and yesterday (newest 2 daily folders)': 'Bugün ve dün (en yeni 2 günlük klasör)',
  'Newest {keep} daily folders (default)': 'En yeni {keep} günlük klasör (varsayılan)',
  'Newest {keep} daily folders': 'En yeni {keep} günlük klasör',
  'Newest {keep} routine snapshots (default)': 'En yeni {keep} düzenli yedek (varsayılan)',
  'Newest {keep} routine snapshots': 'En yeni {keep} düzenli yedek',
  '{n} older daily backup folder (the newest {keep} stay)':
    '{n} eski günlük yedek klasörü (en yeni {keep} klasör kalır)',
  '{n} older daily backup folders (the newest {keep} stay)':
    '{n} eski günlük yedek klasörü (en yeni {keep} klasör kalır)',
  '{n} older daily backup folder': '{n} eski günlük yedek klasörü',
  '{n} older daily backup folders': '{n} eski günlük yedek klasörü',
  '{n} older in-app snapshot (the newest {keep} stay)':
    'uygulama içindeki {n} eski yedek (en yeni {keep} yedek kalır)',
  '{n} older in-app snapshots (the newest {keep} stay)':
    'uygulama içindeki {n} eski yedek (en yeni {keep} yedek kalır)',
  '{n} older in-app snapshot': 'uygulama içindeki {n} eski yedek',
  '{n} older in-app snapshots': 'uygulama içindeki {n} eski yedek',
  'backup-retention::{first} and {second}': '{first} ve {second}',
  'This permanently deletes {items}. The newest backup is always kept. This cannot be undone.':
    'Şunlar kalıcı olarak silinecek: {items}. En yeni yedek her zaman saklanır. Bu işlem geri alınamaz.',
  'routine copies, newest {n} kept': 'düzenli kopyalar, en yeni {n} tanesi saklanır',
  '1 image or file restored.': '1 görsel ya da dosya geri yüklendi.',
  '{n} images or files restored.': '{n} görsel ya da dosya geri yüklendi.',
  '1 image or file could not be copied.': '1 görsel ya da dosya kopyalanamadı.',
  '{n} images or files could not be copied.': '{n} görsel ya da dosya kopyalanamadı.',
  '1 image or file could not be read — re-export a full backup from the source account.':
    '1 görsel ya da dosya okunamadı. Kaynak hesaptan yeniden tam yedek alın.',
  '{n} images or files could not be read — re-export a full backup from the source account.':
    '{n} görsel ya da dosya okunamadı. Kaynak hesaptan yeniden tam yedek alın.',
  '{n} encrypted image or file needs the desktop app to import.':
    'Şifreli {n} görsel ya da dosya yalnızca masaüstü uygulamasıyla içe aktarılabilir.',
  '{n} encrypted images or files need the desktop app to import.':
    'Şifreli {n} görsel ya da dosya yalnızca masaüstü uygulamasıyla içe aktarılabilir.',
  'Some note history could not be brought back.': 'Notların sürüm geçmişinin bir kısmı geri getirilemedi.',
  'Your notes and tasks were imported; the backup file is unchanged, so you can try again.':
    'Notlarınız ve görevleriniz içe aktarıldı. Yedek dosyası değişmedi; yeniden deneyebilirsiniz.',
  'Your notes and tasks were restored; the snapshot you restored from is still there to try again.':
    'Notlarınız ve görevleriniz geri yüklendi. Geri yüklediğiniz yedek yerinde duruyor; yeniden deneyebilirsiniz.',
  'Notes and tasks': 'Notlar ve görevler',
  '{n} task': '{n} görev',
  '{n} tasks': '{n} görev',
  '{n} image or file': '{n} görsel ya da dosya',
  '{n} images or files': '{n} görsel ya da dosya',
  'No images or files': 'Görsel ya da dosya yok',
  '{n} version': '{n} sürüm',
  '{n} versions': '{n} sürüm',
  'No version history': 'Sürüm geçmişi yok',
  'Version history for {notes} ({versions})': '{notes} için sürüm geçmişi ({versions})',
  'Version history for {notes} ({versions}): not imported in the browser, the backup file keeps it':
    '{notes} için sürüm geçmişi ({versions}): tarayıcıda içe aktarılmaz, yedek dosyasında kalır',
  '1 image or file could not be read when this backup was made, so they are not in it.':
    'Bu yedek alınırken 1 görsel ya da dosya okunamadığı için yedekte yok.',
  '{n} images or files could not be read when this backup was made, so they are not in it.':
    'Bu yedek alınırken {n} görsel ya da dosya okunamadığı için yedekte yok.',
  'This is a text only file: it has no images, no files and no version history.':
    'Bu yalnızca metin içeren bir dosya: görsel, dosya ve sürüm geçmişi içermez.',
  'Managed · {profile}': 'Yönetilen · {profile}',
  'Managed': 'Yönetilen',
  'Managed by organization': 'Kuruluşunuz tarafından yönetiliyor',
  'app-profile::Custom': 'Özel',
  'month::January': 'Ocak',
  'month::February': 'Şubat',
  'month::March': 'Mart',
  'month::April': 'Nisan',
  'month::May': 'Mayıs',
  'month::June': 'Haziran',
  'month::July': 'Temmuz',
  'month::August': 'Ağustos',
  'month::September': 'Eylül',
  'month::October': 'Ekim',
  'month::November': 'Kasım',
  'month::December': 'Aralık',
  'Personal': 'Kişisel',
  'Use AI assistance and export backups. Your workspace stays on this device — move data between devices with portable backup files.':
    'Yapay zekâ yardımını kullanın ve yedek dışa aktarın. Verileriniz bu cihazda kalır; cihazlar arasında taşımak için taşınabilir yedek dosyalarını kullanın.',
  'Work — Standard': 'İş — Standart',
  'Keep company data on this device. AI Assistant and backup export stay available. Best for most company laptops.':
    'Şirket verilerini bu cihazda tutar. Yapay zekâ asistanı ve yedek dışa aktarma açık kalır. Çoğu şirket bilgisayarı için en uygunu.',
  'Keep company data on this device. AI Assistant works only through your own or your company’s gateway. Backup export stays available. Best for most company laptops.':
    'Şirket verilerini bu cihazda tutar. Yapay zekâ asistanı yalnızca sizin ya da şirketinizin ağ geçidi (gateway) üzerinden çalışır. Yedek dışa aktarma açık kalır. Çoğu şirket bilgisayarı için en uygunu.',
  'Work — Strict': 'İş — Sıkı',
  'Lock down all data-out paths: AI is off, your company’s gateway included, and so are exports. App updates still work so security patches arrive. Best for regulated industries.':
    'Verinin dışarı çıkabileceği tüm yolları kapatır: yapay zekâ (şirketinizin ağ geçidi dahil) ve dışa aktarma kapalıdır. Güvenlik yamaları gelebilsin diye uygulama güncellemeleri çalışmaya devam eder. Denetime tabi sektörler için en uygunu.',
  'Pulled new snapshot from remote.': 'Uzaktaki yeni kopya alındı.',
  'Remote matches local — nothing to pull.': 'Uzaktaki kopya bu cihazdakiyle aynı; alınacak bir şey yok.',
  'No snapshot on remote yet.': 'Uzakta henüz bir kopya yok.',
  'Remote snapshot is damaged and cannot be opened. Resolve in Settings before syncing.':
    'Uzaktaki kopya bozuk ve açılamıyor. Eşitlemeden önce sorunu Ayarlar\'dan çözün.',
  'Sync session expired — sign in again.': 'Eşitleme oturumunun süresi doldu. Yeniden giriş yapın.',
  'Sync passphrase does not open the remote snapshot.': 'Eşitleme parolası uzaktaki kopyayı açmıyor.',
  'Remote snapshot was written by a newer Cadence build. Update this device.':
    'Uzaktaki kopya Cadence\'in daha yeni bir sürümüyle yazılmış. Bu cihazdaki Cadence\'i güncelleyin.',
  'HTTPS page cannot reach an HTTP host.': 'HTTPS sayfası bir HTTP sunucusuna bağlanamaz.',
  'Remote took too long to respond.': 'Uzak sunucu çok geç yanıt verdi.',
  'Remote returned HTTP {status}: {message}.': 'Uzak sunucu HTTP {status} yanıtı verdi: {message}.',
  'Remote returned HTTP {status}.': 'Uzak sunucu HTTP {status} yanıtı verdi.',
  'Network error: {message}.': 'Ağ hatası: {message}.',
  'Network error: unknown.': 'Ağ hatası: bilinmiyor.',
  'Snapshot pushed to remote.': 'Kopya uzak sunucuya gönderildi.',
  'Remote moved on since your last pull — conflict detected.':
    'Son alımınızdan bu yana uzaktaki kopya değişti; çakışma var.',
  'Snapshot is too large to upload.': 'Kopya, yüklenemeyecek kadar büyük.',
  'Remote snapshot uses data version {version}, which this app cannot read. Update Cadence on this device before syncing.':
    'Uzaktaki kopya {version} veri sürümünü kullanıyor ve bu uygulama onu okuyamıyor. Eşitlemeden önce bu cihazdaki Cadence\'i güncelleyin.',
  'Remote snapshot has an unrecognisable shape — refusing to overwrite local data.':
    'Uzaktaki kopyanın yapısı tanınmıyor; bu cihazdaki verilerin üzerine yazılmadı.',
  'Not a valid ZIP archive.': 'Geçerli bir ZIP arşivi değil.',
  'ZIP central directory is corrupt.': 'ZIP arşivinin içindekiler listesi bozuk.',
  'ZIP contains a duplicate entry for {name}.': 'ZIP arşivinde aynı adlı iki öğe var: {name}.',
  'ZIP local header missing for {name}.': 'ZIP arşivinde şu öğenin başlık bilgisi eksik: {name}.',
  'Unsupported ZIP compression for {name}. Re-export as a Cadence portable backup.':
    'Şu öğenin ZIP sıkıştırma türü desteklenmiyor: {name}. Cadence\'ten yeniden taşınabilir yedek alın.',
  'ZIP entry {name} is truncated.': 'ZIP arşivindeki şu öğe yarım kalmış: {name}.',
  'ZIP entry {name} has an inconsistent size.': 'ZIP arşivindeki şu öğenin boyutu tutarsız: {name}.',
  'ZIP entry {name} failed its checksum (corrupt backup).':
    'ZIP arşivindeki şu öğe sağlama denetiminden geçemedi (yedek bozuk): {name}.',
  'Backup ZIP has multiple folders — export again or zip only the inner backup folder (must contain data.json at the top level).':
    'Yedek ZIP dosyasında birden çok klasör var. Yedeği yeniden dışa aktarın ya da yalnızca içteki yedek klasörünü sıkıştırın (data.json en üst düzeyde olmalı).',
  'Backup is missing data.json.': 'Yedekte data.json yok.',
  'data.json is not valid JSON.': 'data.json geçerli bir JSON dosyası değil.',
  'File is not valid JSON.': 'Dosya geçerli bir JSON değil.',
  'Choose a .zip backup or a .json workspace file.':
    'Bir .zip yedeği ya da .json çalışma alanı dosyası seçin.',
  'Backup is too large ({size} MB). Maximum is {max} MB.':
    'Yedek çok büyük ({size} MB). En fazla {max} MB olabilir.',
  'Could not read ZIP archive.': 'ZIP arşivi okunamadı.',
  'ZIP does not contain a valid Cadence backup.': 'ZIP dosyasında geçerli bir Cadence yedeği yok.',
  'This backup contains {n} encrypted image or file. Import it in the Cadence desktop app.':
    'Bu yedekte şifreli {n} görsel ya da dosya var. Yedeği Cadence masaüstü uygulamasında içe aktarın.',
  'This backup contains {n} encrypted images or files. Import it in the Cadence desktop app.':
    'Bu yedekte şifreli {n} görsel ya da dosya var. Yedeği Cadence masaüstü uygulamasında içe aktarın.',
  'sync::Connected': 'Bağlı',
  'No persistent storage available in this runtime.': 'Bu ortamda kalıcı depolama yok.',
  'That does not look like a Google OAuth client ID. The expected shape is "<digits>-<hash>.apps.googleusercontent.com".':
    'Bu bir Google OAuth istemci kimliğine benzemiyor. Beklenen biçim: "<digits>-<hash>.apps.googleusercontent.com".',
  'VITE_GOOGLE_OAUTH_CLIENT_ID is not configured. See README → Cloud sync setup.':
    'VITE_GOOGLE_OAUTH_CLIENT_ID ayarlanmamış. README → Cloud sync setup bölümüne bakın.',
  'This build of Cadence is missing the Drive auth bridge — update to the latest version.':
    'Cadence\'in bu sürümünde Drive oturum açma köprüsü yok. En son sürüme güncelleyin.',
  'Quick note': 'Hızlı not',
  'Show or hide Cadence': 'Cadence\'i göster ya da gizle',
  'Open Today focus (Planning)': 'Bugünün odağını aç (Planlama)',
  'Show or hide sticky notes': 'Yapışkan notları göster ya da gizle',
  'Open a file (edit it in File mode)': 'Dosya aç (Dosya modunda düzenle)',
  'Save now': 'Şimdi kaydet',
  'Save the open note or Tools tab as a file': 'Açık notu ya da Araçlar sekmesini dosya olarak kaydet',
  'Find and replace': 'Bul ve değiştir',
  'Bold': 'Kalın',
  'Italic': 'İtalik',
  'Strikethrough': 'Üstü çizili',
  'Move the focused card to box 1–4': 'Seçili kartı 1–4. kutuya taşı',
  'Move the focused card to Unsorted': 'Seçili kartı Yerleştirilmemiş\'e taşı',
  'Anywhere (background)': 'Her yerde (arka planda)',
  'shortcuts::App': 'Uygulama',
  'shortcuts::Editor': 'Düzenleyici',
  'Press a key combination.': 'Bir tuş bileşimine basın.',
  'Add a key besides ⌘, ⌃, ⌥ and ⇧.': '⌘, ⌃, ⌥ ve ⇧ dışında bir tuş daha ekleyin.',
  'Use ⌘ or ⌃ in the shortcut.': 'Kısayolda ⌘ ya da ⌃ kullanın.',
  'Use Ctrl in the shortcut.': 'Kısayolda Ctrl kullanın.',
  'This shortcut is reserved by the system.': 'Bu kısayol sistem tarafından kullanılıyor.',
  'Use at least two modifier keys, one of them ⌘ or ⌃ (for example ⌃⌥⌘N).':
    'En az iki değiştirici tuş kullanın, biri ⌘ ya da ⌃ olsun (örneğin ⌃⌥⌘N).',
  'Use at least two modifier keys, one of them Ctrl (for example Ctrl+Alt+N).':
    'En az iki değiştirici tuş kullanın, biri Ctrl olsun (örneğin Ctrl+Alt+N).',
  'Already used by “{name}”.': 'Bu kısayol “{name}” için kullanılıyor.',
  'shortcut-status::Off': 'Kapalı',
  'In use by another app': 'Başka bir uygulama kullanıyor',
  'Not a valid shortcut': 'Geçerli bir kısayol değil',
  'Could not save this shortcut.': 'Bu kısayol kaydedilemedi.',
  'Unlock Cadence to change shortcuts.': 'Kısayolları değiştirmek için Cadence\'in kilidini açın.',
  'This shortcut is reserved by the system or a Cadence menu.':
    'Bu kısayolu sistem ya da bir Cadence menüsü kullanıyor.',
  'Another Cadence shortcut already uses these keys.': 'Bu tuşları başka bir Cadence kısayolu kullanıyor.',
  'Cadence cannot use this key combination.': 'Cadence bu tuş bileşimini kullanamaz.',
  'Change shortcuts…': 'Kısayolları değiştir…',
  'Work while Cadence runs in the background, from any app.':
    'Cadence arka planda çalışırken her uygulamadan kullanılabilir.',
  'You have been at it for a while. Time for a short break?':
    'Bir süredir çalışıyorsunuz. Kısa bir mola vermeye ne dersiniz?',
  'Play a game': 'Oyun oyna',
  'Turn off reminders': 'Hatırlatıcıları kapat',
  'Break reminder': 'Mola hatırlatıcısı',
  'A gentle nudge after a long stretch of work, with a shortcut to Games. Off until you switch it on. This device only.':
    'Uzun süre çalıştıktan sonra Oyunlar\'a giden bir kısayolla nazik bir hatırlatma. Siz açana kadar kapalıdır. Yalnızca bu cihaz için geçerli.',
  'switch::On': 'Açık',
  'switch::Off': 'Kapalı',
  'Remind me after': 'Hatırlatma süresi',
  '{n} min': '{n} dk',
  'Appearance': 'Görünüm',
  'Theme, app & menus size, and editor text on this device.':
    'Bu cihazda tema, uygulama ve menü boyutu, düzenleyici yazısı.',
  'Sidebar': 'Kenar çubuğu',
  'Choose which places the sidebar shows.': 'Kenar çubuğunda hangi sayfaların görüneceğini seçin.',
  'Account & security': 'Hesap ve güvenlik',
  'Sign-in, recovery codes, and PIN lock on this device.':
    'Bu cihazda oturum, kurtarma kodları ve PIN kilidi.',
  'Data & backup': 'Veri ve yedek',
  'Snapshots, export, restore, and local storage.':
    'Otomatik yedekler, dışa aktarma, geri yükleme ve yerel depolama.',
  'Integrations': 'Entegrasyonlar',
  'AI assistant, AI agents on this Mac, and OS reminders.':
    'Yapay zekâ asistanı, bu Mac\'teki asistanların erişimi ve sistem hatırlatıcıları.',
  'Background & menu bar': 'Arka plan ve menü çubuğu',
  'Menu bar icon, running in the background, and opening at login.':
    'Menü çubuğu simgesi, arka planda çalışma ve oturum açılınca başlama.',
  'Cadence’s shortcuts, including the ones that work from any app.':
    'Cadence kısayolları; her uygulamadan çalışanlar dahil.',
  'About': 'Hakkında',
  'App profile, version, updates, and the user guide.':
    'Uygulama profili, sürüm, güncellemeler ve kullanım kılavuzu.',
  'Installed release: <b>{label}</b>': 'Yüklü sürüm: <b>{label}</b>',
  'Build {build}': 'Derleme {build}',
  'Version {version}': 'Sürüm {version}',
  'Data schema v{version}': 'Veri şeması v{version}',
  'This is a <b>{channel}</b> build for testing. Updates offer you the next {channel} build and the next stable release. Export a backup before trying new things.':
    'Bu, deneme amaçlı bir <b>{channel}</b> sürümü. Güncellemeler size bir sonraki {channel} sürümünü ve bir sonraki kararlı sürümü sunar. Yeni özellikleri denemeden önce yedek dışa aktarın.',
  'This browser cannot show notifications, so reminders cannot notify you here. They still appear in your to-dos and agenda.':
    'Bu tarayıcı bildirim gösteremediği için hatırlatıcılar burada sizi uyaramaz. Hatırlatıcılar yine de Yapılacaklar\'da ve Ajanda\'da görünür.',
  'Notifications are allowed in this browser.': 'Bu tarayıcıda bildirimlere izin verildi.',
  'Notifications are blocked for this site. To get reminders, allow notifications for this site in the browser\'s site settings (usually the icon left of the address), then reload.':
    'Bu site için bildirimler engellendi. Hatırlatıcı almak için tarayıcının site ayarlarında (genellikle adresin solundaki simge) bu siteye bildirim izni verin, ardından sayfayı yenileyin.',
  'This browser has not been allowed to show reminder notifications yet.':
    'Bu tarayıcıya henüz hatırlatıcı bildirimi gösterme izni verilmedi.',
  'Allow notifications': 'Bildirimlere izin ver',
  'Everything about Cadence lives on this device.': 'Cadence\'le ilgili her şey bu cihazda durur.',
  'Settings categories': 'Ayar kategorileri',
  'Search settings': 'Ayarlarda ara',
  'Search settings…': 'Ayarlarda ara…',
  'Categories': 'Kategoriler',
  'No matching categories.': 'Eşleşen kategori yok.',
  'This section is not available.': 'Bu bölüm kullanılamıyor.',
  'theme-value::dark': 'koyu',
  'theme-value::light': 'açık',
  'Look-and-feel on this device only — not included in backups or sync.':
    'Görünüm ayarları yalnızca bu cihaz için geçerlidir; yedeklere ve eşitlemeye dahil edilmez.',
  'This device': 'Bu cihaz',
  'Theme': 'Tema',
  'Following OS ({theme})': 'Sisteme uyuyor ({theme})',
  'Light, dark, or match the operating system': 'Açık, koyu ya da işletim sistemiyle aynı',
  'theme::System': 'Sistem',
  'theme::Dark': 'Koyu',
  'theme::Light': 'Açık',
  'App & menus': 'Uygulama ve menüler',
  'Top bar, nav, notes/todos lists, toolbars — not the note body text':
    'Üst çubuk, gezinme, not ve görev listeleri, araç çubukları; not metni hariç',
  'ui-scale::{scale}%': '%{scale}',
  'Editor size': 'Düzenleyici boyutu',
  'Only the note/document writing area (independent of App & menus)':
    'Yalnızca not ve belge yazma alanı (Uygulama ve menülerden bağımsız)',
  'Editor font': 'Düzenleyici yazı tipi',
  'Typeface for note and document bodies': 'Not ve belge metinlerinin yazı tipi',
  'Menus {scale}% · editor {size}px': 'Menüler %{scale} · düzenleyici {size}px',
  'system → {theme}': 'sistem → {theme}',
  'Reset to defaults': 'Varsayılanlara dön',
  'Dock and menu bar': 'Dock ve menü çubuğu',
  'Menu bar only': 'Yalnızca menü çubuğu',
  'Dock only': 'Yalnızca Dock',
  'Could not read the background settings.': 'Arka plan ayarları okunamadı.',
  'Running in the background is not available in this build of Cadence.':
    'Cadence\'in bu sürümü arka planda çalışamıyor.',
  'Keep Cadence one click away: a menu bar icon with Quick note, New task and your Today focus, and the app keeps running (reminders included) after you close its window.':
    'Cadence bir tık uzağınızda olsun: menü çubuğundaki simgeden Hızlı not, Yeni görev ve Bugünün odağı\'na ulaşın. Pencereyi kapattıktan sonra da uygulama (hatırlatıcılarla birlikte) çalışmaya devam eder.',
  'Show Cadence in': 'Cadence\'in görüneceği yer',
  'The Dock icon shows only while a Cadence window is open.':
    'Dock simgesi yalnızca bir Cadence penceresi açıkken görünür.',
  'No menu bar icon; closing the window works as before.':
    'Menü çubuğu simgesi yok; pencereyi kapatmak eskisi gibi çalışır.',
  'Dock icon and menu bar icon.': 'Dock simgesi ve menü çubuğu simgesi.',
  'Keep running in the background when the window is closed':
    'Pencere kapatılınca arka planda çalışmaya devam et',
  'Needs the menu bar icon: choose “Dock and menu bar” or “Menu bar only”.':
    'Menü çubuğu simgesi gerekir: “Dock ve menü çubuğu” ya da “Yalnızca menü çubuğu”nu seçin.',
  'Open Cadence when an assistant asks': "Bir asistan sorduğunda Cadence'i aç",
  'After you quit Cadence, a question from an assistant you connected opens it in the background. It stays locked until you unlock it.':
    "Cadence'ten çıktıktan sonra, bağladığınız bir asistanın sorusu onu arka planda açar. Kilidini siz açana kadar kilitli kalır.",
  'Quit Cadence from the menu bar icon or with ⌘Q.':
    'Cadence\'ten çıkmak için menü çubuğu simgesini ya da ⌘Q\'yu kullanın.',
  'Open Cadence at login': 'Oturum açılınca Cadence\'i başlat',
  'macOS is waiting for your approval: open System Settings → General → Login Items and allow Cadence.':
    'macOS onayınızı bekliyor: Sistem Ayarları → Genel → Giriş Öğeleri\'ni açın ve Cadence\'e izin verin.',
  'Show today’s focus in the menu': 'Bugünün odağını menüde göster',
  'Up to 5 tasks from Planning, and only while Cadence is unlocked.':
    'Planlama\'dan en fazla 5 görev; yalnızca Cadence\'in kilidi açıkken.',
  'Background settings': 'Arka plan ayarları',
  'Could not save this change.': 'Bu değişiklik kaydedilemedi.',
  'Reminders fire while the Cadence process is running. Keep it in the system tray and launch it at login so it stays available in the background.':
    'Hatırlatıcılar, Cadence çalıştığı sürece çalar. Arka planda hazır kalması için Cadence\'i sistem tepsisinde tutun ve oturum açılınca başlatın.',
  'Launch Cadence at login': 'Oturum açılınca Cadence\'i başlat',
  'Minimize to tray when closing the window (keeps reminders running)':
    'Pencere kapatılınca sistem tepsisine küçült (hatırlatıcılar çalışmaya devam eder)',
  'Background & tray': 'Arka plan ve sistem tepsisi',
  'Import backup': 'Yedeği içe aktar',
  'Choose what should happen to your notes and tasks.': 'Notlarınıza ve görevlerinize ne olacağını seçin.',
  'Add to this device': 'Bu cihaza ekle',
  'Replace and import': 'Değiştir ve içe aktar',
  'Made {date}': 'Oluşturulma: {date}',
  'On this device now: {notes}, {tasks}': 'Şu an bu cihazda: {notes}, {tasks}',
  'What should happen?': 'Ne yapılsın?',
  'Add to what\'s here': 'Buradakilere ekle',
  'Keeps everything you have now and adds what is missing. Nothing is overwritten or deleted.':
    'Şu an olan her şey korunur, eksik olanlar eklenir. Hiçbir şeyin üzerine yazılmaz, hiçbir şey silinmez.',
  'Replace what\'s here': 'Buradakileri bu yedekle değiştir',
  'Your notes, tasks and settings become exactly this backup. Images and version history from the backup are added.':
    'Notlarınız, görevleriniz ve ayarlarınız birebir bu yedekteki hale gelir. Yedekteki görseller ve sürüm geçmişi eklenir.',
  'A safety copy of your current data is saved first. You can bring it back from Automatic snapshots below.':
    'Önce şu anki verilerinizin bir güvenlik kopyası alınır. Bu kopyayı aşağıdaki Otomatik yedekler bölümünden geri getirebilirsiniz.',
  'There is no automatic safety copy in a browser. If you might want to go back, export a backup first.':
    'Tarayıcıda otomatik güvenlik kopyası alınmaz. Geri dönmek isteyebilirseniz önce bir yedek dışa aktarın.',
  'Delete older backups?': 'Eski yedekler silinsin mi?',
  'Delete and apply': 'Sil ve uygula',
  'Backup retention': 'Yedek saklama',
  'Please try again.': 'Yeniden deneyin.',
  'Backup retention saved': 'Yedek saklama ayarı kaydedildi',
  'Removed {n} older backup.': '{n} eski yedek silindi.',
  'Removed {n} older backups.': '{n} eski yedek silindi.',
  'The daily backup folder is not available right now; older folders are trimmed on the next daily backup.':
    'Günlük yedek klasörüne şu an ulaşılamıyor; eski klasörler bir sonraki günlük yedekte silinecek.',
  'No existing backups were removed.': 'Var olan yedeklerden hiçbiri silinmedi.',
  'Could not save the setting.': 'Ayar kaydedilemedi.',
  'How many backups to keep': 'Kaç yedek saklansın',
  'Lowering a value deletes the older backups beyond it, after you confirm. The newest backup is always kept.':
    'Bir değeri düşürürseniz, onayınızdan sonra bu sayıyı aşan eski yedekler silinir. En yeni yedek her zaman saklanır.',
  'Daily backup folder': 'Günlük yedek klasörü',
  'Daily backup folders to keep': 'Saklanacak günlük yedek klasörü sayısı',
  'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes. It applies once you choose a daily backup folder.':
    'Her günlük klasörde notlarınızın ve görsellerinizin tam bir kopyası bulunur; diskte ne kadar yer kaplayacağını bu ayar belirler. Ayar, bir günlük yedek klasörü seçtiğinizde geçerli olur.',
  'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes. The chosen folder is not available right now (drive unplugged?); nothing is trimmed until it is back.':
    'Her günlük klasörde notlarınızın ve görsellerinizin tam bir kopyası bulunur; diskte ne kadar yer kaplayacağını bu ayar belirler. Seçilen klasöre şu an ulaşılamıyor (disk çıkarılmış olabilir mi?); klasör geri gelene kadar hiçbir şey silinmez.',
  'Each daily folder holds a full copy of your notes and images, so this is the setting that decides how much disk space it takes.':
    'Her günlük klasörde notlarınızın ve görsellerinizin tam bir kopyası bulunur; diskte ne kadar yer kaplayacağını bu ayar belirler.',
  'In-app snapshots': 'Uygulama içi yedekler',
  'Routine in-app snapshots to keep': 'Saklanacak düzenli uygulama içi yedek sayısı',
  'Images are shared between snapshots, so they take little extra space. Safety copies made before an import, restore, password change or account recovery are kept separately (the newest {n}) and are not pushed out by routine snapshots.':
    'Görseller yedekler arasında paylaşıldığı için az ek yer kaplar. İçe aktarma, geri yükleme, parola değişikliği ya da hesap kurtarma öncesinde alınan güvenlik kopyaları ayrı saklanır (en yeni {n} tanesi) ve düzenli yedekler yüzünden silinmez.',
  'Empty-overwrite guard (read + decrypt)': 'Boş veriyle üzerine yazma denetimi (okuma + şifre çözme)',
  'Serialize + shard split check + size check': 'Serileştirme + parçalara bölme denetimi + boyut denetimi',
  'Pre-save backup snapshot': 'Kayıt öncesi yedek',
  'Encrypt + write + fsync + verify': 'Şifreleme + yazma + fsync + doğrulama',
  'Commit (rename + archived month cleanup)':
    'Kesinleştirme (yeniden adlandırma + arşivlenmiş ay temizliği)',
  'No saves recorded yet. Type in a note for a few seconds, then refresh.':
    'Henüz kayıt ölçülmedi. Birkaç saniye bir nota yazın, ardından yenileyin.',
  'max {value}': 'en fazla {value}',
  'Total per save': 'Kayıt başına toplam',
  'Save performance diagnostics': 'Kaydetme performansı tanılama',
  'Recording': 'Ölçülüyor',
  'Measures how long each stage of an autosave takes on this device. Turn it on, use the app normally for a minute, then read the numbers. Nothing leaves your computer, and the measurements are discarded when you turn recording off.':
    'Otomatik kaydetmenin her aşamasının bu cihazda ne kadar sürdüğünü ölçer. Açın, uygulamayı bir dakika olağan şekilde kullanın, sonra sonuçlara bakın. Hiçbir veri bilgisayarınızdan çıkmaz; ölçümü kapattığınızda sonuçlar silinir.',
  'Stop recording': 'Ölçümü durdur',
  'Start recording': 'Ölçümü başlat',
  'Refresh': 'Yenile',
  'Clear samples': 'Ölçümleri temizle',
  'Last {n} saves — median · p95': 'Son {n} kayıt — ortanca · p95',
  'Recording a new shortcut for {name}': '{name} için yeni kısayol bekleniyor',
  'Change the shortcut for {name}, now {keys}': '{name} kısayolunu değiştir, şu an {keys}',
  'Press keys…': 'Tuşlara basın…',
  'Click a shortcut and press the keys you want. Esc cancels; Backspace puts the default back.':
    'Bir kısayola tıklayın ve istediğiniz tuşlara basın. Esc vazgeçer; Backspace varsayılana döndürür.',
  'The shortcuts in this version of Cadence. You can change them in the desktop app.':
    'Cadence\'in bu sürümündeki kısayollar. Masaüstü uygulamasında değiştirebilirsiniz.',
  'Could not read your saved shortcuts; showing the defaults.':
    'Kaydettiğiniz kısayollar okunamadı; varsayılanlar gösteriliyor.',
  'Work from any app while Cadence runs. If another app already uses the keys, the row says so; pick different keys.':
    'Cadence çalışırken her uygulamadan kullanılabilir. Tuşları başka bir uygulama kullanıyorsa satırda belirtilir; başka tuşlar seçin.',
  'Reset all shortcuts?': 'Tüm kısayollar sıfırlansın mı?',
  'Every shortcut goes back to its default keys, and each background shortcut goes back to its default on or off.':
    'Her kısayol varsayılan tuşlarına döner; arka plan kısayolları da varsayılan açık ya da kapalı durumuna döner.',
  'Reset all': 'Tümünü sıfırla',
  'Pick the places listed in the left sidebar. Hiding one removes only its row: the page still opens from the command palette, shortcuts, the quick-access strip and links.':
    'Sol kenar çubuğunda hangi sayfaların listeleneceğini seçin. Gizlemek yalnızca satırı kaldırır: sayfa komut paletinden, kısayollardan, hızlı erişim şeridinden ve bağlantılardan açılmaya devam eder.',
  'Always shown': 'Her zaman görünür',
  'These four stay in the sidebar and cannot be removed.': 'Bu dördü kenar çubuğunda kalır ve kaldırılamaz.',
  'Always on': 'Hep açık',
  'sidebar::Optional': 'İsteğe bağlı',
  'Show {name} in the sidebar': '{name} kenar çubuğunda görünsün',
  'Reset to default': 'Varsayılana dön',
  'Available in the desktop app': 'Masaüstü uygulamasında var',
  '<b>Available in the desktop app:</b> note version history, automatic backups, app lock (PIN) and disk diagnostics.':
    '<b>Masaüstü uygulamasında olanlar:</b> not sürüm geçmişi, otomatik yedekler, uygulama kilidi (PIN) ve disk tanılama.',
  'Get the desktop app': 'Masaüstü uygulamasını indir',
  'Privacy': 'Gizlilik',
  'Terms': 'Koşullar',
  'Web app version': 'Web uygulaması sürümü',
  'Web app version: <b>{label}</b>': 'Web uygulaması sürümü: <b>{label}</b>',
  '<b>Last backup:</b> {when}': '<b>Son yedek:</b> {when}',
  'Your workspace lives only in this browser. Clearing this site\'s data removes it.':
    'Verileriniz yalnızca bu tarayıcıda duruyor. Bu sitenin verilerini temizlerseniz silinir.',
  'No backup yet. Export one so a copy exists outside this browser.':
    'Henüz yedek yok. Bu tarayıcının dışında da bir kopya olması için yedek dışa aktarın.',
  'Your last backup is more than two weeks old. Export a new one to keep a recent copy.':
    'Son yedeğiniz iki haftadan eski. Güncel bir kopyanız olsun diye yeni bir yedek dışa aktarın.',
  'web-storage::not supported': 'desteklenmiyor',
  'web-storage::yes': 'evet',
  'web-storage::no': 'hayır',
  '{used} used of {quota} available': '{quota} alanın {used} kadarı kullanılıyor',
  '<b>Protected from automatic clean-up:</b> {value}': '<b>Otomatik temizliğe karşı korumalı:</b> {value}',
  '<b>Browser storage:</b> {value}': '<b>Tarayıcı depolaması:</b> {value}',
  'Your latest changes could not be saved, so nothing was started. Try again in a moment.':
    'Son değişiklikleriniz kaydedilemediği için hiçbir işlem başlatılmadı. Biraz sonra yeniden deneyin.',
  'Not signed in': 'Giriş yapılmamış',
  'Sign in before exporting a backup.': 'Yedek dışa aktarmadan önce giriş yapın.',
  'Could not write the backup.': 'Yedek yazılamadı.',
  'Export failed': 'Dışa aktarılamadı',
  '{reason} Use “Export as a folder” under Advanced instead.':
    '{reason} Bunun yerine Gelişmiş bölümündeki “Klasör olarak dışa aktar”ı kullanın.',
  'Saved to {path}.': 'Kaydedildiği yer: {path}.',
  '{n} image or file.': '{n} görsel ya da dosya.',
  '{n} images or files.': '{n} görsel ya da dosya.',
  '{n} version of note history.': 'Not geçmişinden {n} sürüm.',
  '{n} versions of note history.': 'Not geçmişinden {n} sürüm.',
  'Backup saved, but incomplete': 'Yedek kaydedildi ama eksik',
  'Backup saved': 'Yedek kaydedildi',
  '{n} image or file included.': '{n} görsel ya da dosya dahil.',
  '{n} images or files included.': '{n} görsel ya da dosya dahil.',
  '{n} image or file could not be found on this device, so they are not in it.':
    '{n} görsel ya da dosya bu cihazda bulunamadığı için yedekte yok.',
  '{n} images or files could not be found on this device, so they are not in it.':
    '{n} görsel ya da dosya bu cihazda bulunamadığı için yedekte yok.',
  'Backup saved, but not in this browser': 'Yedek kaydedildi ama tarayıcıdaki kopya güncel değil',
  'The file has your latest changes; this browser\'s copy does not have them yet.':
    'Dosyada son değişiklikleriniz var; bu tarayıcıdaki kopyada henüz yoklar.',
  'Backup saved, for the desktop app': 'Yedek kaydedildi, masaüstü uygulaması için',
  'It is larger than 250 MB, so only the desktop app can import it.':
    '250 MB\'tan büyük olduğu için yalnızca masaüstü uygulaması içe aktarabilir.',
  'Could not build the backup.': 'Yedek oluşturulamadı.',
  'Sign in before importing a backup.': 'Yedek içe aktarmadan önce giriş yapın.',
  'Import failed': 'İçe aktarılamadı',
  'Could not read the backup.': 'Yedek okunamadı.',
  'Could not import the backup.': 'Yedek içe aktarılamadı.',
  'Could not import the workspace.': 'Çalışma alanı içe aktarılamadı.',
  'Your current data could not be read, so the backup cannot be added to it. Nothing was changed. Choose Replace, or restore a snapshot first.':
    'Şu anki verileriniz okunamadığı için yedek bunlara eklenemiyor. Hiçbir şey değişmedi. “Buradakileri bu yedekle değiştir” seçeneğini seçin ya da önce bir otomatik yedeği geri yükleyin.',
  'Your workspace now matches the backup.': 'Verileriniz artık yedekle aynı.',
  'Backup imported': 'Yedek içe aktarıldı',
  'The screen could not refresh by itself — restart Cadence to see everything.':
    'Ekran kendiliğinden yenilenemedi. Her şeyi görmek için Cadence\'i yeniden başlatın.',
  'Backup imported, but incomplete': 'Yedek içe aktarıldı ama eksik',
  'Backup imported, some locked notes left out': 'Yedek içe aktarıldı, bazı kilitli notlar dışarıda kaldı',
  'Please choose an image file.': 'Bir görsel dosyası seçin.',
  'Could not load that image.': 'Bu görsel yüklenemedi.',
  'Display name cannot be empty.': 'Görünen ad boş olamaz.',
  'Could not save profile.': 'Profil kaydedilemedi.',
  'Could not save profile changes to disk.': 'Profil değişiklikleri diske kaydedilemedi.',
  'profile::Discard changes?': 'Kaydetmeden çıkılsın mı?',
  'Your unsaved profile changes will be lost.': 'Kaydedilmemiş profil değişiklikleriniz kaybolacak.',
  'profile::Discard': 'Kaydetmeden çık',
  'The two new passwords do not match.': 'Yeni parolalar birbiriyle eşleşmiyor.',
  'Your account and personal details. Stored encrypted on this device.':
    'Hesabınız ve kişisel bilgileriniz. Bu cihazda şifreli olarak saklanır.',
  'Change password': 'Parolayı değiştir',
  'Cancel (unsaved)': 'Vazgeç (kaydedilmedi)',
  'Back': 'Geri',
  'Change photo': 'Fotoğrafı değiştir',
  'Add photo': 'Fotoğraf ekle',
  'No role or department set': 'Unvan ya da departman girilmemiş',
  'Job title': 'Unvan',
  'Department': 'Departman',
  'Phone': 'Telefon',
  'profile::About': 'Hakkımda',
  'No bio yet.': 'Henüz bir tanıtım yazısı yok.',
  'Account email cannot be changed': 'Hesap e-postası değiştirilemez',
  'e.g. Engineering Manager': 'ör. Mühendislik Yöneticisi',
  'Department / team': 'Departman / ekip',
  'e.g. Platform': 'ör. Platform',
  'Short bio, focus areas, personal notes…': 'Kısa tanıtım, odak alanları, kişisel notlar…',
  'Save changes': 'Değişiklikleri kaydet',
  'Re-encrypts your data file with the new password. This invalidates existing recovery codes — regenerate them in Settings afterward.':
    'Veri dosyanız yeni parolayla yeniden şifrelenir. Var olan kurtarma kodları geçersiz olur; ardından Ayarlar\'dan yeni kodlar oluşturun.',
  'Updates the locally stored password hash. Regenerate recovery codes in Settings afterward.':
    'Bu cihazda saklanan parola özeti (hash) güncellenir. Ardından Ayarlar\'dan kurtarma kodlarını yeniden oluşturun.',
  'Current password': 'Şu anki parola',
  'Updating…': 'Güncelleniyor…',
  'Update password': 'Parolayı güncelle',
  'Profile saved.': 'Profil kaydedildi.',
  'On a to-do, open the calendar control, pick a time, and leave "Remind me" on. Cadence schedules a desktop notification for that slot.':
    'Bir görevde takvim düğmesini açın, bir saat seçin ve "Hatırlat" seçeneğini açık bırakın. Cadence o saat için bir masaüstü bildirimi planlar.',
  'On a to-do, open the calendar control, pick a time, and leave "Remind me" on. Cadence shows a browser notification for that slot.':
    'Bir görevde takvim düğmesini açın, bir saat seçin ve "Hatırlat" seçeneğini açık bırakın. Cadence o saatte bir tarayıcı bildirimi gösterir.',
  'Reminders are registered with macOS and can fire when Cadence is quit. Allow notifications in System Settings → Notifications → Cadence.':
    'Hatırlatıcılar macOS\'e kaydedilir ve Cadence kapalıyken de çalabilir. Sistem Ayarları → Bildirimler → Cadence bölümünden bildirimlere izin verin.',
  'Reminders fire while Cadence is running, also with its window closed when it stays in the menu bar. After you quit Cadence they wait until you open it again. Allow notifications for Cadence in System Settings → Notifications.':
    'Hatırlatıcılar Cadence çalışırken çalar; menü çubuğunda kaldığı sürece penceresi kapalıyken de. Cadence\'ten çıkarsanız yeniden açana kadar bekler. Sistem Ayarları → Bildirimler\'den Cadence\'e bildirim izni verin.',
  'Reminders are scheduled with Windows and can fire when Cadence is quit. Allow notifications for Cadence in Windows Settings → System → Notifications.':
    'Hatırlatıcılar Windows\'a planlanır ve Cadence kapalıyken de çalabilir. Windows Ayarları → Sistem → Bildirimler\'den Cadence\'e bildirim izni verin.',
  'Reminders run while Cadence is open. Quit-after-fire requires the packaged Windows app with the notify helper built.':
    'Hatırlatıcılar Cadence açıkken çalışır. Uygulama kapalıyken çalabilmeleri için bildirim yardımcısıyla derlenmiş paketli Windows uygulaması gerekir.',
  'Linux does not offer reliable OS-level scheduled notifications after Cadence quits. Reminders fire while the app process is running — keep it in the system tray and launch it at login (Settings → Background & menu bar) so Cadence stays available in the background. ({n} pending)':
    'Linux, Cadence kapandıktan sonra güvenilir sistem düzeyinde planlı bildirim sunmuyor. Hatırlatıcılar uygulama çalıştığı sürece çalar; Cadence arka planda hazır kalsın diye onu sistem tepsisinde tutun ve oturum açılınca başlatın (Ayarlar → Arka plan ve menü çubuğu). ({n} bekliyor)',
  'Linux does not offer reliable OS-level scheduled notifications after Cadence quits. Reminders fire while the app process is running — keep it in the system tray and launch it at login (Settings → Background & menu bar) so Cadence stays available in the background.':
    'Linux, Cadence kapandıktan sonra güvenilir sistem düzeyinde planlı bildirim sunmuyor. Hatırlatıcılar uygulama çalıştığı sürece çalar; Cadence arka planda hazır kalsın diye onu sistem tepsisinde tutun ve oturum açılınca başlatın (Ayarlar → Arka plan ve menü çubuğu).',
  'Reminders work while Cadence is running via the main-process scheduler.':
    'Hatırlatıcılar Cadence çalıştığı sürece uygulamanın kendi zamanlayıcısıyla çalışır.',
  'Reminders are scheduled in the browser and can fire when Cadence is closed (Chrome with Notification Triggers). Allow notifications when prompted.':
    'Hatırlatıcılar tarayıcıda planlanır ve Cadence kapalıyken de çalabilir (Notification Triggers destekli Chrome). Sorulduğunda bildirimlere izin verin.',
  'In the browser, keep Cadence open for reminders to fire on time. Safari and Firefox do not support background scheduling yet.':
    'Tarayıcıda hatırlatıcıların zamanında çalması için Cadence\'i açık tutun. Safari ve Firefox henüz arka planda planlamayı desteklemiyor.',
  'You have {n} scheduled reminders. macOS and Windows may stop accepting new ones around 64 — consider clearing completed tasks or turning off reminders you no longer need.':
    'Planlanmış {n} hatırlatıcınız var. macOS ve Windows 64 civarında yenilerini kabul etmeyebilir; tamamlanan görevleri temizlemeyi ya da artık gerekmeyen hatırlatıcıları kapatmayı düşünün.',
  'Notifications enabled': 'Bildirimler açıldı',
  'Notification permission': 'Bildirim izni',
  'Request notification permission': 'Bildirim izni iste',
  'Notes recovery may not open here': 'Notlar kurtarması burada açılmayabilir',
  'The backup carries a Notes recovery made for another account. Use “Renew recovery” in Notes to tie it to this account.':
    'Yedekte başka bir hesap için oluşturulmuş bir Notlar kurtarması var. Bu hesaba bağlamak için Notlar\'daki “Kurtarmayı yenile”yi kullanın.',
  'JSON exported': 'JSON dışa aktarıldı',
  'Full backup with images is available in the desktop app. This export contains JSON only.':
    'Görselleri de içeren tam yedek masaüstü uygulamasında alınabilir. Bu dışa aktarma yalnızca JSON içerir.',
  'Folder: {path}.': 'Klasör: {path}.',
  'Folder: {path}': 'Klasör: {path}',
  'Full backup saved': 'Tam yedek kaydedildi',
  'Could not write backup folder.': 'Yedek klasörü yazılamadı.',
  'Desktop app required': 'Masaüstü uygulaması gerekli',
  'Import folder backup (with images) works in the Cadence desktop app.':
    'Klasör yedeğini (görsellerle birlikte) içe aktarma Cadence masaüstü uygulamasında çalışır.',
  'Import full backup folder?': 'Tam yedek klasörü içe aktarılsın mı?',
  'This replaces your workspace and attachment files on this device.':
    'Bu cihazdaki verileriniz ve ek dosyalarınız, yedektekilerle değiştirilir.',
  'backup::Import': 'İçe aktar',
  'Your latest changes could not be saved, so nothing was imported. Try again in a moment.':
    'Son değişiklikleriniz kaydedilemediği için hiçbir şey içe aktarılmadı. Biraz sonra yeniden deneyin.',
  'Backup imported, but not opened': 'Yedek içe aktarıldı ama açılamadı',
  'The imported data is saved on this device, but Cadence could not open it just now, so your AI keys were not put back. Restart Cadence; if it still does not open, restore a snapshot under Settings → Backup & recovery.':
    'İçe aktarılan veriler bu cihaza kaydedildi ama Cadence onları şu an açamadı; bu yüzden yapay zekâ anahtarlarınız geri konmadı. Cadence\'i yeniden başlatın; yine açılmazsa Ayarlar → Yedekleme ve kurtarma\'dan bir otomatik yedeği geri yükleyin.',
  'AI keys not restored': 'Yapay zekâ anahtarları geri konmadı',
  'The backup was restored, but your AI keys could not be put back. Enter them again in Settings → AI Assistant.':
    'Yedek geri yüklendi ama yapay zekâ anahtarlarınız geri konamadı. Ayarlar → Yapay zekâ asistanı\'ndan yeniden girin.',
  'Restored from {source}.': 'Şuradan geri yüklendi: {source}.',
  'Workspace restored.': 'Verileriniz geri yüklendi.',
  'Could not read backup folder.': 'Yedek klasörü okunamadı.',
  'Preferences for this device — appearance, security, backups, and integrations. Your notes stay in your workspace file; look-and-feel stays local.':
    'Bu cihazın tercihleri: görünüm, güvenlik, yedekler ve entegrasyonlar. Notlarınız çalışma alanı dosyanızda kalır; görünüm ayarları yalnızca bu cihazda tutulur.',
  'Preferences for this browser — appearance, account, backups, and integrations. Your workspace is stored in this browser; look-and-feel stays local.':
    'Bu tarayıcının tercihleri: görünüm, hesap, yedekler ve entegrasyonlar. Verileriniz bu tarayıcıda saklanır; görünüm ayarları yalnızca burada tutulur.',
  'PIN protection': 'PIN koruması',
  'pin::Enabled': 'Açık',
  'pin::Disabled': 'Kapalı',
  'Adds a quick lock screen when Cadence starts and when you choose <em>Lock now</em>. Useful when you step away from your desk so a passer-by can\'t open the app and read 1:1 notes.':
    'Cadence açılırken ve <em>Şimdi kilitle</em>\'yi seçtiğinizde hızlı bir kilit ekranı gösterir. Masanızdan kalktığınızda yanınızdan geçen birinin uygulamayı açıp 1:1 notlarınızı okumasını önler.',
  'The PIN is independent of your account password. Your data file is already encrypted at rest with a key derived from the account password — the PIN is purely a UI barrier in front of the unlocked workspace.':
    'PIN, hesap parolanızdan bağımsızdır. Veri dosyanız zaten hesap parolanızdan türetilen bir anahtarla diskte şifreli durur; PIN ise yalnızca kilidi açık verilerinizin önüne konan bir ekran engelidir.',
  'Lock now': 'Şimdi kilitle',
  'Returns you to the PIN screen without quitting the app.': 'Uygulamadan çıkmadan PIN ekranına döner.',
  'Invalid PIN': 'Geçersiz PIN',
  'It must be at least 4 characters and both fields must match.':
    'PIN en az 4 karakter olmalı ve iki alandaki değer aynı olmalı.',
  'PIN saved': 'PIN kaydedildi',
  'It’ll appear at next launch or when you click “Lock now”. Forgot it later? Reset from the lock screen with your account password.':
    'PIN ekranı bir sonraki açılışta ya da “Şimdi kilitle”ye tıkladığınızda görünür. PIN\'i unutursanız kilit ekranından hesap parolanızla sıfırlayabilirsiniz.',
  'Could not save PIN': 'PIN kaydedilemedi',
  'New PIN': 'Yeni PIN',
  'Confirm PIN': 'PIN\'i tekrar girin',
  'Account password (to create a PIN)': 'Hesap parolası (PIN oluşturmak için)',
  'Create PIN': 'PIN oluştur',
  'PIN removed': 'PIN kaldırıldı',
  'The lock screen will no longer appear at launch.': 'Kilit ekranı artık açılışta görünmeyecek.',
  'Too many attempts': 'Çok fazla deneme',
  'Incorrect PIN': 'PIN yanlış',
  'Current PIN (to remove)': 'Şu anki PIN (kaldırmak için)',
  'Remove PIN protection': 'PIN korumasını kaldır',
  'Export, import, and browser storage.': 'Dışa aktarma, içe aktarma ve tarayıcı depolaması.',
  'your organization': 'kuruluşunuz',
  'the app profile ({profile})': 'uygulama profili ({profile})',
  'AI assistant and browser reminders.': 'Yapay zekâ asistanı ve tarayıcı hatırlatıcıları.',
  'Reminders': 'Hatırlatıcılar',
  'Tray icon, running in the background, and launching at login.':
    'Tepsi simgesi, arka planda çalışma ve oturum açılınca başlama.',
  'App profile, version, privacy, and the user guide.':
    'Uygulama profili, sürüm, gizlilik ve kullanım kılavuzu.',
  'Application version': 'Uygulama sürümü',
  'Step-by-step help for daily use, backups, recovery codes, and moving data between devices. Nothing leaves your device unless you choose.':
    'Günlük kullanım, yedekler, kurtarma kodları ve verileri cihazlar arasında taşıma için adım adım yardım. Siz seçmedikçe hiçbir şey cihazınızdan çıkmaz.',
  'Auto updates (GitHub Releases)': 'Otomatik güncellemeler (GitHub Releases)',
  'When the packaged app launches, it checks GitHub Releases for a newer version. You can also check on demand below — a dialog will guide you through download and restart.':
    'Paketli uygulama açılırken GitHub Releases\'ta daha yeni bir sürüm olup olmadığına bakar. Aşağıdan istediğiniz an da denetleyebilirsiniz; açılan pencere indirme ve yeniden başlatma adımlarında size yol gösterir.',
  'Check for updates': 'Güncellemeleri denetle',
  'Which updates to get': 'Hangi güncellemeler gelsin',
  'Stable versions only': 'Yalnızca kararlı sürümler',
  'Stable and beta versions': 'Kararlı ve beta sürümler',
  'A beta can have faults. Back up your data before you install one.':
    'Beta sürümlerde hata olabilir. Yüklemeden önce verilerinizi yedekleyin.',
  '{version} is already downloaded and will be installed when Cadence quits. This cannot be undone here; after it, only stable versions newer than it are offered.':
    '{version} indirildi ve Cadence kapanınca yüklenecek. Bu buradan geri alınamaz; ardından yalnızca ondan daha yeni kararlı sürümler sunulur.',
  'Update check failed.': 'Güncelleme denetlenemedi.',
  'Update not installed': 'Güncelleme yüklenmedi',
  'Your latest changes could not be saved, so the update was not started. Try again in a moment.':
    'Son değişiklikleriniz kaydedilemediği için güncelleme başlatılmadı. Biraz sonra yeniden deneyin.',
  'Could not install the update': 'Güncelleme yüklenemedi',
  'Installing…': 'Yükleniyor…',
  'Install & restart': 'Yükle ve yeniden başlat',
  'OK': 'Tamam',
  'App update': 'Uygulama güncellemesi',
  'Connection hiccup — retrying… (attempt {n} of {max})':
    'Bağlantıda sorun oldu, yeniden deneniyor… (deneme {n}/{max})',
  'Checking GitHub Releases for a newer version…': 'GitHub Releases\'ta daha yeni bir sürüm aranıyor…',
  'A newer version (<b>{version}</b>) is available. Downloading now…':
    'Daha yeni bir sürüm (<b>{version}</b>) var. Şimdi indiriliyor…',
  'A newer version is available. Downloading now…': 'Daha yeni bir sürüm var. Şimdi indiriliyor…',
  'Downloading the update…': 'Güncelleme indiriliyor…',
  'update-progress::{n}%': '%{n}',
  'Update <b>{version}</b> is ready to install.': '<b>{version}</b> güncellemesi yüklenmeye hazır.',
  'Update is ready to install.': 'Güncelleme yüklenmeye hazır.',
  'The app will quit, swap in the new version, and relaunch automatically.':
    'Uygulama kapanır, yeni sürüme geçer ve kendiliğinden yeniden açılır.',
  'You\'re on the latest version (<b>{version}</b>).': 'En son sürümü kullanıyorsunuz (<b>{version}</b>).',
  'You\'re on the latest version.': 'En son sürümü kullanıyorsunuz.',
  'Update checks are disabled in development mode.': 'Geliştirme modunda güncelleme denetimi kapalıdır.',
  'Run a packaged build to receive auto-updates from GitHub Releases.':
    'GitHub Releases\'tan otomatik güncelleme almak için paketli bir sürüm çalıştırın.',
  'Auto-updates are only available in the packaged desktop app.':
    'Otomatik güncellemeler yalnızca paketli masaüstü uygulamasında var.',
  'We couldn\'t reach the update server.': 'Güncelleme sunucusuna ulaşılamadı.',
  'Please check your internet connection and try again. Your app keeps working normally in the meantime, and it will check again automatically the next time you open it.':
    'İnternet bağlantınızı denetleyip yeniden deneyin. Bu arada uygulama olağan şekilde çalışmaya devam eder ve bir sonraki açılışta kendiliğinden yeniden denetler.',
  'Technical details': 'Teknik ayrıntılar',
  'AI Assistant': 'Yapay zekâ asistanı',
  'ai::Connected': 'Bağlı',
  'ai::Turned off': 'Kapalı',
  'ai::Not connected': 'Bağlı değil',
  'Connect an AI provider or your own AI gateway and AI buttons appear on your notes and tasks. Nothing is sent until you press one.':
    'Bir yapay zekâ sağlayıcısı ya da kendi yapay zekâ ağ geçidinizi (gateway) bağlayın; notlarınızda ve görevlerinizde yapay zekâ düğmeleri görünür. Bir düğmeye basmadığınız sürece hiçbir şey gönderilmez.',
  'Connect your own AI gateway and AI buttons appear on your notes and tasks. Nothing is sent until you press one.':
    'Kendi yapay zekâ ağ geçidinizi (gateway) bağlayın; notlarınızda ve görevlerinizde yapay zekâ düğmeleri görünür. Bir düğmeye basmadığınız sürece hiçbir şey gönderilmez.',
  'You have the most connections Cadence keeps ({max}). Remove one to add your gateway.':
    'Cadence\'in saklayabileceği en fazla bağlantı sayısına ulaştınız ({max}). Ağ geçidinizi eklemek için birini kaldırın.',
  'Your key is stored encrypted on this device.': 'Anahtarınız bu cihazda şifreli olarak saklanır.',
  'Your key is stored in this browser, not encrypted. Use one with a low spending limit.':
    'Anahtarınız bu tarayıcıda şifrelenmeden saklanır. Harcama limiti düşük bir anahtar kullanın.',
  'Could not load snapshots.': 'Otomatik yedekler yüklenemedi.',
  'Restore from "{name}"?': '“{name}” yedeği geri yüklensin mi?',
  'Your current data will be snapshotted first so you can undo this.':
    'Geri dönebilmeniz için önce şu anki verilerinizin bir yedeği alınır.',
  'backup::Restore': 'Geri yükle',
  '({n} archived list)': '({n} arşivlenmiş liste)',
  '({n} archived lists)': '({n} arşivlenmiş liste)',
  'Your latest changes could not be saved, so nothing was restored. Try again in a moment.':
    'Son değişiklikleriniz kaydedilemediği için hiçbir şey geri yüklenmedi. Biraz sonra yeniden deneyin.',
  'Loaded: {summary}.': 'Yüklenen: {summary}.',
  'Reloading…': 'Yeniden yükleniyor…',
  'Restore failed.': 'Geri yüklenemedi.',
  'Backup & recovery': 'Yedekleme ve kurtarma',
  '{n} snapshot': '{n} otomatik yedek',
  '{n} snapshots': '{n} otomatik yedek',
  'One file with <b>everything</b>: notes, tasks, teams, settings, all images and files, and note version history. Use it as a safety copy, to move to a new computer, or to bring your data into another account.':
    '<b>Her şeyi</b> içeren tek bir dosya: notlar, görevler, ekipler, ayarlar, tüm görseller ve dosyalar, not sürüm geçmişi. Güvenlik kopyası olarak, yeni bir bilgisayara geçmek ya da verilerinizi başka bir hesaba taşımak için kullanın.',
  'One file with your <b>notes, tasks, settings, images and files</b>. Use it as a safety copy or to move to another device.':
    '<b>Notlarınızı, görevlerinizi, ayarlarınızı, görsellerinizi ve dosyalarınızı</b> içeren tek bir dosya. Güvenlik kopyası olarak ya da başka bir cihaza geçmek için kullanın.',
  'Save everything into one .zip file': 'Her şeyi tek bir .zip dosyasına kaydet',
  'Download backup': 'Yedeği indir',
  'Choose a backup file, then decide to add it or replace what is here':
    'Bir yedek dosyası seçin, ardından buradakilere eklemeyi ya da buradakileri onunla değiştirmeyi seçin',
  'Importing shows what is inside first, then asks whether to <b>add</b> it to what is here or <b>replace</b> what is here.':
    'İçe aktarırken önce dosyanın içinde ne olduğu gösterilir, sonra buradakilere <b>eklemek</b> mi yoksa buradakileri yedekle <b>değiştirmek</b> mi istediğiniz sorulur.',
  'AI API keys are never included; importing keeps the keys this device already has.':
    'Yapay zekâ API anahtarları yedeğe hiçbir zaman eklenmez; içe aktarırken bu cihazdaki anahtarlar korunur.',
  'Advanced': 'Gelişmiş',
  'A <b>folder</b> backup holds the same things as separate files. Use it for very large libraries that do not fit in one .zip, or to import a folder made by an older version.':
    '<b>Klasör</b> yedeği aynı içeriği ayrı dosyalar halinde tutar. Tek bir .zip dosyasına sığmayan çok büyük arşivler için ya da eski bir sürümün oluşturduğu klasörü içe aktarmak için kullanın.',
  'Export as a folder': 'Klasör olarak dışa aktar',
  'Import a backup folder': 'Yedek klasörünü içe aktar',
  '<b>Text-only JSON</b> has notes and tasks but no images and no version history. Useful for a quick copy or debugging.':
    '<b>Yalnızca metin içeren JSON</b> notları ve görevleri içerir; görsel ve sürüm geçmişi içermez. Hızlı bir kopya ya da hata ayıklama için işe yarar.',
  'Export and Import are turned off by {who}.': 'Dışa ve içe aktarma {who} tarafından kapatıldı.',
  'the app profile': 'uygulama profili',
  'Cadence saves automatic snapshots at launch, sign-in, and before each save — workspace text, images, and note history. Restoring puts that full set back; your current state is snapshotted first so you can undo.':
    'Cadence açılışta, girişte ve her kayıttan önce otomatik yedek alır: metinler, görseller ve not geçmişi. Geri yükleme bu içeriğin tamamını geri getirir; geri dönebilmeniz için önce şu anki durumun yedeği alınır.',
  '<b>Current workspace:</b> {summary}.': '<b>Şu anki verileriniz:</b> {summary}.',
  'Daily full backup folder': 'Günlük tam yedek klasörü',
  'Optional. In-app snapshots keep working as before. If you choose a folder, Cadence also writes one <b>full export</b> there per day (data, images, note history) — so a copy survives even if the app is removed. Files are <b>readable on disk</b> (same as Export full backup) — pick a private folder. Older daily folders are pruned automatically (see below). Restore with <b>Import backup folder</b>.':
    'İsteğe bağlı. Uygulama içi otomatik yedekler eskisi gibi çalışmaya devam eder. Bir klasör seçerseniz Cadence oraya her gün bir <b>tam yedek</b> de yazar (veriler, görseller, not geçmişi); böylece uygulama kaldırılsa bile bir kopya kalır. Dosyalar <b>diskte şifresiz okunabilir</b> (tam yedek dışa aktarmadaki gibi); başkalarının erişemeyeceği bir klasör seçin. Eski günlük klasörler kendiliğinden silinir (aşağıya bakın). Geri yüklemek için <b>Yedek klasörünü içe aktar</b>\'ı kullanın.',
  '<b>Folder:</b> {path}': '<b>Klasör:</b> {path}',
  'No folder selected — daily off-app backup is off.':
    'Klasör seçilmedi; uygulama dışına günlük yedek alma kapalı.',
  'Last daily backup: {when} ({date}).': 'Son günlük yedek: {when} ({date}).',
  'Last daily backup: {when}.': 'Son günlük yedek: {when}.',
  'Last attempt failed: {error}': 'Son deneme başarısız oldu: {error}',
  'Daily backup': 'Günlük yedek',
  'Could not set folder.': 'Klasör ayarlanamadı.',
  'Daily backup folder set': 'Günlük yedek klasörü ayarlandı',
  'The first full backup is starting now; after that one runs per day.':
    'İlk tam yedek şimdi başlıyor; ardından her gün bir yedek alınır.',
  'Change folder': 'Klasörü değiştir',
  'Choose folder': 'Klasör seç',
  'Your latest changes could not be saved, so no backup was written.':
    'Son değişiklikleriniz kaydedilemediği için yedek yazılmadı.',
  'Backup failed.': 'Yedek alınamadı.',
  'Daily backup written': 'Günlük yedek yazıldı',
  'Folder updated.': 'Klasör güncellendi.',
  'Backup now': 'Şimdi yedekle',
  'Stop daily folder backups?': 'Günlük klasör yedekleri durdurulsun mu?',
  'In-app automatic snapshots are unchanged. Existing files in the folder are not deleted.':
    'Uygulama içi otomatik yedekler değişmez. Klasördeki dosyalar silinmez.',
  'Clear folder setting': 'Klasör ayarını kaldır',
  'Could not clear setting.': 'Ayar kaldırılamadı.',
  'Daily backup folder cleared': 'Günlük yedek klasörü ayarı kaldırıldı',
  'Off-app daily backups are off.': 'Uygulama dışına günlük yedek alma kapalı.',
  'daily-backup::Clear': 'Kaldır',
  '<b>Heads up:</b> Cadence refused to overwrite your data file because it cannot be decrypted with the current session key. Your data is still on disk — pick a recent backup below and restore it.':
    '<b>Dikkat:</b> Veri dosyanız şu anki oturum anahtarıyla çözülemediği için Cadence dosyanın üzerine yazmadı. Verileriniz hâlâ diskte; aşağıdan yakın tarihli bir yedek seçip geri yükleyin.',
  'Reason: {reason}': 'Neden: {reason}',
  'save-error::unknown': 'bilinmiyor',
  'Reload the snapshot list from disk': 'Otomatik yedek listesini diskten yeniden yükle',
  'Open the Cadence data folder in Finder / Explorer': 'Cadence veri klasörünü Finder\'da / Explorer\'da aç',
  'Open data folder': 'Veri klasörünü aç',
  'Legacy Leeadman data': 'Eski Leeadman verisi',
  'Pre-rename single-user file. Restoring imports it into your current account.':
    'Ad değişikliğinden önceki tek kullanıcılı dosya. Geri yüklerseniz şu anki hesabınıza aktarılır.',
  'legacy data file': 'eski veri dosyası',
  'Automatic snapshots': 'Otomatik yedekler',
  '{n} local safety copy ({kept}). Pick one to preview or restore — same coverage as a full local backup.':
    'Bu cihazda {n} güvenlik kopyası var ({kept}). Önizlemek ya da geri yüklemek için birini seçin; her biri tam bir yerel yedek kadar kapsamlıdır.',
  '{n} local safety copies ({kept}). Pick one to preview or restore — same coverage as a full local backup.':
    'Bu cihazda {n} güvenlik kopyası var ({kept}). Önizlemek ya da geri yüklemek için birini seçin; her biri tam bir yerel yedek kadar kapsamlıdır.',
  'Snapshot': 'Otomatik yedek',
  'Choose automatic snapshot': 'Otomatik yedek seçin',
  'No automatic snapshots yet. The next save will create one.':
    'Henüz otomatik yedek yok. Bir sonraki kayıtta oluşturulacak.',
  'Other accounts on this machine': 'Bu bilgisayardaki diğer hesaplar',
  'Data files that belong to a different user ID on this computer. Useful if you registered twice by mistake.':
    'Bu bilgisayarda başka bir hesap kimliğine ait veri dosyaları. Yanlışlıkla iki kez kayıt olduysanız işe yarar.',
  'Clear cache?': 'Önbellek temizlensin mi?',
  'Any temporary browser-engine caches on this device will be removed. Tasks, notes, AI keys, backups, and your account list are not affected. The next page load may take a few seconds longer.':
    'Bu cihazdaki geçici tarayıcı motoru önbellekleri silinir. Görevler, notlar, yapay zekâ anahtarları, yedekler ve hesap listeniz etkilenmez. Sonraki sayfa yüklemesi birkaç saniye uzun sürebilir.',
  'Clear cache': 'Önbelleği temizle',
  'Cleared. Chromium caches now use {size}.': 'Temizlendi. Chromium önbellekleri artık {size} yer kaplıyor.',
  'Clear failed.': 'Temizlenemedi.',
  'Storage & cache': 'Depolama ve önbellek',
  'Workspace size by area, plus disk usage on desktop. Cache buttons never touch your tasks, notes, or backups.':
    'Verilerinizin bölümlere göre boyutu ve masaüstündeki disk kullanımı. Önbellek düğmeleri görevlerinize, notlarınıza ya da yedeklerinize asla dokunmaz.',
  'Workspace size by area, and how this browser keeps it. Reloading web assets never touches your tasks or notes.':
    'Verilerinizin bölümlere göre boyutu ve bu tarayıcının onları nasıl sakladığı. Web dosyalarını yeniden yüklemek görevlerinize ya da notlarınıza asla dokunmaz.',
  'Workspace content': 'Veri içeriği',
  'Notes · {n} active': 'Notlar · {n} etkin',
  'Unlocked note titles and bodies in the active list.':
    'Etkin listedeki kilitsiz notların başlıkları ve metinleri.',
  'Notes · {n} archived': 'Notlar · {n} arşivlenmiş',
  'Shelved notes — hidden from Active but still in your workspace file.':
    'Arşivlenmiş notlar; Etkin listesinde görünmez ama çalışma alanı dosyanızda durur.',
  'To-dos · {n} active': 'Yapılacaklar · {n} etkin',
  'Open and completed tasks in active lists.': 'Etkin listelerdeki açık ve tamamlanmış görevler.',
  'To-dos · {n} archived': 'Yapılacaklar · {n} arşivlenmiş',
  'Shelved tasks — hidden from Active but still in your workspace file.':
    'Arşivlenmiş görevler; Etkin listesinde görünmez ama çalışma alanı dosyanızda durur.',
  'Team work · {n} items': 'Ekip çalışması · {n} öğe',
  'Agenda items, goals, and 1:1 notes across teams.':
    'Tüm ekiplerdeki ajanda maddeleri, hedefler ve 1:1 notları.',
  'Teams & people': 'Ekipler ve kişiler',
  'Team metadata, roster, and profile.': 'Ekip bilgileri, üye listesi ve profil.',
  'Settings & other': 'Ayarlar ve diğerleri',
  'Todo lists, AI settings, utility docs, lock state, reminders.':
    'Görev listeleri, yapay zekâ ayarları, araç belgeleri, kilit durumu, hatırlatıcılar.',
  'Workspace JSON total': 'Çalışma alanı JSON toplamı',
  'Sum of the rows above — approximate in-memory size before encryption.':
    'Yukarıdaki satırların toplamı; şifrelemeden önce bellekteki yaklaşık boyut.',
  'Your workspace is stored in this browser\'s local storage — the breakdown above reflects your current data size.':
    'Verileriniz bu tarayıcının yerel depolamasında saklanır; yukarıdaki dağılım şu anki veri boyutunuzu gösterir.',
  'Reload web assets': 'Web dosyalarını yeniden yükle',
  'Use this if the app feels "stuck" on an old version. It re-registers the service worker and refreshes the page; your saved data and AI key are kept.':
    'Uygulama eski bir sürümde "takılı kalmış" gibiyse bunu kullanın. Service worker yeniden kaydedilir ve sayfa yenilenir; kayıtlı verileriniz ve yapay zekâ anahtarınız korunur.',
  'Encrypted workspace files': 'Şifreli çalışma alanı dosyaları',
  'Your workspace on disk (desktop app). Never touched by cache buttons.':
    'Diskteki verileriniz (masaüstü uygulaması). Önbellek düğmeleri asla dokunmaz.',
  'Legacy data file': 'Eski veri dosyası',
  'Pre-accounts era single-user file. Kept until you delete it manually.':
    'Hesaplar gelmeden önceki tek kullanıcılı dosya. Siz elle silene kadar saklanır.',
  'Backups · {n} snapshot': 'Yedekler · {n} otomatik yedek',
  'Backups · {n} snapshots': 'Yedekler · {n} otomatik yedek',
  'Automatic snapshots of data and images — {kept}. Older ones are removed automatically.':
    'Veri ve görsellerin otomatik yedekleri: {kept}. Eskileri kendiliğinden silinir.',
  'Note images and files · {n} file': 'Not görselleri ve dosyaları · {n} dosya',
  'Note images and files · {n} files': 'Not görselleri ve dosyaları · {n} dosya',
  'Images in notes and tasks, and files attached to notes. What you remove frees its space after about a week.':
    'Not ve görevlerdeki görseller ile notlara eklenen dosyalar. Kaldırdıklarınızın yeri yaklaşık bir hafta sonra boşalır.',
  'Backups (other accounts)': 'Yedekler (diğer hesaplar)',
  'Backups for other accounts that exist on this machine.': 'Bu bilgisayardaki diğer hesapların yedekleri.',
  'Browser-engine caches (Chromium)': 'Tarayıcı motoru önbellekleri (Chromium)',
  'HTTP / code / GPU / shader caches. Safe to clear; will repopulate as needed.':
    'HTTP / kod / GPU / shader önbellekleri. Temizlemek güvenlidir; gerektikçe yeniden dolar.',
  'Total userData folder': 'userData klasörünün toplamı',
  'Refresh sizes': 'Boyutları yenile',
  'Nothing to clear': 'Temizlenecek bir şey yok',
  'Clear browser caches': 'Tarayıcı önbelleklerini temizle',
  'Want to browse the folder? Use <b>Backup & recovery → Open data folder</b> above.':
    'Klasöre göz atmak mı istiyorsunuz? Yukarıdaki <b>Yedekleme ve kurtarma → Veri klasörünü aç</b>\'ı kullanın.',
  'Couldn\'t read sizes: {error}': 'Boyutlar okunamadı: {error}',
  'Calculating sizes…': 'Boyutlar hesaplanıyor…',
  'Breakdown': 'Dağılım',
  'Not present on this machine.': 'Bu bilgisayarda yok.',
  '{n} items': '{n} öğe',
  '({n} archived)': '({n} arşivlenmiş)',
  '({n} locked)': '({n} kilitli)',
  'snapshot::empty': 'boş',
  'encrypted (cannot decrypt with current password)': 'şifreli (şu anki parolayla çözülemiyor)',
  'error: {error}': 'hata: {error}',
  'snapshot::unreadable': 'okunamıyor',
  'snapshot::encrypted': 'şifreli',
  '⚠ All todo lists in this snapshot are archived — restoring will look like "empty Todos page". Turn on "Show archived" in Todos after restore.':
    '⚠ Bu yedekteki tüm görev listeleri arşivlenmiş; geri yüklerseniz Yapılacaklar sayfası boş görünür. Geri yükledikten sonra Yapılacaklar\'da “Arşivlenen listeleri göster”i açın.',
  '⚠ This snapshot carries a notes-lock object but no locked notes. The app now auto-cleans this on load, but it\'s worth picking a cleaner snapshot if you can.':
    '⚠ Bu yedekte not kilidi bilgisi var ama kilitli not yok. Uygulama bunu artık açılışta kendiliğinden temizliyor; yine de olabiliyorsa daha temiz bir yedek seçin.',
  'Show this file in Finder / Explorer': 'Bu dosyayı Finder\'da / Explorer\'da göster',
  'Reveal': 'Göster',
  'snapshot::live': 'kullanımda',
  'just now': 'az önce',
  '{n}m ago': '{n} dk önce',
  '{n}h ago': '{n} sa önce',
  '{n}d ago': '{n} gün önce',
  'Before save': 'Kaydetmeden önce',
  'Before import': 'İçe aktarmadan önce',
  'Before write': 'Yazmadan önce',
  'Before layout change': 'Düzen değişikliğinden önce',
  'Before password change': 'Parola değişikliğinden önce',
  'Before recovery': 'Kurtarmadan önce',
  'At launch': 'Açılışta',
  'After sign-in': 'Girişten sonra',
  'unknown time': 'zamanı bilinmiyor',
  'Generate new recovery codes': 'Yeni kurtarma kodları oluşturun',
  'Password reset succeeded. Create and save a fresh set of recovery codes for this device. If you use Notes recovery, renew it from the Notes page: it still needs your previous account password.':
    'Parola sıfırlandı. Bu cihaz için yeni bir kurtarma kodu seti oluşturup kaydedin. Notlar kurtarmasını kullanıyorsanız Notlar sayfasından yenileyin: hâlâ önceki hesap parolanızı istiyor.',
  'recovery::New': 'Yeni',
  'Save your new recovery codes': 'Yeni kurtarma kodlarınızı kaydedin',
  'Could not save recovery codes': 'Kurtarma kodları kaydedilemedi',
  'Not kept on this Mac': 'Bu Mac\'te saklanmadı',
  'Your new codes work, but this Mac could not keep them. Use the copy you saved.':
    'Yeni kodlarınız geçerli ama bu Mac onları saklayamadı. Kaydettiğiniz kopyayı kullanın.',
  'Recovery codes saved': 'Kurtarma kodları kaydedildi',
  'Keep them somewhere safe — we cannot show them again.':
    'Kodları güvenli bir yerde saklayın; bir daha gösterilemezler.',
  'Could not create recovery codes': 'Kurtarma kodları oluşturulamadı',
  'Removed from this Mac': 'Bu Mac\'ten kaldırıldı',
  'Your recovery codes still work. Use the copy you saved.':
    'Kurtarma kodlarınız hâlâ geçerli. Kaydettiğiniz kopyayı kullanın.',
  'Still on this Mac': 'Hâlâ bu Mac\'te',
  'recovery::Not set up': 'Ayarlanmadı',
  'recovery::Not confirmed': 'Onaylanmadı',
  'recovery::Active': 'Etkin',
  'Active since {date}': '{date} tarihinden beri etkin',
  'Active on this device': 'Bu cihazda etkin',
  'Not configured': 'Ayarlanmadı',
  'Like a crypto wallet seed phrase — these codes let you reset your account password on <b>this device only</b>. No server is involved. Changing your password clears the old codes; generate a fresh set afterward.':
    'Kripto cüzdanlarındaki kurtarma ifadesi gibi: bu kodlarla hesap parolanızı <b>yalnızca bu cihazda</b> sıfırlayabilirsiniz. Hiçbir sunucu işin içinde değildir. Parolanızı değiştirdiğinizde eski kodlar silinir; ardından yeni bir set oluşturun.',
  'You have not confirmed that you saved the codes shown at sign-up. If you do not have them, make a new set below.':
    'Hesap oluştururken gösterilen kodları kaydettiğinizi onaylamadınız. Kodlar sizde yoksa aşağıdan yeni bir set oluşturun.',
  'Also kept on this Mac, behind Touch ID or your Mac password.':
    'Kodlar bu Mac\'te de Touch ID ya da Mac parolanızla korunarak saklanıyor.',
  'Remove from this Mac': 'Bu Mac\'ten kaldır',
  'Account password (to regenerate codes)': 'Hesap parolası (kodları yeniden oluşturmak için)',
  'Account password (to create codes)': 'Hesap parolası (kod oluşturmak için)',
  'Regenerate recovery codes': 'Kurtarma kodlarını yeniden oluştur',
  'Generate recovery codes': 'Kurtarma kodları oluştur',
  'Regenerating prepares a new set — your previous codes stay active until you confirm you saved the new ones.':
    'Yeniden oluşturma yeni bir set hazırlar; yenilerini kaydettiğinizi onaylayana kadar önceki kodlarınız geçerli kalır.',
  'Could not update this setting.': 'Bu ayar güncellenemedi.',
  'stay-signed-in::Unavailable': 'Kullanılamıyor',
  'Stay signed in': 'Oturum açık kalsın',
  'Skip the password prompt on every app launch. Your encryption key is stored in your operating system\'s keychain (macOS Keychain, Windows Credential Manager, or Linux libsecret) and never written to disk in clear text.':
    'Uygulama her açıldığında parola sorulmaz. Şifreleme anahtarınız işletim sisteminizin anahtar zincirinde (macOS Anahtar Zinciri, Windows Kimlik Bilgisi Yöneticisi ya da Linux libsecret) saklanır ve diske asla açık metin olarak yazılmaz.',
  'Logging out always clears the cached key, so the next launch will ask for your password again until you sign in once more. The PIN lock (below) is independent and keeps protecting the app at launch even when this is on.':
    'Çıkış yaptığınızda saklanan anahtar her zaman silinir; bu yüzden yeniden giriş yapana kadar sonraki açılışlarda parolanız sorulur. PIN kilidi (aşağıda) bundan bağımsızdır; bu ayar açıkken de uygulamayı açılışta korumaya devam eder.',
  'This computer does not expose a secure keychain to Cadence (common on Linux without libsecret). The setting is disabled — you\'ll be asked for your password on every restart, as before.':
    'Bu bilgisayar Cadence\'e güvenli bir anahtar zinciri sunmuyor (libsecret olmayan Linux\'ta sık görülür). Ayar kapalı; eskisi gibi her yeniden başlatmada parolanız sorulacak.',
  'Turn on': 'Aç',
  'Turn off': 'Kapat',
  'App profile': 'Uygulama profili',
  '<b>This is the Cadence for Work build.</b> AI, export and update settings are baked into this build flavor. You can\'t change the preset here — contact your IT administrator if something isn\'t right.':
    '<b>Bu, Cadence for Work sürümü.</b> Yapay zekâ, dışa aktarma ve güncelleme ayarları bu sürüme gömülüdür. Hazır profili buradan değiştiremezsiniz; bir sorun varsa BT yöneticinize başvurun.',
  '<b>This device is managed by your organization.</b> AI, export and update settings are governed by a policy file deployed to this machine. You can\'t change the preset here — contact your IT administrator if something isn\'t right.':
    '<b>Bu cihaz kuruluşunuz tarafından yönetiliyor.</b> Yapay zekâ, dışa aktarma ve güncelleme ayarları bu bilgisayara yüklenmiş bir ilke dosyasıyla belirlenir. Hazır profili buradan değiştiremezsiniz; bir sorun varsa BT yöneticinize başvurun.',
  'Policy path': 'İlke dosyasının yolu',
  'Managed by': 'Yöneten',
  'Base preset': 'Temel profil',
  'Build flavor': 'Sürüm türü',
  'Cadence for Work ({name})': 'Cadence for Work ({name})',
  'Sidecar policy': 'Ek ilke dosyası',
  'Choose the profile that matches where you\'ll use Cadence. You can change this any time — the app remembers your choice on this device.':
    'Cadence\'i nerede kullanacağınıza uyan profili seçin. İstediğiniz zaman değiştirebilirsiniz; uygulama seçiminizi bu cihazda hatırlar.',
  'app-profile::Active': 'Etkin',
  'The active configuration matches none of the three named presets — selecting a card above will overwrite it.':
    'Etkin yapılandırma üç hazır profilden hiçbirine uymuyor; yukarıdan bir kart seçerseniz bu yapılandırmanın yerini alır.',
  'AI assistant': 'Yapay zekâ asistanı',
  'Data export': 'Veri dışa aktarma',
  'Auto updates': 'Otomatik güncellemeler',
  '{name}: enabled': '{name}: açık',
  '{name}: disabled': '{name}: kapalı',
  'AI requests you start, sent straight to the connection you set up.':
    'Başlattığınız yapay zekâ istekleri doğrudan ayarladığınız bağlantıya gönderilir.',
  'JSON backup downloads from the Backup card.': 'Yedek kartından JSON yedek indirme.',
  'Periodic + manual checks against GitHub Releases.': 'GitHub Releases üzerinden düzenli ve elle denetim.',
  'snapshot-kind::Before restore': 'Geri yüklemeden önce',
  "What's new": 'Yenilikler',
  "What's new in Cadence": "Cadence'teki yenilikler",
  'Beta': 'Beta',
  'Released on {date}': 'Yayın tarihi: {date}',
  'All versions on the website': 'Tüm sürümler web sitesinde',
  'Release notes are written in English.': 'Sürüm notları yalnızca İngilizce.',
  'There are no release notes in this version of Cadence.': "Cadence'in bu sürümünde sürüm notu yok.",
  'Earlier versions': 'Önceki sürümler',
};
