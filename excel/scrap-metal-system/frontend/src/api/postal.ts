import client from './client';
import { counterAgentClient } from './counterAgent';

/**
 * 住所の選択肢（便4）。日本郵便の公開データだけを返す口。
 *
 * <h2>2 つの通路が居る</h2>
 *
 * 同じ選択肢を、操作員の PC（JWT）と客の iPad（設備資格）の両方が読む。
 * <b>axios の実例を分ける</b>のは counterAgent.ts の 3 つの理由がそのまま当てはまるため
 * —— とくに「401 で客の目の前にログイン画面が出る」。
 *
 * <p>後端は判断と SQL を `PostalAddressService` 1 本に寄せてあり、
 * ここも同じ形を写す（薄い殻を 2 つ、中身は 1 つ）。</p>
 */

export interface PostalAddressRow {
  postalCode: string;
  prefecture: string;
  city: string;
  town: string;
  prefectureKana?: string;
  cityKana?: string;
  townKana?: string;
  cityRow?: string;
  townRow?: string;
  townListable?: boolean;
}

export interface CityRow { city: string; cityKana: string; cityRow: string }
export interface TownRow { town: string; townKana: string; townRow: string }
export interface RegionRow { name: string; prefectures: string[] }
export interface RegionsResponse { regions: RegionRow[]; kanaRows: string[] }

/** PC 側（操作員） */
export const postalApi = {
  regions: () => client.get<RegionsResponse>('/postal/regions').then((r) => r.data),
  byCode: (code: string) =>
    client.get<PostalAddressRow[]>(`/postal/code/${encodeURIComponent(code)}`).then((r) => r.data),
  cities: (prefecture: string, row?: string) =>
    client.get<CityRow[]>('/postal/cities', { params: { prefecture, row } }).then((r) => r.data),
  towns: (prefecture: string, city: string, row?: string) =>
    client.get<TownRow[]>('/postal/towns', { params: { prefecture, city, row } }).then((r) => r.data),
};

/**
 * iPad 側（客）。
 *
 * <p>⚠️ パスは<b>後端の完全一致の集合</b>（`COUNTER_AGENT_PATHS`）と 1 文字も違ってはいけない。
 * 違うと JWT を要求され、iPad から 401 が返る —— <b>静かに壊れるのではなく
 * その機能だけが動かない</b>ので、実機で 1 度触れば気づける。</p>
 */
export const counterPostalApi = {
  regions: () =>
    counterAgentClient.get<RegionsResponse>('/counter-agent/postal/regions').then((r) => r.data),
  byCode: (code: string) =>
    counterAgentClient.get<PostalAddressRow[]>('/counter-agent/postal/code', { params: { code } })
      .then((r) => r.data),
  cities: (prefecture: string, row?: string) =>
    counterAgentClient.get<CityRow[]>('/counter-agent/postal/cities', { params: { prefecture, row } })
      .then((r) => r.data),
  towns: (prefecture: string, city: string, row?: string) =>
    counterAgentClient.get<TownRow[]>('/counter-agent/postal/towns', { params: { prefecture, city, row } })
      .then((r) => r.data),
};

/** 画面はこの型だけ知っていればよい（PC でも iPad でも同じ形） */
export type PostalApi = typeof counterPostalApi;
