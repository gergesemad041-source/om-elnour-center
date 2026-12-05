import { normalizeArabic } from "./state.js";

const PREP_CACHE_PREFIX = 'om_elnour_prep_v1_';
const CACHE_TTL_MS = 15 * 60 * 1000;

// توليد كلمات مفتاحية محلية ذكية كبديل احتياطي لو مفتاح Gemini لسه متضافش
function localTagFallback(item) {
  const raw = `${item.name || ''} ${item.category || ''} ${item.description || ''}`;
  const stopWords = new Set(['من', 'في', 'على', 'عن', 'الى', 'مع', 'او', 'و', 'ال', 'ده', 'دي', 'قطع', 'قطعة', 'عدد', 'كبير', 'صغير']);
  const tokens = raw
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !stopWords.has(w));
  return [...new Set(tokens)].slice(0, 7);
}

// بحث محلي ذكي لمساعد التحضير كبديل احتياطي لو مفتاح Gemini لسه متضافش
function localPrepFallback(prompt, items) {
  const words = normalizeArabic(prompt)
    .split(' ')
    .filter((w) => w.length >= 2);

  const scored = items.map((it) => {
    const hay = normalizeArabic(
      `${it.name || ''} ${it.category || ''} ${it.description || ''} ${(it.tags || []).join(' ')}`
    );
    let score = 0;
    for (const w of words) {
      if (hay.includes(w)) score += 2;
    }
    if ((it.availableQty ?? 0) > 0 && score > 0) score += 1;
    return { item: it, score };
  })
  .filter((x) => x.score > 0)
  .sort((a, b) => b.score - a.score)
  .slice(0, 6);

  return {
    advice: scored.length
      ? 'هذه أقرب الوسائل المتوفرة بالبحث الذكي المحلي. لتفعيل اقتراحات التحضير الكاملة بالذكاء الاصطناعي، أضف مفتاح GEMINI_API_KEY في إعدادات Vercel.'
      : 'لم يتم العثور على تطابق مباشر بالبحث المحلي. جرّب كلمات أبسط أو أضف مفتاح GEMINI_API_KEY في Vercel لتفعيل المساعد الذكي الكامل.',
    recommended: scored.map((s) => ({
      id: s.item.id,
      reason: `متطابق مع كلمات الدرس (${s.item.category || 'عام'}) — متاح منه ${s.item.availableQty ?? 0} قطعة.`
    })),
    isFallback: true
  };
}

export async function generateTagsForItems(items) {
  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'tag_items', items })
    });
    const data = await res.json();

    if (data.missingKey) {
      return {
        missingKey: true,
        results: items.map((it) => ({ id: it.id, tags: localTagFallback(it) }))
      };
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'تعذر الاتصال بالذكاء الاصطناعي');
    }
    return { missingKey: false, results: data.results || [] };
  } catch (err) {
    return {
      error: err.message,
      missingKey: false,
      isFallback: true,
      results: items.map((it) => ({ id: it.id, tags: localTagFallback(it) }))
    };
  }
}

export async function askPrepAssistant(prompt, items) {
  const cacheKey = PREP_CACHE_PREFIX + normalizeArabic(prompt) + '_' + items.length;
  try {
    const cachedRaw = localStorage.getItem(cacheKey);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (Date.now() - cached.ts < CACHE_TTL_MS) {
        return { ...cached.data, fromCache: true };
      }
    }
  } catch {}

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'prep_assistant', prompt, items })
    });
    const data = await res.json();

    if (data.missingKey) {
      return { missingKey: true, ...localPrepFallback(prompt, items) };
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'تعذر الاتصال بالمساعد الذكي');
    }

    const result = {
      missingKey: false,
      advice: data.advice || '',
      recommended: data.recommended || []
    };
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: result }));
    } catch {}
    return result;
  } catch {
    return { missingKey: false, ...localPrepFallback(prompt, items) };
  }
}

export async function verifyNationalIdImage(dataUrl, expectedName = '') {
  try {
    const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return { checked: false, note: 'تعذر قراءة صيغة الصورة.' };

    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verify_id',
        mimeType: match[1],
        imageBase64: match[2],
        expectedName
      })
    });
    const data = await res.json();
    if (data.missingKey || !res.ok || !data.ok) {
      return { checked: false, note: 'سيتم مراجعة صورة البطاقة يدوياً بواسطة مسؤول المركز.' };
    }
    return data.verification || { checked: false, note: 'سيتم المراجعة يدوياً.' };
  } catch {
    return { checked: false, note: 'سيتم مراجعة صورة البطاقة يدوياً بواسطة مسؤول المركز.' };
  }
}
