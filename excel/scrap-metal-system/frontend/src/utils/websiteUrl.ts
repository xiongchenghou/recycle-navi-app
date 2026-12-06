function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function configuredWebsiteUrl(): string | undefined {
  const configured = import.meta.env.VITE_JINWA_WEBSITE_URL?.trim();
  return configured || undefined;
}

function safeHttpUrl(value: string): URL | null {
  if (hasControlCharacter(value) || value.includes('\\')) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
}

export function hasConfiguredWebsiteUrl(): boolean {
  const configured = configuredWebsiteUrl();
  return configured ? safeHttpUrl(configured) !== null : false;
}

/**
 * 官网 signed status の `image` / `adminUrl` を同じ規則で解決する。
 * Preview は VITE_JINWA_WEBSITE_URL を官网 Preview origin に設定し、订单 Preview から
 * production 官网へ誤って画像・管理リンクを向けない。
 */
export function resolveWebsiteUrl(
  value: string | null | undefined,
  websiteBaseUrl = configuredWebsiteUrl(),
): string | null {
  if (value == null || hasControlCharacter(value) || value.includes('\\')) return null;
  const source = value.trim();
  if (!source) return null;

  // protocol-relative URL は設定済み origin の外へ抜けられるため受け付けない。
  if (source.startsWith('//')) return null;

  // 絶対 URL は URL parser で scheme を確定し、http(s) だけを許可する。
  const absolute = safeHttpUrl(source);
  if (absolute) return absolute.toString();
  // parser が解釈できた非 http(s) scheme は相対 URL として再解釈しない。
  try {
    new URL(source);
    return null;
  } catch {
    // 相対 URL は下の明示的な官网 origin でのみ解決する。
  }

  if (!websiteBaseUrl) return null;
  const base = safeHttpUrl(websiteBaseUrl.trim());
  if (!base) return null;
  try {
    const resolved = new URL(source, base);
    return resolved.origin === base.origin ? resolved.toString() : null;
  } catch {
    return null;
  }
}
