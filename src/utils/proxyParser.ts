export type ProxyScheme = 'http' | 'https' | 'socks4' | 'socks5';
export type ProxyType = 'A' | 'B';

export interface ParsedProxy {
  type: ProxyType;
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  password: string;
  label: string;
  raw: string;
}

export function parseProxyLine(rawLine: string): ParsedProxy | null {
  if (!rawLine || typeof rawLine !== 'string') return null;
  let line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;

  let type: ProxyType = 'A';
  if (/^B-\s*/i.test(line)) {
    type = 'B';
    line = line.replace(/^B-\s*/i, '').trim();
  } else if (/^A-\s*/i.test(line)) {
    type = 'A';
    line = line.replace(/^A-\s*/i, '').trim();
  }

  let scheme: ProxyScheme = 'http';
  let body = line;
  const schemeMatch = body.match(/^(https?|socks5h?|socks4):\/\//i);
  if (schemeMatch) {
    const rawScheme = schemeMatch[1].toLowerCase();
    scheme = (rawScheme === 'socks5h' ? 'socks5' : rawScheme) as ProxyScheme;
    body = body.slice(schemeMatch[0].length).trim();
  }

  let host = '';
  let port = NaN;
  let username = '';
  let password = '';

  if (body.includes('@')) {
    const atIdx = body.lastIndexOf('@');
    const authPart = body.slice(0, atIdx);
    const hostPart = body.slice(atIdx + 1);

    const colonAuthIdx = authPart.indexOf(':');
    if (colonAuthIdx !== -1) {
      username = authPart.slice(0, colonAuthIdx).trim();
      password = authPart.slice(colonAuthIdx + 1).trim();
    } else {
      username = authPart.trim();
    }

    const lastColonHostIdx = hostPart.lastIndexOf(':');
    if (lastColonHostIdx !== -1) {
      host = hostPart.slice(0, lastColonHostIdx).trim();
      port = parseInt(hostPart.slice(lastColonHostIdx + 1).trim(), 10);
    }
  } else {
    const parts = body.split(':');
    if (parts.length >= 4) {
      host = parts[0].trim();
      port = parseInt(parts[1].trim(), 10);
      username = parts[2].trim();
      password = parts.slice(3).join(':').trim();
    } else if (parts.length === 2) {
      host = parts[0].trim();
      port = parseInt(parts[1].trim(), 10);
    }
  }

  host = host.replace(/^\[|\]$/g, '');

  if (!host || Number.isNaN(port) || port < 1 || port > 65535) {
    return null;
  }

  return {
    type,
    scheme,
    host,
    port,
    username,
    password,
    label: `[${type}] ${host}:${port}`,
    raw: rawLine.trim(),
  };
}

export function parseProxyList(rawText: string): ParsedProxy[] {
  return rawText
    .split(/\r?\n/)
    .map(parseProxyLine)
    .filter((item): item is ParsedProxy => item !== null);
}
