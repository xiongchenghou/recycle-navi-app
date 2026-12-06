package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.entity.MarketPrice;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;
import java.util.stream.Collectors;

@Service
@Transactional
@RequiredArgsConstructor
public class MarketPriceService {

    private final MarketPriceMapper marketPriceMapper;

    @Transactional(readOnly = true)
    public List<MarketPriceDTO> getLatestAll() {
        return marketPriceMapper.findLatestAll().stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public MarketPriceDTO getLatest(String metalType) {
        MarketPrice mp = marketPriceMapper.findLatestByType(metalType);
        return mp != null ? toDTO(mp) : null;
    }

    @Transactional(readOnly = true)
    public List<MarketPriceDTO> getHistory(String metalType, int days) {
        LocalDate fromDate = LocalDate.now().minusDays(days);
        return marketPriceMapper.findByTypeAndDateRange(metalType, fromDate).stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    public MarketPriceDTO save(MarketPriceDTO dto) {
        // Upsert のキーは 日付 + 金属 + <b>出どころ</b>（V29 の一意キーと同じ）。
        //
        // source を見ずに upsert していたため、同じ日に自社建値（JX金属・手入力）と
        // 市場参考価格（metals-api(LME)）が来ると、後から書いたほうが前の行を
        // 丸ごと上書きしていた — source 列ごと書き換わるので、その行が元はどちらの
        // 系列だったかも消えていた。本番では 08-03 の metals-api の記録が
        // price_alerts にだけ残り、market_prices からは消滅していた。
        //
        // 同じ系列内での上書き（スクレイパの再取得、手入力での訂正）は今までどおり働く。
        String source = dto.getSource();
        LambdaQueryWrapper<MarketPrice> qw = new LambdaQueryWrapper<>();
        qw.eq(MarketPrice::getPriceDate, dto.getPriceDate())
          .eq(MarketPrice::getMetalType, dto.getMetalType());
        if (source == null || source.isBlank()) {
            // NULL と '' を同じ「出どころ不明」として扱う（一意キーの COALESCE と揃える）
            qw.and(w -> w.isNull(MarketPrice::getSource).or().eq(MarketPrice::getSource, ""));
        } else {
            qw.eq(MarketPrice::getSource, source);
        }
        MarketPrice existing = marketPriceMapper.selectOne(qw);

        if (existing != null) {
            // Update
            existing.setLmePriceUsd(dto.getLmePriceUsd());
            existing.setExchangeRate(dto.getExchangeRate());
            existing.setDomesticPrice(dto.getDomesticPrice());
            existing.setPremium(dto.getPremium());
            existing.setSource(dto.getSource());
            existing.setOperatorName(dto.getOperatorName());
            existing.setNotes(dto.getNotes());
            marketPriceMapper.updateById(existing);
            return toDTO(existing);
        } else {
            // Insert
            MarketPrice mp = MarketPrice.builder()
                    .priceDate(dto.getPriceDate())
                    .metalType(dto.getMetalType())
                    .lmePriceUsd(dto.getLmePriceUsd())
                    .exchangeRate(dto.getExchangeRate())
                    .domesticPrice(dto.getDomesticPrice())
                    .premium(dto.getPremium())
                    .source(dto.getSource())
                    .operatorName(dto.getOperatorName())
                    .notes(dto.getNotes())
                    .build();
            marketPriceMapper.insert(mp);
            return toDTO(mp);
        }
    }

    private MarketPriceDTO toDTO(MarketPrice mp) {
        return MarketPriceDTO.builder()
                .id(mp.getId())
                .priceDate(mp.getPriceDate())
                .metalType(mp.getMetalType())
                .lmePriceUsd(mp.getLmePriceUsd())
                .exchangeRate(mp.getExchangeRate())
                .domesticPrice(mp.getDomesticPrice())
                .premium(mp.getPremium())
                .source(mp.getSource())
                .operatorName(mp.getOperatorName())
                .notes(mp.getNotes())
                .build();
    }
}
