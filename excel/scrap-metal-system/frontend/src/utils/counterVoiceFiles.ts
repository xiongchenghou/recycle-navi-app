/**
 * 受付の声の録音の<b>固定の置き場</b>（大王 2026-11-12 問答卡「录音换成固定地址」）。
 *
 * <p>🔴 録音は {@code public/voice/guide/} に<b>名前を変えずに</b>置き、ここで固定の URL にする。
 * 以前は {@code src/assets/audio/} から import していたので、Vite が構建ごとに中身の hash を名前へ付けていた。
 * 受付 iPad は営業中に版を替えない（10-27・20:00〜06:00 だけ）ので、録り直しの便が出ると
 * 古い版の iPad が古い hash の名前を取りに来て取れず、合成音声へ落ちていた（11-12 に 59 回）。
 * 固定の名前なら、どの版の iPad も<b>今置いてある録音</b>を取る。</p>
 *
 * <p>録り直したとき古い録音が残らないか: Vercel は {@code public/} の物へ
 * {@code Cache-Control: public, max-age=0, must-revalidate} と ETag を付ける（2026-11-12 本番で実測）。
 * 端末は毎回 ETag で確かめるので、入れ替えた録音を次の再生から取る。{@code immutable} を付けないこと。</p>
 *
 * <p>過渡の写し（{@code public/assets/ocr-voice-*-<hash>.mp3}・{@code pc-voice-*-<hash>.mp3} の 97 本）は
 * 2026-11-18 に消した。11-13 以降、受付 iPad が使った版は全部この固定の名前を取る版だった
 * （生産の {@code counter_ux_events.app_version} で実測）。戻さないこと（守りは counterVoiceFiles.guard.test.ts）。</p>
 */

/** 録音の置き場（{@code public/voice/guide/} が配られる URL） */
export const COUNTER_VOICE_FILE_DIR = '/voice/guide/';

/** 録音のファイル名 → 固定の URL（名前に構建の hash は入らない） */
export function counterVoiceFileUrl(fileName: string): string {
  return COUNTER_VOICE_FILE_DIR + fileName;
}
