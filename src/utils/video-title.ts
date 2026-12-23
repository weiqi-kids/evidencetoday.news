/** YouTube 上的原始標題帶有系列名、上傳序號與製作檔名（「1106 【營養食踐家】…2025 11 06 Topview」），
 *  那是上傳用的，不是給讀者看的。這裡只拿掉那些，標題本文不動。 */
export function cleanVideoTitle(raw: string): string {
  let t = raw
    .replace(/\s*\d{4}[ _-]\d{1,2}[ _-]\d{1,2}\s*(Topview)?\s*$/i, '')
    .replace(/\s*Topview\s*$/i, '')
    .replace(/^\s*(\d{1,2}(?=【)|\d{4}\s+)/, '')
    .replace(/【[^】]*】/g, '')
    .trim();
  // 落單的引號：只有開或只有關
  if (t.includes('「') !== t.includes('」')) t = t.replace(/[「」]/g, '');
  return t || raw;
}
