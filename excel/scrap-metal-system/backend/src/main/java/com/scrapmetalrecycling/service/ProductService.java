package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.BatchPriceUpdateRequest;
import com.scrapmetalrecycling.dto.PriceGridSave;
import com.scrapmetalrecycling.dto.ProductCreateRequest;
import com.scrapmetalrecycling.dto.ProductDTO;
import com.scrapmetalrecycling.entity.FavoriteProduct;
import com.scrapmetalrecycling.entity.MarketPrice;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.mapper.ControlledProductMapper;
import com.scrapmetalrecycling.mapper.FavoriteProductMapper;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.util.TaxMaterialClassification;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
@Slf4j
@Transactional
@RequiredArgsConstructor
public class ProductService {

    private static final BigDecimal HUNDRED = new BigDecimal("100");

    /** 名称変更の監査痕跡に使う change_type（価格変更ではないので専用の型を立てる） */
    static final String CHANGE_TYPE_RENAME = "RENAME";

    /**
     * 分類変更の監査。
     *
     * <p>分類の付け替えは<b>このシステムで唯一、痕跡がまったく残らないマスタ変更</b>だった。
     * 単価もダスト率も名称も履歴に残るのに、分類だけは update() でも一括移動でも
     * 何も書いていなかったので、「誰がこの品目を雑品類へ移したのか」に答えられなかった。
     * 値動きではないので価格変動パネルには出さない（RENAME と同じ扱い）。</p>
     */
    static final String CHANGE_TYPE_CATEGORY = "CATEGORY";

    /**
     * 売値（税抜・V171）の変更監査。old_price/new_price には<b>買値</b>をそのまま入れ（値は動いていない）、
     * 売値の旧→新は change_reason に書く。買値の値動きではないので価格変動パネル・看板の価格変更表には出さない
     * （{@code PriceHistoryMapper} の NOT IN に並べてある）。
     */
    static final String CHANGE_TYPE_SALE_PRICE = "SALE_PRICE";

    /**
     * 「選択肢から外す」（is_active=false）と「選択肢へ戻す」（true）の監査（裁定 201〔仮番〕第 2 期 ⑥ change-log）。
     * <p>以前は外しても何も残らず、「誰がこの品目を選べなくしたか」に答えられなかった。値動きではないので
     * old/new の価格は同じ値（CATEGORY 行と同じ形）を入れ、価格変動パネル・看板の価格変更表からは外す
     * （{@code PriceHistoryMapper} の NOT IN に並べてある）。状態が変わらない呼び出しは何も書かない。</p>
     */
    static final String CHANGE_TYPE_DEACTIVATE = "DEACTIVATE";
    static final String CHANGE_TYPE_ACTIVATE = "ACTIVATE";

    private final ProductMapper productMapper;
    private final ProductCategoryMapper categoryMapper;
    private final PriceHistoryMapper priceHistoryMapper;
    private final MarketPriceMapper marketPriceMapper;
    private final FavoriteProductMapper favoriteProductMapper;
    /** V44: 公開価格に紐づく商品の物理削除を止めるための参照 */
    private final ControlledProductMapper controlledProductMapper;
    /**
     * 受控 60 全体価格版本の递增と 18 草稿の自動刷新。<b>改価の入口はここを最初に通る</b>。
     * （Excel 紧急モードの 423 門は 2026-10-23 に撤去）
     */
    private final PriceWriteGateService priceWriteGate;
    private final JdbcTemplate jdbc;

    // ========== Query ==========

    @Transactional(readOnly = true)
    public List<ProductDTO> getAll() {
        List<Product> products = productMapper.findAllOrdered();
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        Map<Long, LocalDateTime> changeTimes = latestPriceChangeTimes();
        return products.stream()
                .map(p -> toDTOWithReference(p, latestPrices, changeTimes))
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<ProductDTO> getAllIncludeInactive() {
        List<Product> products = productMapper.findAllIncludeInactive();
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        Map<Long, LocalDateTime> changeTimes = latestPriceChangeTimes();
        return products.stream()
                .map(p -> toDTOWithReference(p, latestPrices, changeTimes))
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public ProductDTO getById(Long id) {
        Product product = productMapper.selectById(id);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + id);
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        return toDTOWithReference(product, latestPrices);
    }

    @Transactional(readOnly = true)
    public ProductDTO getByName(String name) {
        LambdaQueryWrapper<Product> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Product::getName, name);
        Product product = productMapper.selectOne(wrapper);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + name);
        return toDTO(product);
    }

    @Transactional(readOnly = true)
    public List<String> getAllCategories() {
        return productMapper.findAllCategories();
    }

    @Transactional(readOnly = true)
    public List<ProductDTO> getByCategory(String category) {
        List<Product> products = productMapper.findByCategoryOrdered(category);
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        Map<Long, LocalDateTime> changeTimes = latestPriceChangeTimes();
        return products.stream()
                .map(p -> toDTOWithReference(p, latestPrices, changeTimes))
                .collect(Collectors.toList());
    }

    // ========== Create ==========

    public ProductDTO create(ProductCreateRequest request) {
        // Check name uniqueness
        // 素の RuntimeException は GlobalExceptionHandler で 500 +「サーバーエラー」に化ける
        // （2026-10-22 本番「合金」）。409 で理由を返し、停止中で残っているなら再開の出口を言う
        // —— 商品管理は既定で「使用中」タブなので、利用者からは同名が見えない。
        LambdaQueryWrapper<Product> qw = new LambdaQueryWrapper<>();
        qw.eq(Product::getName, request.getName());
        List<Product> sameName = productMapper.selectList(qw);
        if (sameName != null && !sameName.isEmpty()) {
            boolean onlyInactive = sameName.stream().allMatch(p -> Boolean.FALSE.equals(p.getIsActive()));
            throw new IllegalStateException(onlyInactive
                    ? "同名の商品「" + request.getName() + "」が停止中のまま残っています。"
                      + "新しく作らず、商品管理の「停止中」タブでその商品を開き、「この商品を再開」を押してください"
                    : "同名の商品が既に存在します: " + request.getName());
        }

        // Auto sort order if not provided
        Integer sortOrder = request.getSortOrder();
        if (sortOrder == null) {
            Integer maxSort = productMapper.findMaxSortOrderByCategory(request.getCategory());
            sortOrder = (maxSort != null ? maxSort : 0) + 10;
        }

        Product product = Product.builder()
                .name(request.getName())
                .unitPrice(request.getUnitPrice())
                .salePrice(requireSalePrice(request.getSalePrice()))
                .dustRate(request.getDustRate() != null ? request.getDustRate() : BigDecimal.ZERO)
                .defaultWeightDeduction(requireWeightDeduction(request.getDefaultWeightDeduction()))
                .sortOrder(sortOrder)
                .unit(request.getUnit() != null ? request.getUnit() : "kg")
                .marketMetalType(request.getMarketMetalType())
                .recoveryRate(request.getRecoveryRate())
                .processingFee(request.getProcessingFee() != null ? request.getProcessingFee() : BigDecimal.ZERO)
                .taxMaterialClassification(TaxMaterialClassification.normalize(
                        request.getTaxMaterialClassification()))
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();

        // category / category_id は必ずここを通して書く（V11/F4: 単一の書き手）
        applyCategory(product, request.getCategory(), null);

        productMapper.insert(product);

        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        return toDTOWithReference(product, latestPrices);
    }

    // ========== Update ==========

    public ProductDTO update(Long id, ProductDTO dto) {
        return update(id, dto, null);
    }

    /**
     * 品目更新。
     *
     * <p><b>権限は一切見ない</b>（オーナー決定 2026-07-31）。単価・ダスト率・分類・並び順に加え、
     * <b>名称変更も認証済みの操作員なら誰でも行える</b>。以前は名称変更だけ ADMIN 限定
     * （V12/F4）だったが、品目名の打ち間違い（「鉄クヅ」等）を直せるのが管理者だけでは
     * 現場が止まるため、制限そのものを撤廃した。</p>
     *
     * <p><b>監査は撤廃していない</b> — 名称が実際に変わったときは従来どおり
     * PriceHistory に {@code RENAME} 行（旧名→新名・操作者つき）を残す。
     * 「誰でもできる」ことと「誰がやったか分からない」ことは別なので、
     * 権限ゲートを外したぶん痕跡の方が重要になる。</p>
     */
    public ProductDTO update(Long id, ProductDTO dto, String operatorName) {
        Product product = productMapper.selectById(id);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + id);
        String source = changeSource(dto.getChangeSource());

        String oldTaxMaterial = TaxMaterialClassification.normalize(
                product.getTaxMaterialClassification());
        String newTaxMaterial = dto.getTaxMaterialClassification() == null
                ? oldTaxMaterial
                : TaxMaterialClassification.normalize(dto.getTaxMaterialClassification());
        boolean taxMaterialChanged = !oldTaxMaterial.equals(newTaxMaterial);
        String taxMaterialReason = dto.getTaxMaterialChangeReason() == null
                ? "" : dto.getTaxMaterialChangeReason().trim();
        if (taxMaterialChanged) {
            if (taxMaterialReason.isBlank()) {
                throw new IllegalArgumentException("税務材質分類を変更する理由を入力してください");
            }
            if (taxMaterialReason.length() > 200) {
                throw new IllegalArgumentException("税務材質分類の変更理由は 200 文字以内で入力してください");
            }
            if (operatorName == null || operatorName.isBlank()) {
                throw new IllegalArgumentException("税務材質分類を変更した操作員を特定できません");
            }
        }

        // Track price/dust changes for history
        boolean priceChanged = dto.getUnitPrice() != null
                && product.getUnitPrice().compareTo(dto.getUnitPrice()) != 0;
        boolean dustChanged = dto.getDustRate() != null
                && product.getDustRate().compareTo(dto.getDustRate()) != 0;

        // V11/F4: 名称変更は「単価0円の値動き」ではなく品目の同一性が変わる操作。
        // 改名すると slip_items.product_name（当時のスナップショット）との
        // 紐付けが切れて集計上の見え方が変わるため、痕跡を必ず残す。
        // 権限は見ない（誰でも改名できる）が、痕跡は必ず書く。
        String oldName = product.getName();
        boolean nameChanged = dto.getName() != null
                && !dto.getName().isBlank()
                && !dto.getName().equals(oldName);
        if (nameChanged) {
            // products.name は UNIQUE。衝突すると DB 例外がそのまま 500 になり、
            // 画面には理由の分からない失敗しか出なかった。
            //
            // これは<b>この画面で最も起きやすい操作</b>でもある — 自動作成された品目は
            // ほとんどが既存品目の別表記（鉄クヅ / 鉄クズ）なので、「正しい名前に直す」＝
            // 既存の名前に一致させる、になりやすい。名前が衝突したということは
            // 「別品目ではなく同じ品目だった」という意味なので、統合を促す。
            Product sameName = productMapper.selectOne(new LambdaQueryWrapper<Product>()
                    .eq(Product::getName, dto.getName())
                    .ne(Product::getId, id)
                    .last("LIMIT 1"));
            if (sameName != null) {
                throw new IllegalArgumentException(
                        "「" + dto.getName() + "」は既に別の品目として登録されています"
                        + "（分類: " + (sameName.getCategory() != null ? sameName.getCategory() : "未分類")
                        + " / 単価: " + sameName.getUnitPrice() + "）。"
                        + "同じ品目であれば、この行は名前を変えずに削除してください。");
            }
        }
        if (nameChanged) {
            priceHistoryMapper.insert(PriceHistory.builder()
                    .productId(product.getId())
                    .productName(dto.getName())
                    .oldPrice(product.getUnitPrice())
                    .newPrice(product.getUnitPrice())
                    .oldDustRate(product.getDustRate())
                    .newDustRate(product.getDustRate())
                    .changeType(CHANGE_TYPE_RENAME)
                    .changeReason("名称変更: " + oldName + " → " + dto.getName())
                    .operatorName(operatorName)
                    .createdAt(java.time.LocalDateTime.now())
                    .build());
            log.info("品目名称変更: id={} 旧={} 新={} operator={}",
                    product.getId(), oldName, dto.getName(), operatorName);
        }

        // 売値（V171）。null は「変更なし」、消すのは clearSalePrice だけ（updateById は null を SET に出さない）
        boolean clearSale = Boolean.TRUE.equals(dto.getClearSalePrice());
        if (clearSale && dto.getSalePrice() != null) {
            throw new IllegalArgumentException("売値の設定と取り消しを同時には指定できません");
        }
        BigDecimal oldSale = product.getSalePrice();
        BigDecimal newSale = clearSale ? null
                : dto.getSalePrice() != null ? requireSalePrice(dto.getSalePrice()) : oldSale;
        boolean saleChanged = oldSale == null ? newSale != null
                : newSale == null || oldSale.compareTo(newSale) != 0;

        if (priceChanged) {
            // 受控 60 の全体価格版本を 1 つ上げる。改名や分類変更は「調価」ではないので上げない。
            priceWriteGate.beginNormalWebPriceWrite();
        }

        if (priceChanged || dustChanged) {
            // 価格履歴の書き方は<b>1 箇所だけ</b>にする（V44）。
            writeControlledPriceHistory(product,
                    dto.getUnitPrice() != null ? dto.getUnitPrice() : product.getUnitPrice(),
                    dto.getDustRate() != null ? dto.getDustRate() : product.getDustRate(),
                    CHANGE_TYPE_MANUAL, source,
                    // 理由が来ていれば残す。一括調整には元から理由欄が在ったのに
                    // 単品の改価には無く、履歴に数字だけが並んで
                    // 「なぜ動かしたのか」が後から分からなかった
                    dto.getChangeReason(), operatorName);
        }

        // Update fields
        if (dto.getUnitPrice() != null) {
            if (dto.getUnitPrice().compareTo(product.getUnitPrice()) > 0) {
                product.setPriceDirection("up");
            } else if (dto.getUnitPrice().compareTo(product.getUnitPrice()) < 0) {
                product.setPriceDirection("down");
            }
            product.setUnitPrice(dto.getUnitPrice());
        }
        if (dto.getDustRate() != null) product.setDustRate(dto.getDustRate());
        if (dto.getDefaultWeightDeduction() != null) {
            product.setDefaultWeightDeduction(requireWeightDeduction(dto.getDefaultWeightDeduction()));
        }
        if (dto.getSaleDeductionRate() != null) {
            product.setSaleDeductionRate(requireSaleDeductionRate(dto.getSaleDeductionRate()));
        }
        if (dto.getPriceDirection() != null && !priceChanged) product.setPriceDirection(dto.getPriceDirection());
        if (dto.getName() != null) product.setName(dto.getName());
        // category / category_id は必ず applyCategory を通す（V11/F4: 単一の書き手）
        if (dto.getCategory() != null || dto.getCategoryId() != null) {
            String oldCategory = product.getCategory();
            applyCategory(product, dto.getCategory(), dto.getCategoryId());
            writeCategoryHistory(product, oldCategory, operatorName);
        }
        if (dto.getUnit() != null) product.setUnit(dto.getUnit());
        if (dto.getMarketMetalType() != null) product.setMarketMetalType(dto.getMarketMetalType());
        if (dto.getRecoveryRate() != null) product.setRecoveryRate(dto.getRecoveryRate());
        if (dto.getProcessingFee() != null) product.setProcessingFee(dto.getProcessingFee());
        if (dto.getSortOrder() != null) product.setSortOrder(dto.getSortOrder());
        if (taxMaterialChanged) product.setTaxMaterialClassification(newTaxMaterial);

        if (saleChanged) product.setSalePrice(newSale);

        product.setUpdatedAt(LocalDateTime.now());
        productMapper.updateById(product);
        if (saleChanged) {
            // 未設定へ戻すときも確実に書く（updateById は null を落とす）
            jdbc.update("UPDATE products SET sale_price = ? WHERE id = ?", newSale, product.getId());
            priceHistoryMapper.insert(PriceHistory.builder()
                    .productId(product.getId())
                    .productName(product.getName())
                    .oldPrice(product.getUnitPrice())
                    .newPrice(product.getUnitPrice())
                    .oldDustRate(product.getDustRate())
                    .newDustRate(product.getDustRate())
                    .oldSalePrice(oldSale)
                    .newSalePrice(newSale)
                    .changeType(CHANGE_TYPE_SALE_PRICE)
                    .changeSource(source)
                    .changeReason("売値: " + saleLabel(oldSale) + " → " + saleLabel(newSale))
                    .operatorName(operatorName)
                    .createdAt(LocalDateTime.now())
                    .build());
        }
        updateI18nNames(product.getId(), dto);
        if (priceChanged) {
            propagateRelatedPrices(List.of(product.getId()), operatorName);
        }
        if (taxMaterialChanged) {
            jdbc.update("INSERT INTO product_tax_material_audit "
                            + "(product_id,old_classification,new_classification,reason,actor_name) "
                            + "VALUES (?,?,?,?,?)",
                    product.getId(), oldTaxMaterial, newTaxMaterial,
                    taxMaterialReason, operatorName.trim());
        }

        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        return toDTOWithReference(product, latestPrices);
    }

    /**
     * 外場の多言語品名（品目の多言語名の迁移）。DTO の null は「変更なし」、空白だけは「消す」（updateById は null を SET に出さないので
     * 消すには明示の UPDATE が要る）。品名の翻訳は価格ではないので価格履歴・価格版本には触れない。
     */
    private void updateI18nNames(Long id, ProductDTO dto) {
        if (dto.getNameEn() == null && dto.getNameVi() == null && dto.getNameZh() == null) return;
        if (dto.getNameEn() != null) jdbc.update("UPDATE products SET name_en=? WHERE id=?", ProductI18nCsv.clean(dto.getNameEn()), id);
        if (dto.getNameVi() != null) jdbc.update("UPDATE products SET name_vi=? WHERE id=?", ProductI18nCsv.clean(dto.getNameVi()), id);
        if (dto.getNameZh() != null) jdbc.update("UPDATE products SET name_zh=? WHERE id=?", ProductI18nCsv.clean(dto.getNameZh()), id);
    }

    /**
     * 翻訳の一括取込（ADMIN 限定は呼び出し側の @RequireRole）。日本語名が一致する品目へ（半角の ( ) : は全角として比べる＝VBA 同期と同じ口径）、<b>空の欄だけ</b>を埋める
     * （既に値がある欄は上書きしない）。結果: 埋めた件数・（埋める欄が無く）飛ばした件数・見つからなかった件数。
     */
    @Transactional
    public ProductI18nCsv.Result importI18nNames(String csv) {
        List<ProductI18nCsv.Row> rows = ProductI18nCsv.parse(csv);
        int filled = 0, skipped = 0, notFound = 0;
        for (ProductI18nCsv.Row row : rows) {
            List<Map<String, Object>> found = jdbc.queryForList(
                    "SELECT id,name_en,name_vi,name_zh FROM products WHERE translate(name,'():','（）：')=translate(?,'():','（）：') FOR UPDATE", row.nameJa());
            if (found.isEmpty()) { notFound++; continue; }
            boolean any = false;
            for (Map<String, Object> p : found) {
                long id = ((Number) p.get("id")).longValue();
                for (String[] col : new String[][]{{"name_en", row.nameEn()}, {"name_vi", row.nameVi()}, {"name_zh", row.nameZh()}}) {
                    String incoming = ProductI18nCsv.clean(col[1]);
                    Object existing = p.get(col[0]);
                    if (incoming == null || (existing != null && !existing.toString().isBlank())) continue;
                    jdbc.update("UPDATE products SET " + col[0] + "=? WHERE id=?", incoming, id);
                    any = true;
                }
            }
            if (any) filled++; else skipped++;
        }
        return new ProductI18nCsv.Result(filled, skipped, notFound);
    }

    /** 単品の手改価 */
    static final String CHANGE_TYPE_MANUAL = "MANUAL";

    /** 価格表のまとめて保存（後端が付ける） */
    static final String CHANGE_SOURCE_GRID = "GRID";
    /** 画面が送ってよい「どこで直したか」（V218〔仮番〕）。ここに無い値は記録しない */
    static final java.util.Set<String> CHANGE_SOURCES = java.util.Set.of("BOARD", "SELECTOR", CHANGE_SOURCE_GRID, "UNDO", "COMPETITOR");

    /** 知らない値で保存を止めない（宁可记错也不能挡营业）。null で記録し WARN だけ残す */
    static String changeSource(String requested) {
        if (requested == null || requested.isBlank()) return null;
        String normalized = requested.trim().toUpperCase(java.util.Locale.ROOT);
        if (CHANGE_SOURCES.contains(normalized)) return normalized;
        log.warn("price_history.change_source: 知らない値 {} は記録しない", requested);
        return null;
    }
    /** 関連価格（V55）による追従 —— 基準商品が動いたので従属商品が動いた */
    static final String CHANGE_TYPE_RELATION = "RELATION";
    // 旧 "IMPORT"（Excel 紧急取込）は 2026-10-23 撤去。過去の履歴行には残っている。

    /**
     * 官网价格中心からの正常 Web 単品改価。
     * 全体価格版本・MANUAL 履歴・row_version 更新をそのまま再利用する。
     */
    @Transactional
    public void applyPriceCenterPrice(Long productId, BigDecimal newPrice,
                                      String operatorName, String reason) {
        Product product = productMapper.selectById(productId);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + productId);
        PriceCenterPriceValidator.requireValid(newPrice);
        if (product.getUnitPrice().compareTo(newPrice) == 0) {
            return;
        }
        priceWriteGate.beginNormalWebPriceWrite();
        writeControlledPriceHistory(product, newPrice, product.getDustRate(),
                CHANGE_TYPE_MANUAL, null, reason, operatorName);
    }

    /**
     * 価格履歴の行を書き、商品側を更新する。行バージョンも必ずここで上げる
     * （上げ忘れると版本を見る楽観ロックが素通りする）。
     */
    private void writeControlledPriceHistory(Product product, BigDecimal newPrice, BigDecimal newDustRate,
                                             String changeType, String changeSource, String reason, String operatorName) {
        priceHistoryMapper.insert(PriceHistory.builder()
                .productId(product.getId())
                .productName(product.getName())
                .oldPrice(product.getUnitPrice())
                .newPrice(newPrice)
                .oldDustRate(product.getDustRate())
                .newDustRate(newDustRate)
                .changeType(changeType)
                .changeSource(changeSource)
                .changeReason(reason)
                .operatorName(operatorName)
                // created_at は DB DEFAULT に任せない — DEFAULT はサーバ時区依存で
                // 本番(RDS)=UTC / ローカル=JST と口径が割れる。アプリ(JVM=Asia/Tokyo)が
                // JST を明示的に書く（CLAUDE.md「時刻列の規則」。看板価格表の
                // 「本日の変更」窓はこの列を JST の日界でそのまま引く）。
                .createdAt(java.time.LocalDateTime.now())
                .build());
        if (product.getUnitPrice().compareTo(newPrice) != 0) {
            productMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Product>()
                    .eq("id", product.getId())
                    .set("unit_price", newPrice)
                    .set("price_direction", newPrice.compareTo(product.getUnitPrice()) > 0 ? "up" : "down")
                    .setSql("row_version = row_version + 1")
                    .set("updated_at", LocalDateTime.now()));
        }
    }

    // ========== 関連価格の追従（V55・大王 2026-09-29「自动跟随」） ==========

    /**
     * 基準商品の単価が動いたら、従属商品を {@code 基準 + fixed_delta} へ追従させる。連鎖（A→B→C）も辿る。
     *
     * <p>2026-09-29 まで関連価格は「建議」だけで、官网価格センターで勾選しない限り従属商品は動かなかった。
     * 大王の選択は「基準価格が変わったら関連商品もその場で自動で変わる（変更記録は残す）」。</p>
     *
     * <p><b>改価の入口（版本の递增）はここでは通さない</b> —— 呼び出し元（単品改価・一括改価・価格センター）が
     * すでに通っている。二度通すと全体価格版本が余計に上がる。</p>
     *
     * <p>従属商品が 0 円以下になる改価は止める（例外で事務ごと巻き戻る）。黙って 0 に丸めると
     * 「無償で引き取る品目」が生まれてしまう。</p>
     */
    public void propagateRelatedPrices(java.util.Collection<Long> changedProductIds, String operatorName) {
        if (changedProductIds == null || changedProductIds.isEmpty()) return;
        // 同じ一括に祖先と子孫がある場合、祖先だけを起点にする。
        // 子孫を先に処理すると暫定価格で孫を書き、その後 visited が再追従を止めてしまう。
        java.util.Set<Long> changed = new java.util.LinkedHashSet<>(changedProductIds);
        java.util.Map<Long, Long> parents = new java.util.HashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(
                "SELECT dependent_product_id, base_product_id FROM product_price_relations")) {
            parents.put(((Number) row.get("dependent_product_id")).longValue(),
                    ((Number) row.get("base_product_id")).longValue());
        }
        java.util.ArrayDeque<Long> queue = new java.util.ArrayDeque<>();
        for (Long id : changed) {
            Long ancestor = parents.get(id);
            java.util.Set<Long> ancestors = new java.util.HashSet<>();
            boolean followsChangedAncestor = false;
            while (ancestor != null && ancestors.add(ancestor)) {
                if (changed.contains(ancestor)) {
                    followsChangedAncestor = true;
                    break;
                }
                ancestor = parents.get(ancestor);
            }
            if (!followsChangedAncestor) queue.add(id);
        }
        java.util.Set<Long> visited = new java.util.HashSet<>();
        while (!queue.isEmpty()) {
            Long baseId = queue.poll();
            if (!visited.add(baseId)) continue;
            List<Long> dependents = jdbc.queryForList(
                    "SELECT dependent_product_id FROM product_price_relations WHERE base_product_id=? "
                            + "ORDER BY dependent_product_id", Long.class, baseId);
            for (Long dependentId : dependents) {
                followRelation(dependentId, operatorName);
                queue.add(dependentId);
            }
        }
    }

    /**
     * 関連価格の規則を保存した直後に、従属商品をその場で規則どおりの単価へ揃える（連鎖も）。
     * 単価が実際に動くときだけ改価の入口（版本の递增）を通す。
     */
    public void applyRelationNow(long dependentProductId, String operatorName) {
        BigDecimal target = relationTargetPrice(dependentProductId);
        Product dependent = productMapper.selectById(dependentProductId);
        if (target == null || dependent == null) return;
        if (dependent.getUnitPrice().compareTo(target) != 0) {
            priceWriteGate.beginNormalWebPriceWrite();
            followRelation(dependentProductId, operatorName);
            propagateRelatedPrices(List.of(dependentProductId), operatorName);
        }
    }

    /** 規則どおりの単価（規則が無ければ null） */
    private BigDecimal relationTargetPrice(long dependentProductId) {
        List<BigDecimal> rows = jdbc.queryForList(
                "SELECT b.unit_price + r.fixed_delta FROM product_price_relations r "
                        + "JOIN products b ON b.id = r.base_product_id WHERE r.dependent_product_id=?",
                BigDecimal.class, dependentProductId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private void followRelation(long dependentId, String operatorName) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT b.name AS base_name, b.unit_price AS base_price, r.fixed_delta "
                        + "FROM product_price_relations r JOIN products b ON b.id = r.base_product_id "
                        + "WHERE r.dependent_product_id=?", dependentId);
        if (rows.isEmpty()) return;
        Product dependent = productMapper.selectById(dependentId);
        if (dependent == null) return;
        Map<String, Object> row = rows.getFirst();
        BigDecimal basePrice = (BigDecimal) row.get("base_price");
        BigDecimal delta = (BigDecimal) row.get("fixed_delta");
        BigDecimal target = basePrice.add(delta);
        String baseName = (String) row.get("base_name");
        if (target.signum() <= 0) {
            throw new IllegalArgumentException("関連価格で「" + dependent.getName() + "」が ¥"
                    + target.stripTrailingZeros().toPlainString() + " になるため変更できません"
                    + "（基準「" + baseName + "」¥" + basePrice.stripTrailingZeros().toPlainString()
                    + " " + signed(delta) + "）。先に差額を見直してください");
        }
        if (dependent.getUnitPrice().compareTo(target) == 0) return;
        writeControlledPriceHistory(dependent, target, dependent.getDustRate(), CHANGE_TYPE_RELATION, null,
                "関連価格: 「" + baseName + "」¥" + basePrice.stripTrailingZeros().toPlainString()
                        + " " + signed(delta), operatorName);
    }

    private static String signed(BigDecimal delta) {
        String plain = delta.stripTrailingZeros().toPlainString();
        return delta.signum() >= 0 ? "+" + plain : plain;
    }

    /** 固定控除 kg の入力検査（V129 の CHECK と同じ範囲）。null は 0 */
    private static BigDecimal requireWeightDeduction(BigDecimal value) {
        if (value == null) return BigDecimal.ZERO;
        if (value.signum() < 0 || value.compareTo(new BigDecimal("99999")) > 0) {
            throw new IllegalArgumentException("固定控除 kg は 0〜99999 の範囲で入力してください");
        }
        return value.setScale(2, RoundingMode.HALF_UP);
    }

    private static BigDecimal requireSaleDeductionRate(BigDecimal value) {
        if (value.signum() < 0 || value.compareTo(new BigDecimal("100")) > 0) {
            throw new IllegalArgumentException("売りの控除 % は 0〜100 の範囲で入力してください");
        }
        return value.setScale(2, RoundingMode.HALF_UP);
    }

    // ========== Batch Price Update ==========

    /**
     * 一括改価。
     *
     * <p><b>V44: 操作者名は引数で受け取る。</b> 以前は {@code request.getOperatorName()} を
     * そのまま価格履歴に書いていたので、<b>クライアントが誰の名前でも名乗れた</b>。
     * 契約 PPS-DEC-010 が「受控 60 の全ての改価入口は JWT subject から引き直す」と定めるため、
     * DTO の {@code operatorName} は<b>無視する</b>（互換のため受け取りはするが採用しない）。</p>
     */
    public List<ProductDTO> batchUpdatePrices(BatchPriceUpdateRequest request, String operatorName) {
        // 一括改価は純粋な価格 API なので無条件に入口を通す。
        // 1 バッチで版本を上げるのは 1 回だけ。
        priceWriteGate.beginNormalWebPriceWrite();

        LambdaQueryWrapper<Product> qw = new LambdaQueryWrapper<>();
        qw.eq(Product::getIsActive, true);
        if (request.getProductIds() != null && !request.getProductIds().isEmpty()) {
            qw.in(Product::getId, request.getProductIds());
        } else if (request.getCategory() != null) {
            qw.eq(Product::getCategory, request.getCategory());
        }
        List<Product> targets = productMapper.selectList(qw);
        // 関連価格の従属商品は、基準商品も同じ一括に入っていれば一括の計算をせず基準に追従させる
        // （% 調整だと「基準 + 差額」から外れて規則が崩れるため）。基準が入っていなければ普通に調整する。
        java.util.Set<Long> targetIds = targets.stream().map(Product::getId)
                .collect(java.util.stream.Collectors.toSet());
        java.util.Set<Long> followers = new java.util.HashSet<>();
        for (Map<String, Object> relation : jdbc.queryForList(
                "SELECT dependent_product_id, base_product_id FROM product_price_relations")) {
            long dependentId = ((Number) relation.get("dependent_product_id")).longValue();
            long baseId = ((Number) relation.get("base_product_id")).longValue();
            if (targetIds.contains(dependentId) && targetIds.contains(baseId)) followers.add(dependentId);
        }
        targets = targets.stream().filter(p -> !followers.contains(p.getId())).toList();

        List<ProductDTO> results = new ArrayList<>();
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();

        for (Product p : targets) {
            BigDecimal oldPrice = p.getUnitPrice();
            BigDecimal newPrice;

            if ("PERCENT".equals(request.getAdjustmentType())) {
                BigDecimal factor = BigDecimal.ONE.add(
                        request.getAdjustmentValue().divide(HUNDRED, 10, RoundingMode.HALF_UP));
                newPrice = oldPrice.multiply(factor).setScale(2, RoundingMode.HALF_UP);
            } else {
                newPrice = oldPrice.add(request.getAdjustmentValue());
            }

            if (newPrice.compareTo(BigDecimal.ZERO) < 0) {
                newPrice = BigDecimal.ZERO;
            }

            PriceHistory history = PriceHistory.builder()
                    .productId(p.getId())
                    .productName(p.getName())
                    .oldPrice(oldPrice)
                    .newPrice(newPrice)
                    .oldDustRate(p.getDustRate())
                    .newDustRate(p.getDustRate())
                    .changeType("BATCH")
                    .changeReason(request.getReason())
                    // request.getOperatorName() は<b>使わない</b>（名乗りを信じない）
                    .operatorName(operatorName)
                    .createdAt(java.time.LocalDateTime.now())
                    .build();
            priceHistoryMapper.insert(history);

            if (newPrice.compareTo(oldPrice) > 0) {
                p.setPriceDirection("up");
            } else if (newPrice.compareTo(oldPrice) < 0) {
                p.setPriceDirection("down");
            }

            p.setUnitPrice(newPrice);
            p.setUpdatedAt(LocalDateTime.now());
            // 【Codex 審査 #5】updateById は row_version を上げない（読み込んだ値を
            // そのまま書き戻す）ので、一括改価が版本の楽観ロック（CAS）から見えず、
            // 旧快照が「新しい」として通ってしまう。単品経路（writeControlledPriceHistory）と
            // 同じく SET 句で原子的に +1 する。
            productMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Product>()
                    .eq("id", p.getId())
                    .set("unit_price", p.getUnitPrice())
                    .set("price_direction", p.getPriceDirection())
                    .set("updated_at", p.getUpdatedAt())
                    .setSql("row_version = row_version + 1"));

            // 今この取引で書いた改定を拾うため、品目ごとに引く（一括の件数は小さい）
            results.add(toDTOWithReference(p, latestPrices));
        }

        propagateRelatedPrices(targets.stream().map(Product::getId).toList(), operatorName);
        return results;
    }

    // ========== 価格表の一括保存（裁定 155〔仮番〕） ==========

    static final String GRID_BUY = "BUY";
    static final String GRID_SALE = "SALE";
    /** 1 回に送れる格の上限（商品 × 2 列でも十分に収まる。暴走した前端から DB を守る） */
    static final int GRID_MAX_CELLS = 2000;

    /**
     * 商品管理「価格表」で直した格をまとめて保存する（大王 2026-10-27・草稿 XxEAFyLwKjwamDkekdNYAV）。
     *
     * <p><b>他の人が先に変えた格は書かない</b>（草稿の細則 5）：行を {@code FOR UPDATE} でロックしてから
     * 開表時の値（{@code expected}）と比べ、違えばその格だけ {@link PriceGridSave.Conflict} で返す。
     * 前端だけで比べると、比べてから書くまでの間に入った変更を黙って上書きする。</p>
     *
     * <p>書く格は商品ごとに {@link #update(Long, ProductDTO, String)} を 1 回通す —— 履歴（MANUAL／SALE_PRICE）、
     * 改価の入口、関連価格の追従は単品の保存と同じ道。どれか 1 件でも断られたら（連動先が 0 円以下になる等）
     * 全部を巻き戻して 400（半分だけ入った状態を作らない）。連動している商品の買値は受け取らない。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public PriceGridSave.Result savePriceGrid(PriceGridSave.Request request, String operatorName) {
        List<PriceGridSave.Cell> cells = request == null || request.cells() == null ? List.of() : request.cells();
        if (cells.isEmpty()) throw new IllegalArgumentException("保存する値段がありません");
        if (cells.size() > GRID_MAX_CELLS) {
            throw new IllegalArgumentException("一度に保存できるのは " + GRID_MAX_CELLS + " 件までです");
        }
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (PriceGridSave.Cell c : cells) {
            if (c == null || c.productId() == null) throw new IllegalArgumentException("商品が指定されていません");
            if (!GRID_BUY.equals(c.field()) && !GRID_SALE.equals(c.field())) {
                throw new IllegalArgumentException("項目は BUY か SALE です: " + c.field());
            }
            if (!seen.add(c.productId() + ":" + c.field())) {
                throw new IllegalArgumentException("同じ商品の同じ項目が 2 回あります: " + c.productId());
            }
            if (GRID_BUY.equals(c.field())) {
                if (c.value() == null) throw new IllegalArgumentException("買値は空にできません");
                requireGridPrice(c.value(), "買値");
            } else if (c.value() != null) {
                requireGridPrice(c.value(), "売値");
            }
        }

        List<Long> ids = cells.stream().map(PriceGridSave.Cell::productId).distinct().sorted().toList();
        String in = ids.stream().map(x -> "?").collect(Collectors.joining(","));
        Map<Long, Map<String, Object>> locked = new java.util.HashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(
                "SELECT id, unit_price, sale_price FROM products WHERE id IN (" + in + ") ORDER BY id FOR UPDATE",
                ids.toArray())) {
            locked.put(((Number) row.get("id")).longValue(), row);
        }
        java.util.Set<Long> dependents = new java.util.HashSet<>(jdbc.queryForList(
                "SELECT dependent_product_id FROM product_price_relations", Long.class));

        List<PriceGridSave.Conflict> conflicts = new ArrayList<>();
        Map<Long, ProductDTO> patches = new java.util.LinkedHashMap<>();
        int saved = 0;
        for (PriceGridSave.Cell c : cells) {
            Map<String, Object> row = locked.get(c.productId());
            if (row == null) throw new ResourceNotFoundException("商品未找到: " + c.productId());
            boolean buy = GRID_BUY.equals(c.field());
            if (buy && dependents.contains(c.productId())) {
                throw new IllegalArgumentException("連動している商品の買値は基準から自動で決まります（id=" + c.productId() + "）");
            }
            BigDecimal current = (BigDecimal) row.get(buy ? "unit_price" : "sale_price");
            if (!samePrice(current, c.expected())) {
                Map<String, Object> last = lastGridChange(c.productId(), buy);
                conflicts.add(new PriceGridSave.Conflict(c.productId(), c.field(), current,
                        last == null ? null : (String) last.get("operator_name"),
                        last == null || last.get("created_at") == null ? null
                                : ((java.sql.Timestamp) last.get("created_at")).toLocalDateTime()));
                continue;
            }
            if (samePrice(current, c.value())) continue;   // 打ち直して元の値に戻った格は何もしない
            ProductDTO dto = patches.computeIfAbsent(c.productId(), k -> new ProductDTO());
            if (buy) {
                dto.setUnitPrice(c.value());
                dto.setChangeReason("価格表でまとめて保存");
                dto.setChangeSource(CHANGE_SOURCE_GRID);
            } else if (c.value() == null) {
                dto.setClearSalePrice(true);
            } else {
                dto.setSalePrice(c.value());
            }
            dto.setChangeSource(CHANGE_SOURCE_GRID);
            saved++;
        }
        for (Map.Entry<Long, ProductDTO> e : patches.entrySet()) {
            update(e.getKey(), e.getValue(), operatorName);
        }
        log.info("価格表の一括保存: saved={} conflicts={} operator={}", saved, conflicts.size(), operatorName);
        return new PriceGridSave.Result(saved, conflicts);
    }

    private static boolean samePrice(BigDecimal a, BigDecimal b) {
        return a == null ? b == null : b != null && a.compareTo(b) == 0;
    }

    /** 前端の parsePriceInput と同じ幅（0 以上・小数 2 桁まで・DECIMAL(10,2)） */
    private static void requireGridPrice(BigDecimal v, String label) {
        if (v.signum() < 0 || v.stripTrailingZeros().scale() > 2 || v.compareTo(new BigDecimal("99999999.99")) > 0) {
            throw new IllegalArgumentException(label + "は 0 以上・小数 2 桁までで入力してください: " + v.toPlainString());
        }
    }

    /** 衝突した格を最後に変えた人と時刻（買値＝値段が動いた行／売値＝SALE_PRICE 行）。無ければ null */
    private Map<String, Object> lastGridChange(long productId, boolean buy) {
        List<Map<String, Object>> rows = jdbc.queryForList(buy
                ? "SELECT operator_name, created_at FROM price_history WHERE product_id = ? "
                        + "AND change_type NOT IN ('SALE_PRICE','RENAME','CATEGORY','DEACTIVATE','ACTIVATE') AND old_price IS DISTINCT FROM new_price "
                        + "ORDER BY created_at DESC, id DESC LIMIT 1"
                : "SELECT operator_name, created_at FROM price_history WHERE product_id = ? AND change_type = 'SALE_PRICE' "
                        + "ORDER BY created_at DESC, id DESC LIMIT 1", productId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    // ========== Soft Delete ==========

    /** 選択肢から外す。operatorName は監査に残す名前（無ければ null のまま記録） */
    @Transactional
    public void deactivate(Long id, String operatorName) {
        setActive(id, false, operatorName);
    }

    /** 選択肢へ戻す（外したのを取り消す） */
    @Transactional
    public void activate(Long id, String operatorName) {
        setActive(id, true, operatorName);
    }

    private void setActive(Long id, boolean active, String operatorName) {
        Product product = productMapper.selectById(id);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + id);
        // is_active が null の旧い行は「有効」として読む（一覧の既定と同じ）
        boolean wasActive = !Boolean.FALSE.equals(product.getIsActive());
        LocalDateTime now = LocalDateTime.now();
        product.setIsActive(active);
        product.setUpdatedAt(now);
        productMapper.updateById(product);
        if (wasActive == active) return;
        priceHistoryMapper.insert(PriceHistory.builder()
                .productId(product.getId())
                .productName(product.getName())
                .oldPrice(product.getUnitPrice())
                .newPrice(product.getUnitPrice())
                .oldDustRate(product.getDustRate())
                .newDustRate(product.getDustRate())
                .changeType(active ? CHANGE_TYPE_ACTIVATE : CHANGE_TYPE_DEACTIVATE)
                .changeReason(active ? "選択肢へ戻す" : "選択肢から外す")
                .operatorName(operatorName)
                .createdAt(now)
                .build());
        log.info("品目の選択肢{}: id={} operator={}", active ? "へ戻す" : "から外す", product.getId(), operatorName);
    }

    // ========== Hard Delete ==========

    /**
     * 物理削除。
     *
     * <p><b>V44: 公開価格に紐づく商品は消せない。</b> 契約が「映射到公開項的商品禁止硬删除」と
     * 定めている。受控 60 の名簿に載っている、またはいずれかの mapping 版で使われている商品を
     * 消すと、過去の publication が指す身元が失われ、回滚の照合も切れる。</p>
     *
     * <p>DB 側にも {@code ON DELETE RESTRICT} の外来キーがあるが、それだけだと
     * 画面には理由の分からない 500 が出る。ここで先に止めて 403 と理由を返す。</p>
     */
    public ProductDeleteResult hardDelete(Long id) {
        Product product = productMapper.selectById(id);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + id);

        int references = controlledProductMapper.countPublicPriceReferences(id);
        if (references > 0) {
            throw new ForbiddenOperationException(
                    "「" + product.getName() + "」は官网公開価格の対象商品なので削除できません。"
                    + "公開の対象から外してから削除してください（過去の発布が指す身元が失われるため）。");
        }

        // 参照の検査と削除の間に、別の接続が同じ商品を指す行を足す競合を止める。
        // FK の検査は商品の行に共有ロックを取るので、先にこちらが排他ロックを持てば相手は待つ
        // （待った相手は、こちらが停用で終われば成功し、削除で終われば外部キーで失敗する）。
        ProductReferenceScanner referenceScanner = new ProductReferenceScanner(jdbc);   // 既存の全引数構築子を変えない
        referenceScanner.lock(id);

        // 商品管理の改版（大王 2026-10-22 ②）: 削除できるのは<b>一度も使っていない</b>品目だけ。
        // 使った品目は黙って停用せず断る（画面は削除の釦を灰色にして理由を出し、停止を案内する）。
        // Q-20261006-03 の「自動で停用」はこれで置き換えた —— 記録を残す目的は同じで、消さないことに変わりはない。
        // 伝票は id だけでなく品名でも数える（slip_items.product_id は V38 のとおり当てにならない）。
        long usedSlips = productMapper.countSlipUsageOf(id);
        List<ProductReferenceScanner.Reference> blockedBy = referenceScanner.find(id);
        if (usedSlips > 0 || !blockedBy.isEmpty()) {
            List<String> why = new ArrayList<>();
            if (usedSlips > 0) why.add("伝票 " + usedSlips + " 件");
            for (ProductReferenceScanner.Reference r : blockedBy) {
                if (usedSlips > 0 && "slip_items".equals(r.table())) continue;   // 伝票は件数つきで先に書いた
                if (!why.contains(r.label())) why.add(r.label());
            }
            throw new IllegalStateException("「" + product.getName() + "」は使ったことがあるため削除できません（"
                    + String.join("・", why) + "）。使わなくなった品目は「停止」してください。");
        }

        // 1. FavoriteProduct の孤立レコードを削除（FK無し）
        favoriteProductMapper.delete(
                new LambdaQueryWrapper<FavoriteProduct>().eq(FavoriteProduct::getProductId, id));
        // 2. 商品削除（price_history は ON DELETE CASCADE で自動削除）
        productMapper.deleteById(id);
        return ProductDeleteResult.deleted(product.getName());
    }

    /**
     * 彻底削除の結果。2026-10-22 以降は使った品目を 409 で断るので {@code outcome} は常に {@code DELETED}
     * （形は旧画面との互換のため残す。{@code DEACTIVATED} はもう返さない）。
     */
    public record ProductDeleteResult(String outcome, String name, List<ProductReferenceScanner.Reference> references) {
        static ProductDeleteResult deleted(String name) { return new ProductDeleteResult("DELETED", name, List.of()); }
    }

    /**
     * 品目 id → 使った伝票の数（0 の品目は入らない）。商品管理の盤面で「削除できるか」を灰色にするのに使う。
     * 開単の品目選択を遅くしないよう {@code /products} とは別の端点で返す。
     */
    public Map<Long, Long> slipUsageCounts() {
        Map<Long, Long> out = new java.util.HashMap<>();
        for (Map<String, Object> row : productMapper.countSlipUsage()) {
            Object pid = row.get("productId");
            Object n = row.get("slips");
            if (pid instanceof Number p && n instanceof Number c) out.put(p.longValue(), c.longValue());
        }
        return out;
    }

    // ========== 自動登録品目のレビュー（V11/F4） ==========

    /** 自動登録されたままレビュー未了の品目一覧（打ち間違い由来の幽霊品目を潰すため） */
    @Transactional(readOnly = true)
    public List<ProductDTO> getTaxMaterialUnconfirmed() {
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        Map<Long, LocalDateTime> changeTimes = latestPriceChangeTimes();
        return productMapper.findTaxMaterialUnconfirmed().stream()
                .map(p -> toDTOWithReference(p, latestPrices, changeTimes))
                .collect(Collectors.toList());
    }

    public List<ProductDTO> getAutoCreated() {
        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        Map<Long, LocalDateTime> changeTimes = latestPriceChangeTimes();
        return productMapper.findAutoCreated().stream()
                .map(p -> toDTOWithReference(p, latestPrices, changeTimes))
                .collect(Collectors.toList());
    }

    /**
     * 自動登録品目を<b>直しながら</b>承認する。
     *
     * <p>以前は「auto_created を落とすだけ。直したいなら通常の更新APIで直してから承認する」
     * という運用だった。しかしその二段構えは画面のどこにも書かれておらず、しかも
     * {@code update()} は auto_created を落とさないので、<b>ADMIN が名前も分類も単価も直した後で
     * もう一度この承認を押しに戻る</b>必要があった。オーナーの「確認って何の意味があるの、
     * 操作が 1 つ増えるだけ」という指摘はここを指している。</p>
     *
     * <p>そこで承認と修正を 1 つの操作にした。{@code patch} に値が入っていれば先に
     * {@code update()} を通す — 直書きしないのは、名称変更の {@code RENAME} 行・
     * 単価変更の {@code MANUAL} 行・分類の {@code applyCategory}（category と category_id の
     * 唯一の書き手）といった監査と正規化を二重に実装しないため。ここで手で書くと、
     * いつか痕跡の付け忘れが起きる。</p>
     *
     * <p>{@code patch} が空なら従来どおり「そのままで正しい」という承認だけを行う。</p>
     */
    @Transactional
    public ProductDTO confirmAutoCreated(Long id, ProductDTO patch, String operatorName) {
        Product product = productMapper.selectById(id);
        if (product == null) throw new ResourceNotFoundException("商品未找到: " + id);

        if (patch != null && hasEditableField(patch)) {
            update(id, patch, operatorName);
            // update() が書き戻した後の姿を読み直す（痕跡はあちらが残している）
            product = productMapper.selectById(id);
        }

        product.setAutoCreated(false);
        product.setUpdatedAt(LocalDateTime.now());
        productMapper.updateById(product);
        log.info("自動登録品目を承認: id={} name={} 修正あり={} operator={}",
                id, product.getName(), patch != null && hasEditableField(patch), operatorName);

        Map<String, MarketPrice> latestPrices = getLatestMarketPrices();
        return toDTOWithReference(product, latestPrices);
    }

    /** 承認と同時に直す項目が 1 つでも入っているか */
    private boolean hasEditableField(ProductDTO dto) {
        return dto.getName() != null
                || dto.getCategory() != null
                || dto.getCategoryId() != null
                || dto.getUnitPrice() != null
                || dto.getDustRate() != null;
    }

    // ========== Batch Move Category ==========

    /**
     * 商品の一括分類移動。
     *
     * <p>🔴 <b>移動先は先に 1 回だけ解決する。</b>存在しない分類へは 1 件も動かさず 400
     * （以前は名前だけ書いて category_id を null に倒していた＝分類マスタに無い幽霊の分類ができた）。
     * 🔴 <b>全か無か</b>: 途中で失敗したら、先に動かした分も一緒に戻る（画面の「元に戻す」が
     * 部分的に移った状態を前提にしなくて済む）。クラス単位の {@code @Transactional} に頼らず明示する。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public void batchMoveCategory(List<Long> productIds, String targetCategory, Long targetCategoryId,
                                  String operatorName) {
        ProductCategory target = resolveTargetCategory(targetCategory, targetCategoryId);
        for (Long id : productIds) {
            Product product = productMapper.selectById(id);
            if (product != null) {
                String oldCategory = product.getCategory();
                product.setCategoryId(target.getId());
                product.setCategory(target.getName());
                writeCategoryHistory(product, oldCategory, operatorName);
                product.setUpdatedAt(LocalDateTime.now());
                productMapper.updateById(product);
            }
        }
    }

    /** 移動先の分類を実在する行へ解決する。id が実在すればそれ、無ければ名前で探す。どちらも無ければ 400 */
    private ProductCategory resolveTargetCategory(String categoryName, Long categoryId) {
        if (categoryId != null) {
            ProductCategory byId = categoryMapper.selectById(categoryId);
            if (byId != null) return byId;
        }
        if (categoryName != null && !categoryName.isBlank()) {
            LambdaQueryWrapper<ProductCategory> qw = new LambdaQueryWrapper<>();
            qw.eq(ProductCategory::getName, categoryName);
            ProductCategory byName = categoryMapper.selectOne(qw);
            if (byName != null) return byName;
        }
        throw new IllegalArgumentException("移動先の分類が見つかりません: " + (categoryName != null ? categoryName : categoryId));
    }

    /**
     * 分類が実際に変わったときだけ痕跡を残す。
     *
     * <p>値動きではないので old/new の価格は同じ値を入れる（RENAME 行と同じ形）。
     * 価格変動パネルからは除外されるが、品目ごとの履歴には残るので
     * 「いつ・誰が・どこからどこへ移したか」を後から辿れる。</p>
     */
    private void writeCategoryHistory(Product product, String oldCategory, String operatorName) {
        String newCategory = product.getCategory();
        if (java.util.Objects.equals(oldCategory, newCategory)) return;

        priceHistoryMapper.insert(PriceHistory.builder()
                .productId(product.getId())
                .productName(product.getName())
                .oldPrice(product.getUnitPrice())
                .newPrice(product.getUnitPrice())
                .oldDustRate(product.getDustRate())
                .newDustRate(product.getDustRate())
                .changeType(CHANGE_TYPE_CATEGORY)
                .changeReason("分類変更: " + (oldCategory == null || oldCategory.isBlank() ? "未分類" : oldCategory)
                        + " → " + (newCategory == null || newCategory.isBlank() ? "未分類" : newCategory))
                .operatorName(operatorName)
                .createdAt(java.time.LocalDateTime.now())
                .build());
        log.info("品目分類変更: id={} 旧={} 新={} operator={}",
                product.getId(), oldCategory, newCategory, operatorName);
    }

    // ========== Reorder ==========

    public void reorder(String category, List<Long> orderedIds) {
        for (int i = 0; i < orderedIds.size(); i++) {
            Product product = productMapper.selectById(orderedIds.get(i));
            if (product != null) {
                product.setSortOrder((i + 1) * 10);
                productMapper.updateById(product);
            }
        }
    }

    // ========== Price History ==========

    @Transactional(readOnly = true)
    public List<PriceHistory> getPriceHistory(Long productId, int limit) {
        return priceHistoryMapper.findByProductId(productId, limit);
    }

    /**
     * 1 品目の調価履歴を JST の日付で切る（両端含む）。from／to のどちらかが null なら端なし。
     * 期間を指定した読みは件数で切らない（開単頁の「最近 n 件」は {@link #getPriceHistory(Long, int)} のまま）。
     */
    @Transactional(readOnly = true)
    public List<PriceHistory> getPriceHistoryBetween(Long productId, LocalDate from, LocalDate to) {
        LocalDateTime[] w = historyWindow(from, to);
        return priceHistoryMapper.findByProductIdBetween(productId, w[0], w[1]);
    }

    /** 全品目の変更行を JST の日付で切る（両端含む）。調価履歴タブ用。 */
    @Transactional(readOnly = true)
    public List<PriceHistory> getAllChangesBetween(LocalDate from, LocalDate to) {
        LocalDateTime[] w = historyWindow(from, to);
        return priceHistoryMapper.findAllBetween(w[0], w[1]);
    }

    /** 日付（両端含む）を created_at の窓 [from 00:00, to 翌日 00:00) へ。created_at は JST の壁時計（V69 以降） */
    static LocalDateTime[] historyWindow(LocalDate from, LocalDate to) {
        if (from != null && to != null && from.isAfter(to)) {
            throw new IllegalArgumentException("期間の開始日が終了日より後です");
        }
        LocalDateTime start = from != null ? from.atStartOfDay() : LocalDateTime.of(1970, 1, 1, 0, 0);
        LocalDateTime end = to != null ? to.plusDays(1).atStartOfDay() : LocalDateTime.of(9999, 1, 1, 0, 0);
        return new LocalDateTime[]{start, end};
    }

    @Transactional(readOnly = true)
    public List<PriceHistory> getRecentPriceChanges(int days) {
        LocalDateTime since = LocalDateTime.now().minusDays(days);
        return priceHistoryMapper.findRecentChanges(since);
    }

    /** 値段以外も含む変更履歴。既存の価格履歴と同じ JST 壁時計から遡る期間。 */
    @Transactional(readOnly = true)
    public List<PriceHistory> getRecentProductChanges(int days) {
        if (days < 1 || days > 90) {
            throw new IllegalArgumentException("履歴の期間は1日から90日で指定してください");
        }
        LocalDateTime since = LocalDateTime.now().minusDays(days);
        return priceHistoryMapper.findRecentAuditChanges(since);
    }

    // ========== Helpers ==========

    /**
     * products.category（文字列）と products.category_id を同期して書き込む唯一の入口（V11/F4）。
     *
     * <p>この2列にはFKも整合性制約も無く、別々に書かれてきた結果ズレが生まれていた。
     * FKを後付けするのは既存データを壊すリスクが高いので、代わりに
     * ProductService を単一の書き手にして常に両方を辻褄の合う形で置く。</p>
     *
     * <p>解決規則:</p>
     * <ul>
     *   <li>categoryId 指定あり かつ 実在 → その分類の name を category にも反映（IDが正）</li>
     *   <li>categoryId 指定あり だが 不在 → 幽霊参照は作らない。名前側の解決へ落とす</li>
     *   <li>category（名前）のみ → 同名の分類があれば categoryId を付ける。
     *       無ければ categoryId は null のまま（推測しない・分類を勝手に作らない）</li>
     * </ul>
     */
    private void applyCategory(Product product, String categoryName, Long categoryId) {
        if (categoryId != null) {
            ProductCategory cat = categoryMapper.selectById(categoryId);
            if (cat != null) {
                product.setCategoryId(cat.getId());
                product.setCategory(cat.getName());
                return;
            }
            // 実在しない categoryId は採用しない（幽霊参照を残さない）
            product.setCategoryId(null);
        }

        if (categoryName == null) {
            return;
        }
        // ★ の箱は分類ではない。保存は止めず（品目の作成・編集を挡めない）、分類だけ今のままにする
        if (com.scrapmetalrecycling.util.ProductCategoryName.isPinnedGroup(categoryName)) {
            log.warn("★ の箱の名前は分類にしません: product={}", product.getId());
            return;
        }
        product.setCategory(categoryName);
        LambdaQueryWrapper<ProductCategory> qw = new LambdaQueryWrapper<>();
        qw.eq(ProductCategory::getName, categoryName);
        ProductCategory cat = categoryMapper.selectOne(qw);
        // 見つからなければ null。無理に既存IDを当てはめない（推測は次のズレの種になる）
        product.setCategoryId(cat != null ? cat.getId() : null);
    }

    /**
     * 参考価格の土台。<b>自社建値を優先し、その金属に自社建値が無いときだけ市場参考へ落ちる</b>。
     *
     * <p>国際相場（metals-api(LME)）と国内建値（JX金属）は同じ数の 2 回の測定ではなく
     * <b>別々の量</b>。実測で銅は ¥2,054 と ¥2,280、差 ~10% は国内プレミアム。
     * 買取単価の提案（{@code suggestedPrice = 参考価格 × 回収率 − 加工費}）は
     * 国内の取引基準に乗せるべきで、国際相場を土台にすると提案が丸ごと 1 割低く出る。</p>
     *
     * <p>metals-api は毎日走り JX金属 は改定日にしか出ないので、日付順の「最新」では
     * <b>ほぼ毎日 metals-api が勝つ</b>。metals-api 導入（2026-08-03）までここは常に
     * 自社建値だった — つまりこれは<b>元の口径へ戻す修正</b>。</p>
     *
     * <p>ただし JX が建値を出すのは銅だけで、アルミ・亜鉛・ニッケルに自社建値は無い。
     * それらまで捨てると 20 品目の提案が消えるので、<b>無い金属だけ市場参考で埋める</b>。
     * 口径が混ざる以上、どちらを使ったかは {@code referenceSource} で画面へ伝える。</p>
     */
    private Map<String, MarketPrice> getLatestMarketPrices() {
        Map<String, MarketPrice> byMetal = marketPriceMapper.findLatestAll().stream()
                .collect(Collectors.toMap(MarketPrice::getMetalType, mp -> mp, (a, b) -> a));
        // 自社建値があればそちらで上書き（日付が古くてもこちらが勝つ）
        marketPriceMapper.findLatestSelfQuoted()
                .forEach(mp -> byMetal.put(mp.getMetalType(), mp));
        return byMetal;
    }

    /** 品目ごとの「単価が最後に動いた時刻」（一覧 1 回につき集計 1 本） */
    private Map<Long, LocalDateTime> latestPriceChangeTimes() {
        Map<Long, LocalDateTime> out = new java.util.HashMap<>();
        for (Map<String, Object> row : priceHistoryMapper.findLatestPriceChangeTimes()) {
            Object id = row.get("productId");
            Object at = row.get("changedAt");
            if (id instanceof Number n && at != null) {
                out.put(n.longValue(), at instanceof java.sql.Timestamp ts ? ts.toLocalDateTime() : (LocalDateTime) at);
            }
        }
        return out;
    }

    private ProductDTO toDTOWithReference(Product p, Map<String, MarketPrice> latestPrices,
                                          Map<Long, LocalDateTime> changeTimes) {
        ProductDTO dto = toDTOWithReferenceOnly(p, latestPrices);
        dto.setPriceChangedAt(changeTimes.get(p.getId()));
        return dto;
    }

    /** 1 品目だけ返す経路。改定時刻はその品目だけ引く */
    private ProductDTO toDTOWithReference(Product p, Map<String, MarketPrice> latestPrices) {
        ProductDTO dto = toDTOWithReferenceOnly(p, latestPrices);
        dto.setPriceChangedAt(p.getId() == null ? null : priceHistoryMapper.findLatestPriceChangeTime(p.getId()));
        return dto;
    }

    private ProductDTO toDTOWithReferenceOnly(Product p, Map<String, MarketPrice> latestPrices) {
        ProductDTO dto = toDTO(p);

        if (p.getMarketMetalType() != null) {
            MarketPrice mp = latestPrices.get(p.getMarketMetalType());
            if (mp != null && mp.getDomesticPrice() != null) {
                dto.setReferencePrice(mp.getDomesticPrice());
                dto.setReferenceSource(mp.getSource());

                if (p.getRecoveryRate() != null) {
                    BigDecimal suggested = mp.getDomesticPrice()
                            .multiply(p.getRecoveryRate())
                            .divide(HUNDRED, 2, RoundingMode.HALF_UP)
                            .subtract(p.getProcessingFee() != null ? p.getProcessingFee() : BigDecimal.ZERO);
                    dto.setSuggestedPrice(suggested);
                }
            }
        }

        return dto;
    }

    /** 売値は 0 以上（値引きは伝票の行で表す）。null は未設定のまま通す */
    private static BigDecimal requireSalePrice(BigDecimal v) {
        if (v == null) return null;
        if (v.signum() < 0) throw new IllegalArgumentException("売値は 0 円以上で入力してください");
        if (v.compareTo(new BigDecimal("99999999.99")) > 0) {
            throw new IllegalArgumentException("売値が大きすぎます");
        }
        return v;
    }

    private static String saleLabel(BigDecimal v) {
        return v == null ? "未設定" : "¥" + v.stripTrailingZeros().toPlainString();
    }

    private ProductDTO toDTO(Product p) {
        return ProductDTO.builder()
                .id(p.getId())
                .name(p.getName())
                .nameEn(p.getNameEn())
                .nameVi(p.getNameVi())
                .nameZh(p.getNameZh())
                .unitPrice(p.getUnitPrice())
                .salePrice(p.getSalePrice())
                .category(p.getCategory())
                .categoryId(p.getCategoryId())
                .dustRate(p.getDustRate())
                .defaultWeightDeduction(p.getDefaultWeightDeduction())
                .saleDeductionRate(p.getSaleDeductionRate())
                .priceDirection(p.getPriceDirection())
                .isActive(p.getIsActive())
                .unit(p.getUnit())
                .sortOrder(p.getSortOrder())
                .marketMetalType(p.getMarketMetalType())
                .recoveryRate(p.getRecoveryRate())
                .processingFee(p.getProcessingFee())
                .updatedAt(p.getUpdatedAt())
                .createdAt(p.getCreatedAt())
                .autoCreated(p.getAutoCreated())
                .createdFromSlipNo(p.getCreatedFromSlipNo())
                .taxMaterialClassification(TaxMaterialClassification.normalize(
                        p.getTaxMaterialClassification()))
                .build();
    }
}
