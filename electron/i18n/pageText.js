'use strict';

/**
 * Turkish texts of the two small windows (sticky note, quick capture). They are sandboxed static pages that cannot
 * load `tr.cjs`, so their few texts live here. `?lang=tr` comes from the main process. A text with no entry stays
 * English. Only the page's own texts are looked up: note content never passes through here.
 */
(function pageText() {
  const TURKISH = {
    // Sticky note
    'Sticky note': 'Yapışkan not',
    Color: 'Renk',
    'Keep on top': 'Hep üstte tut',
    'Open in Cadence': "Cadence'te aç",
    'Unpin from desktop': 'Masaüstünden kaldır',
    'Unpin from desktop (the note stays)': 'Masaüstünden kaldır (not silinmez)',
    Yellow: 'Sarı',
    Pink: 'Pembe',
    Blue: 'Mavi',
    Green: 'Yeşil',
    Purple: 'Mor',
    Gray: 'Gri',
    'Open in Cadence to see the rest.': "Devamını görmek için Cadence'te açın.",
    'Untitled note': 'Adsız not',
    'This note changed. Showing the latest.': 'Bu not değişti. En güncel hâli gösteriliyor.',
    'This note is open for editing in Cadence.': "Bu not şu anda Cadence'te düzenleniyor.",
    'Cadence is locked.': 'Cadence kilitli.',
    'Cadence is not ready yet. Try again.': 'Cadence henüz hazır değil. Yeniden deneyin.',
    'Could not confirm the change. Showing the latest.': 'Değişikliğin kaydedildiği doğrulanamadı. En güncel hâli gösteriliyor.',
    'Cadence switched accounts.': "Cadence'te hesap değişti.",
    'Could not save the change.': 'Değişiklik kaydedilemedi.',
    // Quick capture
    'Quick capture': 'Hızlı not',
    'Save as': 'Kayıt türü',
    Note: 'Not',
    Task: 'Görev',
    'Quick capture text': 'Hızlı not metni',
    'Write a note…': 'Not yazın…',
    'Write a task…': 'Görev yazın…',
    'Notes are encrypted. This note will be added unlocked; you can lock it from the Notes page.':
      'Notlarınız şifreli. Bu not kilitsiz eklenecek, isterseniz Notlar sayfasından kilitleyebilirsiniz.',
    'Discard this note?': 'Yazdıklarınız kaydedilmeden kapatılsın mı?',
    Keep: 'Yazmaya dön',
    Discard: 'Kaydetmeden kapat',
    'Cadence is quitting. Save this note first?': 'Cadence kapanıyor. Önce yazdıklarınız kaydedilsin mi?',
    'Keep editing': 'Yazmaya dön',
    'Discard and quit': 'Kaydetmeden çık',
    'Save and quit': 'Kaydet ve çık',
    Cancel: 'Vazgeç',
    Save: 'Kaydet',
    '⌘↩ to save · Esc to close': 'Kaydetmek için ⌘↩ · Kapatmak için Esc',
    'Ctrl+Enter to save · Esc to close': 'Kaydetmek için Ctrl+Enter · Kapatmak için Esc',
    'Cadence is locked. Open Cadence and unlock it first.': "Cadence kilitli. Önce Cadence'e gidip kilidini açın.",
    'Write something first.': 'Önce bir şey yazın.',
    'This is too long for a quick capture.': 'Bu metin hızlı not için çok uzun.',
    'Cadence is not ready yet. Your text is still here.': 'Cadence henüz hazır değil. Yazdıklarınız burada duruyor.',
    'It may already be saved. Check Notes/To-dos before saving again.':
      'Kaydedilmiş olabilir. Yeniden kaydetmeden önce Notlar ve Yapılacaklar sayfalarına bakın.',
    'Cadence switched accounts before this was saved. Your text is still here.':
      "Bu kaydedilmeden Cadence'te hesap değişti. Yazdıklarınız burada duruyor.",
    'Could not save. Your text is still here.': 'Kaydedilemedi. Yazdıklarınız burada duruyor.',
  };

  const turkish = new URLSearchParams(window.location.search).get('lang') === 'tr';
  const text = (source) =>
    (turkish && Object.prototype.hasOwnProperty.call(TURKISH, source) && TURKISH[source]) || source;
  window.cadencePageText = text;
  if (!turkish) return;

  document.documentElement.lang = 'tr';
  document.title = text(document.title);
  // Runs before the page's own script, so the page holds only its static texts here.
  for (const el of document.querySelectorAll('*')) {
    for (const name of ['aria-label', 'title', 'placeholder']) {
      const value = el.getAttribute(name);
      if (value) el.setAttribute(name, text(value));
    }
    for (const node of el.childNodes) {
      const own = node.nodeType === 3 ? node.nodeValue.trim() : '';
      if (own && text(own) !== own) node.nodeValue = text(own);
    }
  }
})();
