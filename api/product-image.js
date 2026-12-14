export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const raw = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const input = String(raw?.url || '');
    const parsed = new URL(input);
    const allowed = host => host === 'bikepointsc.com.br' || host.endsWith('.bikepointsc.com.br');
    if (parsed.protocol !== 'https:' || !allowed(parsed.hostname)) return res.status(400).json({ error: 'URL de produto não permitida.' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
      response = await fetch(parsed.href, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MailingStudio/1.0)', 'Accept': 'text/html,application/xhtml+xml' }
      });
    } finally { clearTimeout(timeout); }
    if (!response.ok) return res.status(502).json({ error: 'Não foi possível abrir a página do produto.' });
    const finalUrl = new URL(response.url);
    if (!allowed(finalUrl.hostname)) return res.status(400).json({ error: 'Redirecionamento externo bloqueado.' });
    const html = (await response.text()).slice(0, 4_000_000);
    const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const candidates = [];
    const add = value => {
      if (!value) return;
      const v = decode(String(value).trim().replace(/^['"]|['"]$/g, ''));
      try {
        const u = new URL(v, finalUrl);
        if (u.protocol === 'https:' && !/\.svg(\?|$)/i.test(u.href)) candidates.push(u.href);
      } catch {}
    };
    // Product JSON-LD has priority over generic social preview images.
    for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const walk = value => {
          if (!value) return;
          if (Array.isArray(value)) return value.forEach(walk);
          if (typeof value !== 'object') return;
          const types = [].concat(value['@type'] || []);
          if (types.some(t => String(t).toLowerCase() === 'product')) {
            const images = [].concat(value.image || []);
            images.forEach(img => add(typeof img === 'string' ? img : img?.url || img?.contentUrl));
          }
          Object.values(value).forEach(walk);
        };
        walk(JSON.parse(match[1]));
      } catch {}
    }
    const meta = /<meta\b[^>]*(?:property|name)=["'](?:og:image:secure_url|og:image|twitter:image)["'][^>]*content=["']([^"']+)["'][^>]*>/gi;
    for (const m of html.matchAll(meta)) add(m[1]);
    const reverseMeta = /<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image:secure_url|og:image|twitter:image)["'][^>]*>/gi;
    for (const m of html.matchAll(reverseMeta)) add(m[1]);
    const title = (html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim();
    const image = candidates.find(url => /\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(url)) || candidates[0] || '';
    return res.status(200).json({ image, title: decode(title), source: image ? 'product-page' : 'not-found' });
  } catch (error) {
    return res.status(200).json({ image: '', title: '', source: 'not-found', message: error.name === 'AbortError' ? 'Tempo esgotado ao consultar o produto.' : 'Não foi possível extrair a imagem.' });
  }
}