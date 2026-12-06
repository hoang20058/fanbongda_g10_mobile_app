import { config } from '../config.js';
import { AnalysisInput } from './input.js';
import { numbersInInput } from './templates.js';

/**
 * Dịch vụ LLM phía server (mục 8). Dùng API tương thích OpenAI Chat Completions nên có thể trỏ
 * tới OpenAI, Google Gemini (endpoint tương thích OpenAI), Groq, Ollama…
 * Khóa AI chỉ nằm ở backend (NFR04).
 */

export class LlmTimeoutError extends Error {}
export class LlmValidationError extends Error {}

export function llmConfigured() {
  return Boolean(config.llm.apiKey);
}

/** Giới hạn số lần gọi AI mỗi giờ để kiểm soát chi phí (NFR06). */
const budget = { windowStart: Date.now(), used: 0 };
export function takeLlmBudget(): boolean {
  if (Date.now() - budget.windowStart > 3600_000) {
    budget.windowStart = Date.now();
    budget.used = 0;
  }
  if (budget.used >= config.llm.maxCallsPerHour) return false;
  budget.used++;
  return true;
}

const SYSTEM_PROMPT = `Bạn là trợ lý viết nhận xét bóng đá bằng tiếng Việt cho ứng dụng người hâm mộ.
Quy tắc bắt buộc:
- CHỈ dùng dữ liệu trong JSON được cung cấp. Không thêm cầu thủ, sự kiện, lý do hay con số nào khác.
- Không suy diễn nguyên nhân (ví dụ chiến thuật, tâm lý, lỗi trọng tài) và không đưa xác suất thắng.
- Nếu nhắc tới xG, nói rõ đó là số bàn thắng kỳ vọng, không phải xác suất thắng.
- Trường có giá trị null nghĩa là "chưa có dữ liệu", không phải số 0.
- Viết 3–5 câu, giọng trung lập, dễ hiểu với người mới xem bóng đá. Không dùng markdown.`;

export async function generateWithLlm(input: AnalysisInput, templateText: string, fetchImpl: typeof fetch = fetch): Promise<{ content: string; model: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.llm.timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(`${config.llm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.apiKey}` },
      body: JSON.stringify({
        model: config.llm.model,
        temperature: 0.3,
        max_tokens: 400,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              `Loại nhận xét: ${input.kind === 'halftime' ? 'sau hiệp một' : input.kind === 'fulltime' ? 'khi kết thúc trận' : `mốc phút ${input.checkpoint}`}.\n` +
              `Dữ liệu trận (JSON):\n${JSON.stringify({ ...input, provider: undefined })}\n\n` +
              `Bản tóm tắt theo mẫu (chính xác, có thể diễn đạt lại tự nhiên hơn):\n${templateText}`,
          },
        ],
      }),
      signal: controller.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new LlmTimeoutError(`AI quá hạn chờ ${config.llm.timeoutMs}ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`AI trả lỗi HTTP ${res.status}`);
  const body: any = await res.json();
  const content: string = String(body?.choices?.[0]?.message?.content ?? '').trim();
  if (!content) throw new LlmValidationError('AI trả về nội dung rỗng');

  // Kiểm tra số liệu: mọi con số trong câu trả lời phải có trong dữ liệu đầu vào (mục 11 — rủi ro LLM)
  const allowed = numbersInInput(input);
  const found = content.match(/\d+(?:[.,]\d+)?(?:\+\d+)?/g) ?? [];
  const unknown = found.filter((x) => !allowed.has(x) && !allowed.has(x.replace(',', '.')));
  if (unknown.length) throw new LlmValidationError(`AI đưa ra số liệu không có trong dữ liệu: ${unknown.slice(0, 5).join(', ')}`);

  return { content, model: String(body?.model ?? config.llm.model) };
}
