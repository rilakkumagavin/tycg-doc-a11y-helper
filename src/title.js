// Drops the official-letter framing (有關…一案，請查照。) and keeps what the document is about.
// Shared by the announcement window and the calendar reminder.
function tidyTitle(subject) {
  const original = String(subject || '').replace(/\s+/g, ' ').trim();
  let title = original.replace(/[。.]+$/, '');
  const request = /[，,；;]\s*(?:請|敬請|惠請|懇請|務請|惠予|惠允|准予|並請|並准予|並惠予|並核予|並惠請|詳如|詳見|如說明)[^，,；;]*$/;
  while (request.test(title)) title = title.replace(request, '');
  title = title.replace(/^(?:有關|關於|檢送|檢陳|函送)\s*/, '').replace(/^函轉\s*/, '轉知')
    .replace(/\s*一案$/, '').replace(/(?:暨|及)?(?:相關)?附件各?\s*[1一]\s*份$/, '').replace(/\s*[各]?[1一]\s*份$/, '').trim();
  return title.length >= 6 ? title : original;
}
