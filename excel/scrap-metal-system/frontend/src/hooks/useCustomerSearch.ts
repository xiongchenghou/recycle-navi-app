import { useState, useCallback, useRef, useEffect } from 'react';
import type { Customer } from '../types';
import { customerApi } from '../api/customers';
import { resolvePlateSearchMode } from '../utils/plateSearchMode';

const PAGE_SIZE = 50;
/** 後端 by-plate-prefix の LIMIT（満杯なら打ち切られている） */
const PLATE_PREFIX_LIMIT = 20;

/**
 * 車号は待たずに投げる。
 *
 * <p>本番実測（2026-09-15、RDS で EXPLAIN ANALYZE）: 車号の完全一致は
 * `idx_customer_plate` を引いて **0.115ms**。打てるのは最大4桁なので、
 * 1文字ごとに投げても1回の入力で4問い合わせにしかならない。
 * 待つ理由が「連打を間引く」しか無かったのに、その代償として
 * <b>打ち終えてから 0.3 秒、画面が何も言わない</b>時間が毎回あった。</p>
 */
const PLATE_DEBOUNCE_MS = 0;

/**
 * 顧客名だけは少し待つ。
 *
 * <p>日本語入力は組字の途中でも `onChange` が飛ぶ（「ふ」「ふく」「ふくぜ」…）。
 * 0 にすると1語打つ間に何度も投げ、<b>候補一覧が確定前の読みで飛び跳ねる</b>。
 * 150ms は「押しっぱなしの連打だけを束ねる」長さで、打ち終わってからの
 * 待ちとしては知覚されない。名前検索自体は本番実測 22ms（9,639 行の全表走査）。</p>
 */
const NAME_DEBOUNCE_MS = 150;

/**
 * @param plateExactOnly 車号を常に完全一致で引く（伝票入力）。開単の候補なので後端に証件画像の無い個人を外させる（裁定 107・車号と名前の両方）。
 *   既定 false = 4桁未満は前方一致（顧客の名寄せウィザード）。
 */
export function useCustomerSearch(plateExactOnly = false) {
  const [results, setResults] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [noMatch, setNoMatch] = useState(false);
  const [error, setError] = useState(false);
  const [activeField, setActiveField] = useState<'plate' | 'name' | null>(null);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  /** 車号前方一致が LIMIT で打ち切られたか（続きを入力すれば絞れる、と案内する） */
  const [truncated, setTruncated] = useState(false);
  const [searchKey, setSearchKey] = useState(0);
  const timerRef = useRef<number | null>(null);
  const pageRef = useRef(0);
  const keywordRef = useRef('');
  const loadingRef = useRef(false);
  const requestEpoch = useRef(0);
  /**
   * 直前に投げた（か、いま飛んでいる）問い合わせ。同じものを投げ直さないための控え。
   *
   * <p>本番 2026-09-15 の nginx 実測では、同じ車号 `7878` が 22 秒で <b>11 回</b>、
   * `697` が 6 回問い合わされていた。欄を押すだけで `onFocus` と `onClick` が
   * 両方走って毎回2本ずつ飛んでもいた。応答は全部 200 で、同じ答えを何度も運んでいる。</p>
   *
   * <p>取り直したいとき（画面の釦・Enter）は `force` で明示する —— 自動では省き、
   * 人が求めたときは必ず投げる。</p>
   */
  const lastQueryRef = useRef<string | null>(null);
  /** 直前が失敗なら、同じ語でも投げ直す（「もう一度」が効かないと出口が無い） */
  const errorRef = useRef(false);
  /** 検索中に前の候補を消してよいか（＝欄が変わったか）の判断に使う */
  const activeFieldRef = useRef<'plate' | 'name' | null>(null);

  /**
   * 走っている検索の中止。epoch で結果を捨てるだけだと、車号を 1 字打つたびに前の検索が回線を占めたまま残る
   * （本番の API は HTTP/1.1・同じ宛先へ 6 本まで・長輪詢も 1 本占める）—— 大王 2026-10-15「点候选慢」。
   */
  const abortRef = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    requestEpoch.current += 1;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    loadingRef.current = false;
    return requestEpoch.current;
  }, []);
  useEffect(() => () => { invalidate(); }, [invalidate]);

  /** 検索語が空になった・欄を離れた時の後始末（両検索で共有） */
  const resetToIdle = useCallback(() => {
    setLoading(false);
    setActiveField(null);
    activeFieldRef.current = null;
    setResults([]);
    setNoMatch(false);
    setTotalCount(null);
    setHasMore(false);
    setTruncated(false);
    setError(false);
    lastQueryRef.current = null;
    errorRef.current = false;
  }, []);

  /**
   * 同じ問い合わせをもう一度投げる意味があるか。
   * 欄が変わった・語が変わった・前回が失敗した・人が明示的に求めた、のいずれか。
   */
  const shouldSkip = useCallback((queryKey: string, force?: boolean) => {
    if (force || errorRef.current) return false;
    return lastQueryRef.current === queryKey;
  }, []);

  /**
   * 新しい検索を始める前の見た目の準備。
   *
   * <p>⚠️ <b>同じ欄で続けて打っている間は前の候補を消さない。</b> 消すと1文字ごとに
   * 一覧が白く点滅し、目が候補を追えない。新しい結果が返った時に差し替わる。
   * 欄が変わったときだけは消す（車号の候補が顧客名の欄に残ると別物を指す）。</p>
   */
  const beginSearch = useCallback((field: 'plate' | 'name') => {
    setNoMatch(false);
    setError(false);
    errorRef.current = false;
    setLoading(true);
    setActiveField(field);
    if (activeFieldRef.current !== field) setResults([]);
    activeFieldRef.current = field;
    setTotalCount(null);
    setHasMore(false);
    setTruncated(false);
    setSearchKey(k => k + 1);
  }, []);

  /**
   * Plate number search (独立検索 — 顧客名を使わない)
   * 口径は resolvePlateSearchMode が決める。
   * 伝票入力は常に完全一致、名寄せウィザードのみ4桁未満で前方一致。
   *
   * @param options.force 同じ車号でも投げ直す（手動の再検索）
   */
  const search = useCallback((plateNo: string, options?: { force?: boolean }) => {
    // Sanitize: only allow alphanumeric and hyphens
    const sanitized = plateNo.replace(/[^a-zA-Z0-9-]/g, '');

    if (!sanitized) {
      invalidate();
      resetToIdle();
      return;
    }
    // 口径（完全一致か前方一致か）もキーに含める —— 同じ番号でもモードが変われば別の問い合わせ
    const isPrefix = resolvePlateSearchMode(sanitized, plateExactOnly) === 'prefix';
    if (shouldSkip(`plate|${isPrefix ? 'prefix' : 'exact'}|${sanitized}`, options?.force)) return;

    const epoch = invalidate();
    lastQueryRef.current = `plate|${isPrefix ? 'prefix' : 'exact'}|${sanitized}`;
    beginSearch('plate');
    const { signal } = (abortRef.current = new AbortController());
    const run = async () => {
      try {
        const res = isPrefix
          ? await customerApi.searchByPlatePrefix(sanitized, signal)
          : await customerApi.searchByPlateExact(sanitized, signal, plateExactOnly);
        if (epoch !== requestEpoch.current) return;
        setResults(res.data);
        setNoMatch(res.data.length === 0);
        setTruncated(isPrefix && res.data.length >= PLATE_PREFIX_LIMIT);
      } catch {
        if (epoch !== requestEpoch.current) return;
        setResults([]);
        setNoMatch(false);
        setError(true);
        errorRef.current = true;
        setTruncated(false);
      } finally {
        if (epoch === requestEpoch.current) {
          setLoading(false);
        }
      }
    };
    if (PLATE_DEBOUNCE_MS > 0) {
      timerRef.current = window.setTimeout(run, PLATE_DEBOUNCE_MS);
    } else {
      void run();
    }
  }, [plateExactOnly, invalidate, resetToIdle, shouldSkip, beginSearch]);

  /**
   * Name / pinyin fuzzy search (独立検索 — 車号を使わない)
   * @param options.force 同じ語でも投げ直す（手動の再検索）
   */
  const searchByName = useCallback((keyword: string, options?: { force?: boolean }) => {
    const trimmed = keyword.trim();

    if (!trimmed) {
      invalidate();
      resetToIdle();
      return;
    }
    if (shouldSkip(`name|${trimmed}`, options?.force)) return;

    const epoch = invalidate();
    lastQueryRef.current = `name|${trimmed}`;
    loadingRef.current = true;
    beginSearch('name');
    const { signal } = (abortRef.current = new AbortController());
    keywordRef.current = trimmed;
    pageRef.current = 0;

    timerRef.current = window.setTimeout(async () => {
      try {
        const res = await customerApi.search(trimmed, 0, PAGE_SIZE, signal, plateExactOnly);
        if (epoch !== requestEpoch.current) return;
        setResults(res.data.data);
        setTotalCount(res.data.totalCount);
        setNoMatch(res.data.data.length === 0);
        setHasMore(res.data.data.length < res.data.totalCount);
      } catch {
        if (epoch !== requestEpoch.current) return;
        setResults([]);
        setNoMatch(false);
        setError(true);
        errorRef.current = true;
        setHasMore(false);
      } finally {
        if (epoch === requestEpoch.current) {
          setLoading(false);
          loadingRef.current = false;
        }
      }
    }, NAME_DEBOUNCE_MS);
  }, [plateExactOnly, invalidate, resetToIdle, shouldSkip, beginSearch]);

  /** Load next page of name search results */
  const loadMore = useCallback(async () => {
    if (!hasMore || loadingRef.current) return;
    const epoch = requestEpoch.current;
    const keyword = keywordRef.current;
    loadingRef.current = true;
    setLoading(true);
    try {
      const nextPage = pageRef.current + 1;
      const res = await customerApi.search(keyword, nextPage, PAGE_SIZE, undefined, plateExactOnly);
      if (epoch !== requestEpoch.current) return;
      setResults(prev => [...prev, ...res.data.data]);
      pageRef.current = nextPage;
      setHasMore((nextPage + 1) * PAGE_SIZE < res.data.totalCount);
    } catch {
      // silently fail — user can try scrolling again
    } finally {
      if (epoch === requestEpoch.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [hasMore, plateExactOnly]);

  const clear = useCallback(() => {
    invalidate();
    setSearchKey(k => k + 1);
    setError(false);
    resetToIdle();
  }, [invalidate, resetToIdle]);

  /** Update a single customer in the results list (after inline edit) */
  const updateResult = useCallback((updated: Customer) => {
    setResults(prev => prev.map(c => c.id === updated.id ? updated : c));
  }, []);

  const removeResult = useCallback((id: number) => {
    setResults(prev => prev.filter(c => c.id !== id));
  }, []);

  return { results, loading, noMatch, error, activeField, totalCount, hasMore, truncated, searchKey, search, searchByName, loadMore, clear, updateResult, removeResult };
}
