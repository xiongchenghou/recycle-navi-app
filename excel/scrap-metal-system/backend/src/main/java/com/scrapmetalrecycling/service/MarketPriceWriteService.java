package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.MarketPriceDTO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;

/**
 * 手入力の相場保存を、変動判定と保存が同じトランザクションになるように束ねる。
 *
 * <p>画面は一件入力でも {@code POST /market-prices/batch} を使う。以前は単件APIだけが
 * 変動アラートを通り、日常画面から保存した建値にはアラートが立たなかった。単件と一括の
 * 両方をこの入口へ集約し、同じ出どころの直前値との比較を必ず先に行う。</p>
 */
@Service
@RequiredArgsConstructor
public class MarketPriceWriteService {

    private final MarketPriceService marketPriceService;
    private final CopperPriceScraperService priceAlertService;

    @Transactional
    public MarketPriceDTO save(MarketPriceDTO dto) {
        return checkAndSave(dto);
    }

    @Transactional
    public List<MarketPriceDTO> saveBatch(List<MarketPriceDTO> dtos) {
        List<MarketPriceDTO> saved = new ArrayList<>(dtos.size());
        for (MarketPriceDTO dto : dtos) {
            // 一件ずつ「直前値を確認→保存」と進める。同じ金属・同じ出どころが
            // 誤って一つのbatchに重複しても、二件目は一件目の保存値と比較できる。
            saved.add(checkAndSave(dto));
        }
        return saved;
    }

    private MarketPriceDTO checkAndSave(MarketPriceDTO dto) {
        if (dto.getDomesticPrice() != null) {
            priceAlertService.checkPriceChangeAlert(
                    dto.getMetalType(), dto.getSource(), dto.getDomesticPrice());
        }
        return marketPriceService.save(dto);
    }
}
