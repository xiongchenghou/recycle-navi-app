package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CustomerEvent;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface CustomerEventMapper extends BaseMapper<CustomerEvent> {

    @Select("SELECT * FROM customer_events WHERE customer_id = #{customerId} ORDER BY created_at DESC LIMIT #{limit} OFFSET #{offset}")
    List<CustomerEvent> findByCustomerId(@Param("customerId") Long customerId,
                                         @Param("limit") int limit,
                                         @Param("offset") int offset);
}
