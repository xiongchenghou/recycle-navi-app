package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CommonRemark;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface CommonRemarkMapper extends BaseMapper<CommonRemark> {

    @Select("SELECT * FROM common_remarks ORDER BY use_count DESC, last_used DESC NULLS LAST")
    List<CommonRemark> findAllOrderedByFrequency();

    @Select("SELECT * FROM common_remarks ORDER BY use_count DESC, last_used DESC NULLS LAST LIMIT #{limit}")
    List<CommonRemark> findTopN(@Param("limit") int limit);
}
