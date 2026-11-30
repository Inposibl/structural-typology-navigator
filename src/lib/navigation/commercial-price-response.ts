import {
  ACADEMY_COMMERCIAL_AUTHORITY,
  ACADEMY_COMMERCIAL_AUTHORITY_AS_OF,
  getAuthoritativeCoursePrice,
} from "../academy/commercial-authority.ts";
import type { AcademyCourseId } from "../academy/course-reference.ts";

function formatRub(value: number): string {
  return `${new Intl.NumberFormat("ru-RU").format(value)} ₽`;
}

export function commercialAuthorityDateRu(): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(`${ACADEMY_COMMERCIAL_AUTHORITY_AS_OF}T00:00:00Z`))
    .replace(/ г\.$/u, " года");
}

export function formatAuthoritativeCoursePrice(courseId: AcademyCourseId): string | null {
  const price = getAuthoritativeCoursePrice(courseId);
  if (price.status !== "SUPPORTED") return null;
  if (courseId !== "structural-typology") return formatRub(price.value);
  const pricing = ACADEMY_COMMERCIAL_AUTHORITY.structuralTypologyPricingRub;
  const prepayment = pricing.fullPrepayment;
  return `${formatRub(price.value)}. Можно оплатить частями по уровням: ${formatRub(pricing.levels[0].priceRub)} до 06.02.2027, затем ${formatRub(pricing.levels[1].priceRub)} и ${formatRub(pricing.levels[2].priceRub)} — каждый платёж в течение недели после окончания первого и второго уровня, до начала следующего. Если оплатить сразу — ${formatRub(prepayment.priceRub)} (скидка ${prepayment.discountPercent}%, экономия ${formatRub(prepayment.basePriceRub - prepayment.priceRub)})`;
}
