package com.scrapmetalrecycling.service;

import java.util.Optional;

/**
 * 特典（counter_perks）の名前の声の置き場。表・Mapper を持つ側（特典の画面の便）が実装する。
 * {@link PerkNameVoiceService} は表を直接読まない —— 列の持ち主を 1 か所にするため。
 */
public interface PerkNameVoiceStore {

    /** 名前の声の状態（列 name_voice_status） */
    enum Status { NONE, PENDING, READY, FAILED }

    /** 特典の日本語名。特典が無ければ empty */
    Optional<String> findJaName(long perkId);

    /** いま入っている声がどの文から作られたか（列 name_voice_text）。無ければ empty */
    Optional<String> findNameVoiceText(long perkId);

    /**
     * 声を書く。READY のときだけ mp3 と text が入り、それ以外は mp3・text とも null（古い声を残さない）。
     * error は FAILED のときの短い理由（鍵・応答の本文を含まない）、それ以外は null。
     */
    void saveNameVoice(long perkId, byte[] mp3, String text, Status status, String error);
}
