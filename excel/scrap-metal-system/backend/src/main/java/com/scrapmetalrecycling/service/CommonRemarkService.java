package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.CommonRemark;
import com.scrapmetalrecycling.mapper.CommonRemarkMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
@Transactional
@RequiredArgsConstructor
public class CommonRemarkService {

    private final CommonRemarkMapper commonRemarkMapper;

    @Transactional(readOnly = true)
    public List<CommonRemark> getAll() {
        return commonRemarkMapper.findAllOrderedByFrequency();
    }

    @Transactional(readOnly = true)
    public List<CommonRemark> getTopN(int limit) {
        return commonRemarkMapper.findTopN(limit);
    }

    public CommonRemark create(String text) {
        CommonRemark remark = CommonRemark.builder()
                .text(text)
                .useCount(0)
                .createdAt(LocalDateTime.now())
                .build();
        commonRemarkMapper.insert(remark);
        return remark;
    }

    public CommonRemark update(Long id, String text) {
        CommonRemark remark = commonRemarkMapper.selectById(id);
        if (remark == null) throw new ResourceNotFoundException("備考未找到: " + id);
        remark.setText(text);
        commonRemarkMapper.updateById(remark);
        return remark;
    }

    public void delete(Long id) {
        commonRemarkMapper.deleteById(id);
    }

    public CommonRemark recordUse(Long id) {
        CommonRemark remark = commonRemarkMapper.selectById(id);
        if (remark == null) throw new ResourceNotFoundException("備考未找到: " + id);
        remark.setUseCount(remark.getUseCount() + 1);
        remark.setLastUsed(LocalDateTime.now());
        commonRemarkMapper.updateById(remark);
        return remark;
    }
}
