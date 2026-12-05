// Vercel Serverless Function — بوابة الذكاء الاصطناعي الآمنة لمركز أم النور
const memoryCache = new Map();

async function callGeminiAPI(apiKey, promptText) {
  const models = [
    process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    'gemini-2.0-flash'
  ];

  let lastError = null;
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: 'application/json'
          }
        })
      });

      const data = await response.json();
      if (!response.ok) {
        lastError = data?.error?.message || `HTTP ${response.status}`;
        continue;
      }

      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!text) {
        lastError = 'Empty response from Gemini';
        continue;
      }
      return JSON.parse(text);
    } catch (err) {
      lastError = err.message;
    }
  }
  throw new Error(lastError || 'Gemini API failed');
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(200).json({
      missingKey: true,
      message: 'مفتاح GEMINI_API_KEY غير مضاف بعد في إعدادات Vercel.'
    });
  }

  try {
    const { action, items, prompt } = req.body || {};

    // 1) التصنيف الذكي للعناصر (توليد كلمات مفتاحية للبحث ومساعد التحضير)
    if (action === 'tag_items') {
      if (!Array.isArray(items) || !items.length) {
        return res.status(400).json({ error: 'No items provided' });
      }
      const batch = items.slice(0, 15).map((it) => ({
        id: it.id,
        name: it.name || '',
        category: it.category || '',
        description: it.description || ''
      }));

      const aiPrompt = `أنت مساعد ذكي لمركز وسائل إيضاح كنسي قبطي (مركز أم النور لخدمة مدارس الأحد).
مطلوب توليد كلمات مفتاحية عربية غنية (tags) لكل عنصر من العناصر التالية عشان تسهل البحث ومساعد التحضير للخدام.
تشمل الكلمات المفتاحية: القصص الكتابية المرتبطة (عهد قديم/جديد)، القيم الروحية، الأعياد، الشخصيات، المرحلة العمرية المناسبة، ونوع النشاط (مسرح، عرايس، ألعاب، ملابس، وسائل إيضاح).
كل عنصر يأخذ من 5 إلى 9 كلمات مفتاحية عربية قصيرة بدون تكرار.

العناصر:
${JSON.stringify(batch)}

أرجع JSON فقط بهذا الشكل:
{
  "results": [
    { "id": "معرف العنصر كما هو", "tags": ["كلمة1", "كلمة2"] }
  ]
}`;

      const parsed = await callGeminiAPI(apiKey, aiPrompt);
      return res.status(200).json({ ok: true, results: parsed.results || [] });
    }

    // 2) مساعد التحضير الذكي للخدام
    if (action === 'prep_assistant') {
      const cleanPrompt = String(prompt || '').trim();
      if (!cleanPrompt) {
        return res.status(400).json({ error: 'Prompt is required' });
      }

      const compactItems = (Array.isArray(items) ? items : []).slice(0, 160).map((it) => ({
        id: it.id,
        code: it.code || '',
        name: it.name || '',
        cat: it.category || '',
        qty: it.availableQty ?? 0,
        tags: (it.tags || []).slice(0, 8)
      }));

      const cacheKey = `prep:${cleanPrompt.toLowerCase()}:${compactItems.length}`;
      if (memoryCache.has(cacheKey)) {
        return res.status(200).json({ ok: true, cached: true, ...memoryCache.get(cacheKey) });
      }

      const aiPrompt = `أنت "مساعد التحضير الذكي" في مركز أم النور لوسائل الإيضاح بمدارس الأحد.
الخادم يسأل عن تحضير درس أو نشاط:
"${cleanPrompt}"

هذه قائمة الأدوات والملابس والعرايس المتوفرة فعلياً في المركز الآن:
${JSON.stringify(compactItems)}

المطلوب:
1. اختر أنسب العناصر الموجودة فعلياً في القائمة أعلاه (بحد أقصى 8 عناصر، ويفضل أن تكون qty > 0) مع شرح مختصر ومبدع لكيفية استخدام كل عنصر في الدرس.
2. إذا لم تجد عنصراً مطابقاً تماماً، اقترح أقرب عناصر يمكن توظيفها، وأضف نصيحة تحضيرية سريعة وعملية للخادم.

أرجع JSON فقط بهذا الشكل:
{
  "advice": "فكرة تحضيرية قصيرة وعملية في 2-4 أسطر باللهجة المصرية المهذبة أو العربية البسيطة",
  "recommended": [
    { "id": "معرف العنصر من القائمة بالضبط", "reason": "إزاي الخادم يستخدمه في الدرس في جملة واحدة" }
  ]
}`;

      const parsed = await callGeminiAPI(apiKey, aiPrompt);
      const out = {
        advice: parsed.advice || '',
        recommended: Array.isArray(parsed.recommended) ? parsed.recommended : []
      };
      if (memoryCache.size > 80) memoryCache.clear();
      memoryCache.set(cacheKey, out);
      return res.status(200).json({ ok: true, ...out });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
};
