package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PurchasePaymentAllocation;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface PurchasePaymentAllocationMapper extends BaseMapper<PurchasePaymentAllocation> {

    @Select("SELECT * FROM purchase_payment_allocations WHERE payment_id = #{paymentId} ORDER BY id ASC")
    List<PurchasePaymentAllocation> findByPaymentId(@Param("paymentId") Long paymentId);
}
