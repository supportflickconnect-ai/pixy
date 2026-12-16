const express = require('express');
const path = require('path');
const { URL } = require('url');

const app = express();
const PORT = process.env.PORT || 3000;

const cookieJars = new Map();

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

function getCookieJar(sessionId) {
  if (!cookieJars.has(sessionId)) {
    cookieJars.set(sessionId, new Map());
  }
  return cookieJars.get(sessionId);
}

function parseCookies(cookieHeader) {
  const cookies = new Map();
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach(c => {
    const [key, ...val] = c.split('=');
    cookies.set(key.trim(), val.join('=').trim());
  });
  return cookies;
}

function formatCookies(cookieJar, url) {
  const hostname = new URL(url).hostname;
  const cookies = [];
  for (const [key, { value, domain, path, expires, secure, httpOnly }] of cookieJar) {
    if (hostname.endsWith(domain.replace(/^\./, ''))) {
      if (!path || url.includes(path)) {
        if (!expires || new Date(expires) > new Date()) {
          if (!secure || url.startsWith('https:')) {
            cookies.push(`${key}=${value}`);
          }
        }
      }
    }
  }
  return cookies.join('; ');
}

function rewriteHtml(html, baseUrl, proxyPrefix, sessionId) {
  const base = new URL(baseUrl);
  
  return html
    .replace(/(href|src|action|data-src|poster|background)=["']([^"']+)["']/gi, (match, attr, url) => {
      try {
        const absolute = new URL(url, base).href;
        if (/^(data|blob|javascript|mailto|tel):/i.test(absolute)) return match;
        return `${attr}="${proxyPrefix}?url=${encodeURIComponent(absolute)}&session=${sessionId}"`;
      } catch { return match; }
    })
    .replace(/url\(["']?([^"')]+)["']?\)/gi, (match, url) => {
      try {
        const absolute = new URL(url, base).href;
        if (/^(data|blob):/i.test(absolute)) return match;
        return `url("${proxyPrefix}?url=${encodeURIComponent(absolute)}&session=${sessionId}")`;
      } catch { return match; }
    })
    .replace(/<form/gi, `<form data-proxy-session="${sessionId}"`)
    .replace(/<head>/i, `<head><base href="${base.origin}/">`);
}

async function proxyRequest(req, res) {
  const { url, session } = req.query;
  const sessionId = session || 'default';

  if (!url) {
    return res.status(400).json({ error: 'Missing ?url= parameter' });
  }

  let targetUrl;
  try {
    targetUrl = decodeURIComponent(url);
    new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const hostname = new URL(targetUrl).hostname;
  if (hostname === 'localhost' || hostname === '127.0.0.1' || 
      hostname.startsWith('192.168.') || hostname.startsWith('10.') ||
      hostname.match(/^172\.(1[6-9]|2[0-9]|3[0-1])\./) ||
      hostname === '0.0.0.0' || hostname === '::1') {
    return res.status(403).json({ error: 'Access to local addresses blocked' });
  }

  const cookieJar = getCookieJar(sessionId);
  const cookieHeader = formatCookies(cookieJar, targetUrl);

  const isPost = req.method === 'POST';
  const fetchOptions = {
    method: req.method,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': req.headers.accept || '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept-Encoding': 'gzip, deflate, br',
      'Connection': 'keep-alive',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      ...(cookieHeader && { 'Cookie': cookieHeader }),
      ...(req.headers.referer && { 'Referer': req.headers.referer }),
    },
    redirect: 'manual',
  };

  if (isPost) {
    fetchOptions.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    fetchOptions.headers['Origin'] = new URL(targetUrl).origin;
    fetchOptions.headers['Referer'] = targetUrl;
    fetchOptions.body = new URLSearchParams(req.body).toString();
  }

  try {
    console.log(`[Proxy] ${req.method} ${targetUrl}`);
    const response = await fetch(targetUrl, fetchOptions);

    const setCookieHeaders = response.headers.get('set-cookie');
    if (setCookieHeaders) {
      const cookies = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
      cookies.forEach(cookieStr => {
        const [keyVal, ...attrs] = cookieStr.split(';').map(s => s.trim());
        const [key, value] = keyVal.split('=');
        const cookie = { value };
        attrs.forEach(attr => {
          const [k, v] = attr.split('=');
          if (k) cookie[k.toLowerCase()] = v || true;
        });
        cookie.domain = cookie.domain || hostname;
        cookie.path = cookie.path || '/';
        if (cookie.expires) cookie.expires = new Date(cookie.expires).toISOString();
        cookieJar.set(key, cookie);
      });
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (location) {
        const redirectUrl = new URL(location, targetUrl).href;
        console.log(`[Proxy] Redirect to: ${redirectUrl}`);
        return res.redirect(`/proxy?url=${encodeURIComponent(redirectUrl)}&session=${sessionId}`);
      }
    }

    const blockedHeaders = [
      'content-security-policy',
      'content-security-policy-report-only',
      'x-frame-options',
      'x-content-type-options',
      'strict-transport-security',
      'content-encoding',
      'transfer-encoding',
    ];

    response.headers.forEach((value, key) => {
      if (!blockedHeaders.includes(key.toLowerCase())) {
        res.set(key, value);
      }
    });

    res.set('Access-Control-Allow-Origin', '*');
    res.set('X-Frame-Options', 'ALLOWALL');
    res.set('Content-Security-Policy', "frame-ancestors *;");
    res.status(response.status);

    const contentType = response.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html');
    const isCss = contentType.includes('text/css');

    let text = await response.text();

    if (isHtml) {
      text = rewriteHtml(text, targetUrl, '/proxy', sessionId);
      text = text.replace(/<\/head>/i, `
        <script>
          (function() {
            document.addEventListener('click', function(e) {
              const a = e.target.closest('a');
              if (a && a.href && !a.href.startsWith('${window.location.origin}/proxy')) {
                e.preventDefault();
                window.top.postMessage({ type: 'navigate', url: a.href }, '*');
              }
            }, true);
            
            document.addEventListener('submit', function(e) {
              const form = e.target.closest('form');
              if (form && !form.action.includes('/proxy')) {
                e.preventDefault();
                const formData = new FormData(form);
                const params = new URLSearchParams(formData);
                const action = new URL(form.action, window.location.href).href;
                window.top.postMessage({ 
                  type: 'navigate', 
                  url: action + (form.method === 'GET' ? '?' + params : ''),
                  method: form.method,
                  body: form.method === 'POST' ? params.toString() : null
                }, '*');
              }
            }, true);
            
            const observer = new MutationObserver(() => {
              window.top.postMessage({ type: 'title', title: document.title }, '*');
            });
            observer.observe(document.querySelector('title') || document.head, { childList: true });
            window.top.postMessage({ type: 'title', title: document.title }, '*');
            
            const favicon = document.querySelector('link[rel*="icon"]');
            if (favicon) {
              window.top.postMessage({ type: 'favicon', href: favicon.href }, '*');
            }
            
            window.addEventListener('message', (e) => {
              if (e.data?.type === 'getTitle') {
                window.top.postMessage({ type: 'title', title: document.title }, '*');
              }
            });
          })();
        </script>
      </head>`, text);
    } else if (isCss) {
      text = rewriteHtml(text, targetUrl, '/proxy', sessionId);
    }

    res.send(text);
  } catch (err) {
    console.error('[Proxy] Error:', err.message);
    res.status(502).json({ 
      error: 'Proxy error', 
      message: err.message,
      url: targetUrl 
    });
  }
}

app.get('/proxy', proxyRequest);
app.post('/proxy', proxyRequest);

app.delete('/session/:id', (req, res) => {
  cookieJars.delete(req.params.id);
  res.json({ success: true });
});

app.listen(PORT, () => {
  console.log(`Pixy server running at http://localhost:${PORT}`);
});
