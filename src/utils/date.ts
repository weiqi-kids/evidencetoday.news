/**
 * Format a Date to YYYY-MM-DD in Asia/Taipei timezone.
 */
export function fmtDate(d: Date): string {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
}

/** 內容最後更新日。先寫好、後排程公開的稿，frontmatter 的 updatedDate 會早於 publishDate；
 *  那種情況以發佈日為準，畫面和結構化資料都不該出現「更新早於發佈」。 */
export function modifiedDate(d: { publishDate: Date; updatedDate?: Date }): Date {
  return d.updatedDate && d.updatedDate > d.publishDate ? d.updatedDate : d.publishDate;
}
