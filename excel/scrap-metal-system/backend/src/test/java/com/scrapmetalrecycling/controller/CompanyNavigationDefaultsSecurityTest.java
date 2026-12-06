package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CompanyNavigationDefaultsDTO;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

class CompanyNavigationDefaultsSecurityTest {

    @Test
    void sharedDefaultsAreReadableByAuthenticatedOperatorsButWritableOnlyByAdmin() throws Exception {
        Method read = CompanySettingsController.class.getMethod("getNavigationDefaults");
        Method write = CompanySettingsController.class.getMethod(
                "saveNavigationDefaults", CompanyNavigationDefaultsDTO.class);

        assertThat(read.getAnnotation(RequireRole.class)).isNull();
        assertThat(write.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN");
    }
}
