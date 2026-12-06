// 手書きの型宣言（主前端の TS 用）。同名の .mjs は field-frontend/src の写しで一字も変えない（FieldProtocolVendorParityTest）。
export function calculateFieldFiveMeasurement(
  raw: { weight: string; tareWeight?: string; dustRate?: string; deductionWeight?: string; unitCode: string },
  options?: { preview?: boolean },
): {
  readonly grossDecimal: string;
  readonly tareDecimal: string;
  readonly dustRateDecimal: string;
  readonly deductionDecimal: string;
  readonly dustDecimal: string;
  readonly netDecimal: string;
  readonly valid: boolean;
};
