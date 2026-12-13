/** Internal production allowance, in millionths of a US dollar. Customer prices and credits are separate. */
export function siteCreationBudget(pageCount: number) {
  if (!Number.isInteger(pageCount) || pageCount < 3 || pageCount > 8) return null;
  const totalMicroUsd = (10 + 5 * (pageCount - 3)) * 1_000_000;
  const imageSlots = 4 * pageCount - 2;
  // Keep the windows independent across browser resumes and changes to supplier rates.
  // Every photographic slot has a stable request ID. The admitted text plan
  // divides its independent allowance across its own stages and one repair.
  const imageReserve = totalMicroUsd / 5;
  return {
    totalMicroUsd,
    maxTextMicroUsd: totalMicroUsd - imageReserve,
    imageSlots,
    maxImageMicroUsd: Math.floor(imageReserve / imageSlots),
    maxModelCallMicroUsd: Math.floor((totalMicroUsd - imageReserve) / 4),
  };
}
