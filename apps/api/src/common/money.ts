export const formatVnd = (v: bigint | number): string =>
  new Intl.NumberFormat('vi-VN').format(Number(v)) + ' ₫';
