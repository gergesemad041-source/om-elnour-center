import { normalizeArabic } from "./state.js";
import { reportSystemNote } from "./system-notes.js";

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

// بحث محلي ذكي لمساعد التحضير بدون أي رسائل تقنية أمام الزوار
function localPrepFallback(prompt, items, isPublicPortal = false) {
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

  // رسالة نظيفة واحترافية تماماً في لينكات الحجز (بدون ذكر Gemini أو Vercel أو أخطاء)
  const advice = isPublicPortal
    ? (scored.length
        ? 'إليك أنسب الوسائل المتوفرة في المركز لموضوع درسك. يمكنك إضافتها لطلب الحجز مباشرة.'
        : 'لم نجد تطابقاً مباشراً حالياً — جرّب كتابة كلمة أقصر أو تصفح الأقسام، ويمكنك أيضاً طلب تجهيز وسيلة غير موجودة.')
    : (scored.length
        ? 'إليك أقرب الوسائل المتوفرة بالبحث الذكي.'
        : 'لم يتم العثور على تطابق مباشر — جرّب كلمات أبسط.');

  return {
    advice,
    recommended: scored.map((s) => ({
      id: s.item.id,
      reason: `${s.item.category ? `قسم ${s.item.category}` : 'متوفر بالمركز'} — متاح منه ${s.item.availableQty ?? 0} قطعة.`
    })),
    isFallback: true
  };
}

export async function checkGeminiHealth({ testConnection = false } = {}) {
  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'health_check', testConnection })
    });
    const data = await res.json();
    return { ...data, httpOk: res.ok };
  } catch (err) {
    return { ok: false, configured: false, error: err.message || 'تعذر الوصول إلى /api/gemini' };
  }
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
      reportSystemNote({
        source: 'internal_app',
        severity: 'warning',
        category: 'ai',
        title: 'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مضاف في Vercel',
        details: 'أثناء تشغيل التصنيف الذكي في قسم المحتويات، تم استخدام التصنيف المحلي لأن متغير البيئة GEMINI_API_KEY غير مضاف في إعدادات مشروع Vercel.',
        fingerprint: 'ai_missing_key_internal_tag'
      });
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
    reportSystemNote({
      source: 'internal_app',
      severity: 'error',
      category: 'ai',
      title: 'تعذر تشغيل التصنيف الذكي (Gemini API)',
      details: err.message || 'خطأ غير متوقع عند استدعاء /api/gemini (tag_items)',
      fingerprint: `ai_error_tag_items`
    });
    return {
      error: err.message,
      missingKey: false,
      isFallback: true,
      results: items.map((it) => ({ id: it.id, tags: localTagFallback(it) }))
    };
  }
}

export async function askPrepAssistant(prompt, items, opts = {}) {
  const { isPublicPortal = false, source = isPublicPortal ? 'book_internal' : 'internal_app' } = opts;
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
      reportSystemNote({
        source,
        severity: 'warning',
        category: 'ai',
        title: 'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مضاف في Vercel',
        details: `تم استخدام البحث المحلي البديل في "مساعد التحضير الذكي" بدون إظهار أي رسالة خطأ للمستخدم (بحث: "${String(prompt || '').slice(0, 80)}"). أضف GEMINI_API_KEY في Vercel وأعد النشر (Redeploy).`,
        fingerprint: `ai_missing_key_${source}`
      });
      return { missingKey: true, ...localPrepFallback(prompt, items, isPublicPortal) };
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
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
  } catch (err) {
    reportSystemNote({
      source,
      severity: 'error',
      category: 'ai',
      title: 'تعذر اتصال مساعد التحضير بخدمة Gemini',
      details: `تم التحويل للبحث المحلي بصمت أمام المستخدم. السبب التقني: ${err.message || 'غير معروف'}`,
      fingerprint: `ai_error_prep_${source}`
    });
    return { missingKey: false, ...localPrepFallback(prompt, items, isPublicPortal) };
  }
}

export async function verifyNationalIdImage(dataUrl, expectedName = '', opts = {}) {
  const { source = 'book_external' } = opts;
  try {
    const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return { checked: false, note: 'سيتم مراجعة صورة البطاقة بواسطة مسؤول المركز.' };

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
    if (data.missingKey) {
      reportSystemNote({
        source,
        severity: 'warning',
        category: 'ai',
        title: 'فحص البطاقة بالذكاء الاصطناعي غير مفعّل (GEMINI_API_KEY)',
        details: 'مفتاح GEMINI_API_KEY غير مضاف في إعدادات Vercel، لذا يتم تمرير صور البطاقات للمراجعة اليدوية بدون إظهار أي خطأ لصاحب الطلب.',
        fingerprint: `ai_missing_key_id_${source}`
      });
      return { checked: false, note: 'سيتم مراجعة صورة البطاقة بواسطة مسؤول المركز.' };
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data.verification || { checked: false, note: 'سيتم مراجعة صورة البطاقة بواسطة مسؤول المركز.' };
  } catch (err) {
    reportSystemNote({
      source,
      severity: 'error',
      category: 'ai',
      title: 'تعذر فحص صورة البطاقة تلقائياً (Gemini)',
      details: `تم تمرير الطلب للمراجعة اليدوية بدون إظهار أي خطأ للزائر. السبب: ${err.message || 'غير معروف'}`,
      fingerprint: `ai_error_id_${source}`
    });
    return { checked: false, note: 'سيتم مراجعة صورة البطاقة بواسطة مسؤول المركز.' };
  }
}
