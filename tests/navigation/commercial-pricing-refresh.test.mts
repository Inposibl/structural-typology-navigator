import assert from "node:assert/strict";
import test from "node:test";
import type { AcademyCourseId } from "../../src/lib/academy/course-reference.ts";
import { ACADEMY_COMMERCIAL_AUTHORITY, ACADEMY_COMMERCIAL_AUTHORITY_AS_OF } from "../../src/lib/academy/commercial-authority.ts";
import { ACADEMY_COMMERCIAL_POLICY_ADDENDUM } from "../../src/lib/academy/commercial-policy-addendum.ts";
import { composeCurrentMetadataAnswer, composePaymentIntentBoundaryAnswer } from "../../src/lib/navigation/conversation-response.ts";
import { composeCommercialConditionsAnswer, composeCourseOverviewWithPriceAnswer } from "../../src/lib/navigation/owner-service-lanes.ts";

const priceAnswer = (courseId: AcademyCourseId) => composeCurrentMetadataAnswer({ kind: "CURRENT_METADATA", courseIds: [courseId], fields: ["PRICE"], scope: "REFERENCED" }, null);
const rub = (value: number) => `${new Intl.NumberFormat("ru-RU").format(value)} ₽`;

test("current course prices are specific and no snapshot date is displayed", () => {
  assert.equal(ACADEMY_COMMERCIAL_AUTHORITY_AS_OF, "2026-10-26");
  for (const [id, amount] of [["levels-of-consciousness",45_000], ["maslow",60_000], ["normative-situation",60_000], ["play-and-creativity",60_000]] as const) {
    const answer = priceAnswer(id);
    assert.ok(answer.includes(rub(amount)), answer);
    assert.doesNotMatch(answer, /26 октября|рассрочк|150[\s\u00a0]?000|22[\s\u00a0]?500/iu);
  }
  assert.deepEqual(ACADEMY_COMMERCIAL_AUTHORITY.pricesRub["normative-situation"], {status: "SUPPORTED", value: 60_000});
  assert.match(priceAnswer("professional-development-stages"), /уточнить у менеджера/u);
});

test("flagship price gives both full payment and the payment-by-levels deadlines", () => {
  for (const answer of [priceAnswer("structural-typology"), composePaymentIntentBoundaryAnswer("structural-typology"), composeCourseOverviewWithPriceAnswer("structural-typology", {status: "UNAVAILABLE", reason: "NETWORK"})]) {
    for (const amount of [200_000,160_000,50_000,100_000,40_000]) assert.ok(answer.includes(rub(amount)), answer);
    assert.match(answer, /06\.02\.2027/u);
    assert.match(answer, /в течение недели после окончания первого и второго уровня/u);
    assert.match(answer, /20%/u);
    assert.doesNotMatch(answer, /рассрочк|150[\s\u00a0]?000/iu);
  }
});

test("payment by levels applies only to the flagship; other courses are paid in full", () => {
  assert.equal(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.installments.offered, false);
  assert.equal(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.paymentInParts.courseId, "structural-typology");
  assert.deepEqual(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.paymentInParts.subsequentPaymentsRub, [100_000,50_000]);
  const flagship = composeCommercialConditionsAnswer().message;
  assert.match(flagship, /оплатить частями/u);
  assert.match(flagship, /Остальные курсы оплачиваются целиком/u);
  const ordinary = composeCommercialConditionsAnswer("normative-situation").message;
  assert.doesNotMatch(ordinary, /200[\s\u00a0]?000|160[\s\u00a0]?000/u);
  assert.match(ordinary, /оплачивается целиком/u);
  assert.doesNotMatch(ordinary, /рассрочк|45[\s\u00a0]?000/iu);
});

test("payment link belongs to the requested course and is not an automatic discount", () => {
  const answer = composePaymentIntentBoundaryAnswer("normative-situation");
  assert.match(answer, /\?start=normative_situation/u);
  assert.doesNotMatch(answer, /\?start=structural_typology|42[\s\u00a0]?000|30%/u);
  const manual = ACADEMY_COMMERCIAL_POLICY_ADDENDUM.discretionaryAlumniDiscount;
  assert.equal(manual.approvalMode, "MANUAL");
  assert.equal(manual.tikhonAppliesAlumniDiscount, false);
  assert.equal(manual.automaticEligibilityDecision, false);
  assert.equal(manual.amount.status, "UNAVAILABLE");
});
