package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.BillingRuleDTO;
import com.scrapmetalrecycling.entity.CustomerBillingRule;
import com.scrapmetalrecycling.mapper.CustomerBillingRuleMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Collectors;

@Service
@Transactional
@RequiredArgsConstructor
public class BillingRuleService {

    private final CustomerBillingRuleMapper ruleMapper;

    @Transactional(readOnly = true)
    public List<BillingRuleDTO> getByCustomerId(Long customerId) {
        LambdaQueryWrapper<CustomerBillingRule> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(CustomerBillingRule::getCustomerId, customerId)
               .orderByAsc(CustomerBillingRule::getPriority);
        return ruleMapper.selectList(wrapper).stream().map(this::toDTO).collect(Collectors.toList());
    }

    public BillingRuleDTO create(BillingRuleDTO dto) {
        CustomerBillingRule rule = CustomerBillingRule.builder()
                .customerId(dto.getCustomerId())
                .conditionType(dto.getConditionType())
                .conditionOperator(dto.getConditionOperator())
                .conditionValue(dto.getConditionValue())
                .actionDescription(dto.getActionDescription())
                .priority(dto.getPriority() != null ? dto.getPriority() : 0)
                .isActive(true)
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
        ruleMapper.insert(rule);
        return toDTO(rule);
    }

    public BillingRuleDTO update(Long id, BillingRuleDTO dto) {
        CustomerBillingRule rule = ruleMapper.selectById(id);
        if (rule == null) throw new ResourceNotFoundException("ルールが見つかりません: " + id);

        if (dto.getConditionType() != null) rule.setConditionType(dto.getConditionType());
        if (dto.getConditionOperator() != null) rule.setConditionOperator(dto.getConditionOperator());
        if (dto.getConditionValue() != null) rule.setConditionValue(dto.getConditionValue());
        if (dto.getActionDescription() != null) rule.setActionDescription(dto.getActionDescription());
        if (dto.getPriority() != null) rule.setPriority(dto.getPriority());
        if (dto.getIsActive() != null) rule.setIsActive(dto.getIsActive());
        rule.setUpdatedAt(LocalDateTime.now());

        ruleMapper.updateById(rule);
        return toDTO(rule);
    }

    public void delete(Long id) {
        ruleMapper.deleteById(id);
    }

    private BillingRuleDTO toDTO(CustomerBillingRule r) {
        return BillingRuleDTO.builder()
                .id(r.getId())
                .customerId(r.getCustomerId())
                .conditionType(r.getConditionType())
                .conditionOperator(r.getConditionOperator())
                .conditionValue(r.getConditionValue())
                .actionDescription(r.getActionDescription())
                .priority(r.getPriority())
                .isActive(r.getIsActive())
                .createdAt(r.getCreatedAt())
                .updatedAt(r.getUpdatedAt())
                .build();
    }
}
