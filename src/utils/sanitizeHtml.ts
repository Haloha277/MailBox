import DOMPurify from 'dompurify';

export interface SanitizedEmailResult {
  html: string;
  hasBlockedExternalImages: boolean;
}

const DATA_IMAGE_ALLOWED_RE =
  /^data:image\/(png|jpe?g|gif|webp|bmp|avif|x-icon);base64,/i;

function normalizeLazyImagesBeforeSanitize(rawHtml: string): string {
  try {
    const preDoc = new DOMParser().parseFromString(rawHtml, 'text/html');
    preDoc.querySelectorAll('img').forEach((img) => {
      const currentSrc = (img.getAttribute('src') || '').trim();
      const lazySrc =
        img.getAttribute('data-src') ||
        img.getAttribute('data-original') ||
        img.getAttribute('data-url') ||
        '';
      const cleanedLazy = lazySrc.trim();
      if (
        cleanedLazy &&
        (/^https?:\/\//i.test(cleanedLazy) || cleanedLazy.startsWith('//')) &&
        (!currentSrc ||
          currentSrc.startsWith('data:image/gif') ||
          currentSrc.includes('spacer') ||
          currentSrc.includes('blank'))
      ) {
        img.setAttribute('src', cleanedLazy);
      }
    });
    return preDoc.body.innerHTML;
  } catch {
    return rawHtml;
  }
}

export function sanitizeEmailHtml(
  rawHtml: string,
  options: {allowExternalImages: boolean},
): SanitizedEmailResult {
  if (!rawHtml || !rawHtml.trim()) {
    return {html: '', hasBlockedExternalImages: false};
  }

  let hasBlockedExternalImages = false;
  const normalizedHtml = normalizeLazyImagesBeforeSanitize(rawHtml);

  const clean = DOMPurify.sanitize(normalizedHtml, {
    USE_PROFILES: {html: true},
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'meta', 'base'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'srcdoc'],
    ADD_ATTR: ['target', 'rel'],
    ALLOW_DATA_ATTR: false,
  });

  // Parse sanitized fragment to safely rewrite links and handle external/inline images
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
    let src = (img.getAttribute('src') || '').trim();
    if (/^(javascript|vbscript):/i.test(src)) {
      img.remove();
      return;
    }
    if (src.startsWith('data:') && !DATA_IMAGE_ALLOWED_RE.test(src)) {
      img.remove();
      return;
    }
    if (src.startsWith('//')) {
      src = `https:${src}`;
      img.setAttribute('src', src);
    }

    const isExternal = /^https?:\/\//i.test(src);
    if (isExternal && !options.allowExternalImages) {
      hasBlockedExternalImages = true;
      img.removeAttribute('src');
      img.setAttribute('alt', img.getAttribute('alt') || 'External image hidden');
      img.className =
        'inline-block rounded border border-dashed border-neutral-500/40 px-2 py-1 text-xs text-neutral-400';
    } else {
      if (isExternal) {
        img.setAttribute('referrerpolicy', 'no-referrer');
      }
      img.setAttribute('loading', 'lazy');
      img.setAttribute('decoding', 'async');
    }
  });

  return {
    html: doc.body.innerHTML,
    hasBlockedExternalImages,
  };
}
