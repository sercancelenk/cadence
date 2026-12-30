/** Turkish texts: labels on notes and tasks (picker, filter, Labels page). Label names are the user's own words and never translated. */
export const labels: Readonly<Record<string, string>> = {
  // src/components/CommandPalette.tsx, sidebar, page titles
  'Labels': 'Etiketler',
  'Go to Labels': 'Etiketlere git',
  'Everything with this label': 'Bu etiketi taşıyan her şey',

  // src/core/model/mergeWorkspace.ts
  '{n} label': '{n} etiket',
  '{n} labels': '{n} etiket',

  // src/features/labels
  'Everything labelled “{name}”': '“{name}” etiketini taşıyan her şey',
  'Filter by label': 'Etikete göre filtrele',
  'Label filter': 'Etiket filtresi',
  'Only:': 'Yalnızca:',
  'Remove {name} from the filter': '{name} etiketini filtreden çıkar',
  'Clear filter': 'Filtreyi temizle',
  'Find a label or type a new name': 'Etiket arayın ya da yeni bir ad yazın',
  'Find a label or type a new name…': 'Etiket arayın ya da yeni ad yazın…',
  'Find a label': 'Etiket arayın',
  'Find a label…': 'Etiket arayın…',
  'Create “{name}”': '“{name}” etiketini oluştur',
  'No labels yet. Type a name to make the first one.': 'Henüz etiket yok. İlkini oluşturmak için bir ad yazın.',
  '“{name}” is made and added.': '“{name}” oluşturuldu ve eklendi.',
  'No label with that name.': 'Bu adda bir etiket yok.',
  'Manage labels': 'Etiketleri yönet',
  'Labels of {n} notes': '{n} notun etiketleri',
  'Remove label {name}': '{name} etiketini kaldır',
  'Add label': 'Etiket ekle',
  'Labels not changed': 'Etiketler değişmedi',
  'Saving is paused, so nothing was changed. Restart or reload Cadence, then try again.':
    "Kaydetme duraklatıldığı için hiçbir şey değişmedi. Cadence'i yeniden başlatın ya da yeniden yükleyin, sonra yeniden deneyin.",
  'Label “{name}” deleted': '“{name}” etiketi silindi',
  'Its notes and tasks are still here.': 'Notlarınız ve görevleriniz yerinde duruyor.',
  'Labels…': 'Etiketler…',

  // Notes and To-dos
  'No note has all these labels.': 'Bu etiketlerin hepsini taşıyan bir not yok.',
  'No note has this label.': 'Bu etiketi taşıyan bir not yok.',
  'This acts on the whole list, also on tasks the label filter hides. Clear the filter first.':
    'Bu işlem listenin tamamına uygulanır, filtrenin gizlediği görevlere de. Önce filtreyi temizleyin.',
  'No tasks match the label filter': 'Etiket filtresiyle eşleşen görev yok',
  'Your tasks are all still here. Clear the filter to see them.': 'Görevlerinizin hepsi yerinde. Görmek için filtreyi temizleyin.',
  '{n} label chosen': '{n} etiket seçili',
  '{n} labels chosen': '{n} etiket seçili',

  // src/features/agentAccess
  'Labels: {names}': 'Etiketler: {names}',
  'Looked at the labels': 'Etiketlere baktı',
  'Changed labels': 'Etiketleri değiştirdi',
  '{action}: nothing to change': '{action}: değişecek bir şey yoktu',
  'a deleted label': 'silinmiş bir etiket',

  // src/views/LabelsPage.tsx
  'Blue': 'Mavi',
  'Green': 'Yeşil',
  'Purple': 'Mor',
  'Orange': 'Turuncu',
  'Turquoise': 'Turkuaz',
  'Pink': 'Pembe',
  'Amber': 'Kehribar',
  'Red': 'Kırmızı',
  'Grey': 'Gri',
  'Your notes and tasks share these labels. Choose one to see both together.':
    'Notlarınız ve görevleriniz aynı etiketleri kullanır. Birini seçin, ikisini bir arada görün.',
  'All labels': 'Bütün etiketler',
  'No labels yet. Make one here, or on a note or task.': 'Henüz etiket yok. Buradan ya da bir not veya görev üzerinden oluşturabilirsiniz.',
  'New label': 'Yeni etiket',
  'Name of the new label': 'Yeni etiketin adı',
  'There is already a label “{name}”.': '“{name}” adında bir etiket zaten var.',
  'This label is no longer here.': 'Bu etiket artık yok.',
  'Choose a label to see its notes and tasks.': 'Notlarını ve görevlerini görmek için bir etiket seçin.',
  'A label can be on notes and tasks in any list.': 'Bir etiketi hangi listede olursa olsun notlara ve görevlere ekleyebilirsiniz.',
  'Delete label “{name}”?': '“{name}” etiketi silinsin mi?',
  'It is not on any note or task.': 'Hiçbir notta ya da görevde kullanılmıyor.',
  'It is taken off {n} note or task, archived ones included. No note or task is deleted.':
    'Etiket, arşivdekiler dahil {n} kayıttan kaldırılır. Hiçbir not ya da görev silinmez.',
  'It is taken off {n} notes and tasks, archived ones included. No note or task is deleted.':
    'Etiket, arşivdekiler dahil {n} kayıttan kaldırılır. Hiçbir not ya da görev silinmez.',
  'Delete label': 'Etiketi sil',
  'Label name': 'Etiket adı',
  'Colour': 'Renk',
  'Only archived notes and tasks have this label.': 'Bu etiketi yalnızca arşivdeki notlar ve görevler taşıyor.',
  'No note or task has this label yet.': 'Bu etiketi henüz hiçbir not ya da görev taşımıyor.',
  'Notes · {n}': 'Notlar · {n}',
  'Tasks · {n}': 'Görevler · {n}',
  'Show archived ({n})': 'Arşivdekileri göster ({n})',
  'Show all {n}': 'Tümünü göster ({n})',
};
