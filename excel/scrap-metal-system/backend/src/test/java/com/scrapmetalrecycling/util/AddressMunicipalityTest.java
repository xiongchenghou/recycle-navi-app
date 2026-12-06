package com.scrapmetalrecycling.util;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

/** 候補カードの住所は市区町村まで（C・大王 2026-11-18）。丁目・番地を 1 字も出さない */
class AddressMunicipalityTest {

    @ParameterizedTest(name = "{0} → {1}")
    @CsvSource(delimiter = '|', nullValues = "NULL", value = {
            "東京都千代田区丸の内1-1-1|東京都千代田区",
            "東京都千代田区市ヶ谷本村町5|東京都千代田区",
            "東京都八王子市元本郷町3-24-1|東京都八王子市",
            "東京都西多摩郡瑞穂町箱根ケ崎2335|東京都西多摩郡瑞穂町",
            "神奈川県横浜市中区山下町1-2-3|神奈川県横浜市中区",
            "神奈川県横浜市港北区新横浜2丁目|神奈川県横浜市港北区",
            "千葉県千葉市花見川区幕張町|千葉県千葉市花見川区",
            "千葉県市川市市川1-1-1|千葉県市川市",
            "千葉県市原市国分寺台中央1|千葉県市原市",
            "千葉県印旛郡酒々井町中央台|千葉県印旛郡酒々井町",
            "三重県四日市市諏訪町1-5|三重県四日市市",
            "広島県廿日市市下平良1丁目|広島県廿日市市",
            "福島県郡山市朝日1-23-7|福島県郡山市",
            "大阪府大阪市北区梅田1-1|大阪府大阪市北区",
            "北海道札幌市中央区北1条西2丁目|北海道札幌市中央区",
            "北海道虻田郡倶知安町北1条|北海道虻田郡倶知安町",
            "京都府京都市中京区寺町通御池上る|京都府京都市中京区",
            "埼玉県川口市本町4-1-1|埼玉県川口市",
            "鹿児島県鹿児島市山下町11-1|鹿児島県鹿児島市",
            "  神奈川県 相模原市 緑区 橋本 |神奈川県相模原市緑区",
            "横浜市中区山下町1|横浜市中区",
            "丸の内1-1-1|''",
            "NULL|''",
    })
    void cutsAtMunicipality(String address, String expected) {
        assertThat(AddressMunicipality.of(address)).isEqualTo(expected);
    }
}
