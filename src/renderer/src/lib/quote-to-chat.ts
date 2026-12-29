export const QUOTE_TO_CHAT_EVENT = 'knowria-quote-to-chat';

export interface QuoteToChatDetail {
  fileName: string;
  quote: string;
  locationHint?: string;
}

/** 把选中的原文片段（附文件名与位置）投递到对话输入框草稿，并切回对话页聚焦 */
export function sendQuoteToChat(detail: QuoteToChatDetail): void {
  const cleanQuote = detail.quote.replace(/\s+/gu, ' ').trim().slice(0, 3000);
  if (!cleanQuote) return;
  const loc = detail.locationHint ? `（${detail.locationHint}）` : '';
  const block = `摘自《${detail.fileName}》${loc}：\n> ${cleanQuote}\n\n关于这段内容，`;
  window.dispatchEvent(new CustomEvent<QuoteToChatDetail>(QUOTE_TO_CHAT_EVENT, { detail: { ...detail, quote: block } }));
}
