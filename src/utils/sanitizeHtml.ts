import DOMPurify from 'dompurify';

export interface SanitizedEmailResult {
  html: string;
  hasBlockedExternalImages: boolean;
}

export function sanitizeEmailHtml(
  rawHtml: string,
  options: {allowExternalImages: boolean},
): SanitizedEmailResult {
  if (!rawHtml || !rawHtml.trim()) {
    return {html: '', hasBlockedExternalImages: false};
  }

  let hasBlockedExternalImages = false;

  const clean = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: {html: true},
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'meta', 'base'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'srcdoc'],
    ADD_ATTR: ['target', 'rel'],
    ALLOW_DATA_ATTR: false,
  });

  // Parse sanitized fragment to safely rewrite links and optionally block external images
  const doc = new DOMParser().parseFromString(clean, 'text/html');

  const anchors = doc.querySelectorAll('a');
  anchors.forEach((a) => {
    const href = (a.getAttribute('href') || '').trim();
    if (/^(javascript|vbscript|data):/i.test(href)) {
      a.removeAttribute('href');
    } else if (href) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  });

  const images = doc.querySelectorAll('img');
  images.forEach((img) => {
    const src = (img.getAttribute('src') || '').trim();
    if (/^(javascript|vbscript):/i.test(src)) {
      img.remove();
      return;
    }
    const isExternal = /^https?:\/\//i.test(src) || src.startsWith('//');
    if (isExternal && !options.allowExternalImages) {
      hasBlockedExternalImages = true;
      img.removeAttribute('src');
      img.setAttribute('alt', img.getAttribute('alt') || 'External image hidden');
      img.className =
        'inline-block rounded border border-dashed border-neutral-500/40 px-2 py-1 text-xs text-neutral-400';
    } else {
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.setAttribute('loading', 'lazy');
    }
  });

  return {
    html: doc.body.innerHTML,
    hasBlockedExternalImages,
  };
}
