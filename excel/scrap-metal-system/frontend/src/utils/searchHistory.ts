const MAX_ITEMS = 10;

export function getHistory(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function addHistory(key: string, term: string): void {
  const trimmed = term.trim();
  if (!trimmed) return;
  const list = getHistory(key).filter(item => item !== trimmed);
  list.unshift(trimmed);
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, MAX_ITEMS)));
  } catch {
    // 保存できない環境（容量・プライベートモード）でも検索そのものは止めない
  }
}

export function removeHistory(key: string, term: string): void {
  const list = getHistory(key).filter(item => item !== term);
  localStorage.setItem(key, JSON.stringify(list));
}

export function clearHistory(key: string): void {
  localStorage.removeItem(key);
}
