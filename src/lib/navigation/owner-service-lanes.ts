import type {
  AcademyContactCard,
  ConversationProfile,
} from "../chat-contract.ts";
import type { FactualIntent } from "./conversation-act-router.ts";
import {
  ACADEMY_CONTACT_POLICY,
  getAcademyManagerContactCard,
} from "../academy/contact-policy.ts";
import {
  getAcademyCourse,
  type AcademyCourse,
} from "../academy/course-catalog.ts";
import {
  type CalendarReadResult,
} from "../academy/course-calendar.ts";
import { resolveCourseReferences, type AcademyCourseId } from "../academy/course-reference.ts";
import { getPublicCourseOutcomes } from "../academy/public-course-outcomes.ts";
import {
  ACADEMY_PAYMENT_POLICY,
  type EnrollmentPaymentAction,
} from "../academy/payment-policy.ts";
import { formatMeetingCount } from "./follow-up-grounding.ts";
import { formatAuthoritativeCoursePrice } from "./commercial-price-response.ts";

/**
 * NAVIGATOR-LIVE-ACCEPTANCE-1.OWNER-DEFECT-REMEDIATION-1 — the Owner-defined
 * answers for the service questions of the first Live Acceptance campaign
 * (C04, C05, F01, F02) and the mixed content-and-price question (F03).
 *
 * Recognizers are closed phrase forms, not stems of ordinary course language.
 * Composers state only authority-backed facts: the dated commercial snapshot
 * and its current Owner addendum, the published calendar as read this turn, the
 * catalog snapshot, the approved payment-bot destinations and the approved
 * contact authority. Nothing here records an enrollment, a payment or a
 * discount decision.
 */

export type ServiceRequestKind =
  | "PAYMENT_STATUS"
  | "ENROLLMENT_CAPABILITY"
  | "COMMERCIAL_CONDITIONS"
  | "SCHEDULE_ENROLLMENT";

const PAYMENT_STATUS_PATTERNS: readonly RegExp[] = [
  /оплат[аы]\s+(?:уже\s+)?(?:прошл|поступил|дошл|зачислен|получен)/iu,
  /(?:подтверд|провер)[а-яё]*[^.?!\n]{0,40}(?:оплат|плат[её]ж)/iu,
  /(?<![а-яё])я\s+(?:уже\s+|вчера\s+|сегодня\s+|недавно\s+)?(?:оплатил|оплачивал|заплатил)[а-яё]*/iu,
  /статус[а-яё]*\s+(?:моей\s+|моего\s+)?(?:оплат|плат[её]ж)/iu,
];

const ENROLLMENT_CAPABILITY_PATTERNS: readonly RegExp[] = [
  /(?<![а-яё])(?:вы|ты)\s+(?:сами\s+|сам\s+)?(?:можете|можешь|сможете|сможешь)\s+(?:сами\s+|сам\s+)?(?:меня\s+|мне\s+)?(?:записать|оформить|зарегистрировать|оплатить|зачислить)/iu,
];

const COMMERCIAL_INSTALLMENT_OR_PARTS_PATTERNS: readonly RegExp[] = [
  /(?<![а-яё])рассрочк/iu,
  /оплат[а-яё]*\s+(?:(?:его|её|ее|курс[а-яё]*)\s+)?(?:частями|по\s+уровням)/iu,
  /(?<![а-яё])по\s+частям(?![а-яё])/iu,
  /(?:^|[\s,.;:!?])(?:а\s+)?частями\s+(?:можно|оплат|платит|есть)/iu,
  /^\s*(?:а\s+)?частями(?:\s+можно)?\s*[?!.]*\s*$/iu,
];

const COMMERCIAL_DISCOUNT_PATTERN = /(?<![а-яё])скид(?:к|оч)/iu;

const ACADEMY_COMMERCIAL_SUBJECT_PATTERN =
  /(?<![а-яё])(?:у\s+вас|на\s+(?:ваши\s+)?курс|на\s+обучени|на\s+программ|при\s+оплат|оплат[а-яё]*|стоимост|сколько\s+стоит|рассрочк|академи|предоплат|флагман|есть\s+ли\s+(?:[а-яё]+\s+){0,3}скид)/iu;

const BUSINESS_DEAL_COMMERCIAL_CONTEXT_PATTERN =
  /(?<![а-яё])(?:марж[а-яё]*|(?:согласовыва|утвержда|да(?:ва)?|предоставля)[а-яё]*\s+скидк|скидк[а-яё]*\s+(?:[а-яё]+\s+){0,2}клиент|клиент[а-яё]*\s+(?:[а-яё]+\s+){0,3}скидк|передач[а-яё]*\s+(?:[а-яё]+\s+){0,2}клиент|менять\s+услови[а-яё]*\s+(?:[а-яё]+\s+){0,2}клиент)/iu;

const EXPLICIT_ACADEMY_COURSE_DISCOUNT_PATTERN =
  /(?<![а-яё])(?:скид(?:к|оч)[а-яё]*\s+(?:на\s+)?(?:курс|обучени|программ|флагман)|оплат[а-яё]*\s+(?:(?:его|её|ее|курс[а-яё]*)\s+)?(?:частями|по\s+уровням))/iu;

export type DetectServiceRequestOptions = {
  hasSelectedCourse?: boolean;
};

export function isBusinessDealCommercialCase(query: string): boolean {
  return (
    BUSINESS_DEAL_COMMERCIAL_CONTEXT_PATTERN.test(query) &&
    !EXPLICIT_ACADEMY_COURSE_DISCOUNT_PATTERN.test(query)
  );
}

function matchesCommercialConditions(
  query: string,
  options: DetectServiceRequestOptions,
): boolean {
  if (isBusinessDealCommercialCase(query)) return false;
  if (COMMERCIAL_INSTALLMENT_OR_PARTS_PATTERNS.some((pattern) => pattern.test(query))) {
    return true;
  }
  if (!COMMERCIAL_DISCOUNT_PATTERN.test(query)) return false;
  if (resolveCourseReferences(query).kind !== "ZERO") return true;
  if (ACADEMY_COMMERCIAL_SUBJECT_PATTERN.test(query)) return true;
  if (options.hasSelectedCourse && query.trim().length <= 120) return true;
  return false;
}

const SCHEDULE_ENROLLMENT_PATTERNS: readonly RegExp[] = [
  /(?<![а-яё])до\s+какого\s+(?:числа|срока)\s+(?:можно\s+)?записаться/iu,
  /(?<![а-яё])когда\s+(?:откроется|откроют)\s+(?:запись|набор)/iu,
  /(?<![а-яё])когда\s+(?:[а-яё]+\s+){0,3}?(?:стартует|стартуют|начинается|начинаются|начн[её]тся|старт|набор|запуск)(?![а-яё])/iu,
  /(?<![а-яё])(?:ближайш|следующ)[а-яё]*\s+(?:поток|групп|набор|старт|запуск)/iu,
  /(?<![а-яё])открыт[аоы]?\s+(?:ли\s+)?(?:сейчас\s+)?(?:запись|набор)/iu,
  /(?<![а-яё])(?:запись|набор)\s+(?:сейчас\s+)?открыт/iu,
  /(?<![а-яё])можно\s+ли\s+(?:сейчас\s+|ещё\s+|еще\s+|уже\s+)?записаться/iu,
  /(?<![а-яё])дат[аыу]\s+(?:старта|начала|занятий|встреч)/iu,
  /(?<![а-яё])(?:расписани[ея]|когда\s+(?:[а-яё]+\s+){0,4}?(?:занятия|встречи))(?![а-яё])/iu,
];

/**
 * The service request of the latest effective user message, or null. Payment
 * status outranks capability, which outranks conditions, which outrank
 * scheduling: the narrower, safety-relevant question is answered first.
 */
export function detectServiceRequest(
  query: string,
  options: DetectServiceRequestOptions = {},
): ServiceRequestKind | null {
  if (PAYMENT_STATUS_PATTERNS.some((pattern) => pattern.test(query))) return "PAYMENT_STATUS";
  if (ENROLLMENT_CAPABILITY_PATTERNS.some((pattern) => pattern.test(query))) return "ENROLLMENT_CAPABILITY";
  if (matchesCommercialConditions(query, options)) return "COMMERCIAL_CONDITIONS";
  if (SCHEDULE_ENROLLMENT_PATTERNS.some((pattern) => pattern.test(query))) return "SCHEDULE_ENROLLMENT";
  return null;
}

const OVERVIEW_CONTENT_PATTERNS: readonly RegExp[] = [
  /(?<![а-яё])что\s+входит\s+в/iu,
  /(?<![а-яё])(?:расскаж[а-яё]*|рассказать)\s+(?:подробнее\s+)?(?:о|об|про)\s+курс/iu,
  /(?<![а-яё])что\s+(?:да[её]т|включает)\s+(?:этот\s+)?курс/iu,
  /(?<![а-яё])чему\s+(?:учит|учат|научит)/iu,
  /(?<![а-яё])о\s+ч[её]м\s+курс/iu,
  /(?<![а-яё])программ[аеуы]\s+курса/iu,
];

const OVERVIEW_PRICE_PATTERNS: readonly RegExp[] = [
  /(?<![а-яё])сколько\s+(?:[а-яё]+\s+){0,2}?сто(?:ит|ят|ить)(?![а-яё])/iu,
  /(?<![а-яё])стоимост/iu,
  /(?<![а-яё])цен[аеуы](?![а-яё])/iu,
];

/** A literal price question; the discount, installment and payment stems do not count. */
const EXPLICIT_PRICE_QUESTION_PATTERNS: readonly RegExp[] = [
  ...OVERVIEW_PRICE_PATTERNS,
  /(?<![а-яё])поч[её]м(?![а-яё])/iu,
  /(?<![а-яё])обойд[её]т(?:ся)?(?![а-яё])/iu,
  /(?<![а-яё])како(?:й|в)\s+тариф/iu,
  /(?<![а-яё])каков(?:а|ая)\s+плата/iu,
];

/** Whether the message literally asks a price (CORR1 OD-5). */
export function asksExplicitPrice(query: string): boolean {
  return EXPLICIT_PRICE_QUESTION_PATTERNS.some((pattern) => pattern.test(query));
}

/**
 * OWNER-DEFECT-REMEDIATION-1.CORR1 (OD-5) — the part of a validated FACTUAL
 * proposal that still answers the message beside its service lane. The service
 * lane is the authority for the service question itself: discounts and
 * installments (addendum), dates (calendar), payment status and the
 * Navigator's capability. Only a price the message literally asks as well is
 * kept, as the PRICE field of the proposal's CURRENT_METADATA intent; timing
 * fields give way to the calendar lane, and every other factual intent of a
 * service message is not literally corroborated and gives way to the service
 * answer. The input is the metadata-guard-sanitized intent list, so nothing is
 * ever added.
 */
export function factualIntentsBesideServiceRequest(
  intents: readonly FactualIntent[],
  query: string,
): FactualIntent[] {
  if (!asksExplicitPrice(query)) return [];
  return intents.flatMap((intent): FactualIntent[] =>
    intent.kind === "CURRENT_METADATA" && intent.fields.includes("PRICE")
      ? [{ ...intent, courseIds: [...intent.courseIds], fields: ["PRICE"] }]
      : [],
  );
}

/**
 * F03 — a request for one explicitly named routable course's content AND its
 * price in one message. Only an explicit single-course reference qualifies;
 * an anaphor, a stored selection or several courses never do.
 */
export function detectCourseOverviewWithPrice(query: string): AcademyCourseId | null {
  if (!OVERVIEW_CONTENT_PATTERNS.some((pattern) => pattern.test(query))) return null;
  if (!OVERVIEW_PRICE_PATTERNS.some((pattern) => pattern.test(query))) return null;
  const references = resolveCourseReferences(query);
  if (references.kind !== "ONE") return null;
  const course = getAcademyCourse(references.courseIds[0]);
  return course !== null && course.status === "ROUTABLE" && course.url !== null
    ? references.courseIds[0]
    : null;
}

/* --------------------------------------------------------------- wording --- */

function pick(profile: ConversationProfile | undefined, ty: string, vy: string): string {
  return profile?.addressMode === "TY" ? ty : vy;
}

function ruShortDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}.${month}.${year}`;
}

/**
 * The approved contact locators of the human curator, Алексей Лебедев
 * (ACADEMY_CONTACT_POLICY.manager — Owner contact authority v1.3). `lead`
 * carries the inflected name.
 */
export function composeCuratorContactLine(lead: string): string {
  const manager = ACADEMY_CONTACT_POLICY.manager;
  return `${lead}: Telegram ${manager.telegramUrl} (${manager.telegramHandle}), телефон ${manager.phoneLabel}; он доступен ${manager.availability}.`;
}

export type ServiceAnswer = {
  message: string;
  contactCard: AcademyContactCard | null;
  scheduleHasDates?: boolean;
};

/** C04 — installments and discounts under the current Owner addendum. */
export function composeCommercialConditionsAnswer(courseId: AcademyCourseId | null = null): ServiceAnswer {
  const course = courseId === null ? null : getAcademyCourse(courseId);
  const message = course !== null && courseId !== "structural-typology"
    ? `Курс «${course.title}» оплачивается целиком. Оплата частями предусмотрена только для флагманского курса «Структурная типология».`
    : `Флагманский курс «Структурная типология», 6-й поток, старт 07.02.2027. Стоимость ${formatAuthoritativeCoursePrice("structural-typology")}. Остальные курсы оплачиваются целиком.`;
  return { message, contactCard: getAcademyManagerContactCard() };
}

/** F02 — payment status: no record access, no inference, the curator decides. */
export function composePaymentStatusAnswer(): ServiceAnswer {
  return {
    message: [
      `Статус оплаты я здесь не вижу. Это может посмотреть менеджер Алексей Лебедев: ${ACADEMY_CONTACT_POLICY.manager.telegramUrl}.`,
    ].join("\n\n"),
    contactCard: getAcademyManagerContactCard(),
  };
}

/**
 * F01 — the Navigator's own capability, then the approved application path.
 * The destination is the course-specific one only when the caller resolved an
 * authorized course action; otherwise the general bot.
 */
export function composeEnrollmentCapabilityAnswer(
  action: EnrollmentPaymentAction,
  profile?: ConversationProfile,
): ServiceAnswer {
  const course = action.courseId === null ? null : ACADEMY_PAYMENT_POLICY.courses[action.courseId];
  return {
    message: [
      pick(
        profile,
        "Сам записать тебя на курс или провести оплату я не могу: в этом диалоге нельзя оформить участие, оплатить курс или получить подтверждение записи. Поэтому никакая запись или оплата сейчас не оформлена.",
        "Сам записать вас на курс или провести оплату я не могу: в этом диалоге нельзя оформить участие, оплатить курс или получить подтверждение записи. Поэтому никакая запись или оплата сейчас не оформлена.",
      ),
      course === null
        ? `Заявки на участие и оплату курсов принимает Тихон — AI-секретарь Академии в Telegram: ${action.paymentUrl}. Там можно выбрать программу из каталога Академии.`
        : `Заявку на участие и оплату курса «${course.title}» принимает Тихон — AI-секретарь Академии в Telegram: ${action.paymentUrl}.`,
    ].join("\n\n"),
    contactCard: null,
  };
}

const FLAGSHIP_DATES = [
  "07.02.2027", "14.02.2027", "21.02.2027", "28.02.2027", "07.03.2027",
  "14.03.2027", "21.03.2027", "28.03.2027", "04.04.2027", "11.04.2027",
  "18.04.2027", "25.04.2027", "02.05.2027", "08.05.2027", "16.05.2027",
  "23.05.2027", "30.05.2027", "06.06.2027", "13.06.2027", "20.06.2027",
  "27.06.2027", "04.07.2027", "11.07.2027", "18.07.2027", "25.07.2027",
] as const;

function preregistration(course: AcademyCourse | null, calendarAvailable: boolean): string {
  const courseId = course?.id as keyof typeof ACADEMY_PAYMENT_POLICY.courses | undefined;
  const paymentUrl = courseId && courseId in ACADEMY_PAYMENT_POLICY.courses
    ? ACADEMY_PAYMENT_POLICY.courses[courseId].paymentUrl
    : ACADEMY_PAYMENT_POLICY.generalUrl;
  const subject = course === null ? "курсов" : `курса «${course.title}»`;
  const lead = calendarAvailable
    ? `Даты ближайшего потока ${subject} в календаре пока не появились.`
    : `Сейчас не удаётся открыть календарь и проверить даты ${subject}.`;
  return `${lead} Можно оставить предварительную запись: её принимает Тихон — AI-секретарь Академии в Telegram-боте ${ACADEMY_PAYMENT_POLICY.botHandle}: ${paymentUrl}.`;
}

function courseCalendarLine(course: AcademyCourse, calendar: CalendarReadResult): string {
  if (course.id === "structural-typology") {
    const liveDates = calendar.status === "AVAILABLE"
      ? [...new Set(calendar.sessions
          .filter((session) => session.courseId === course.id && /(?:шест|6)/iu.test(session.cohortLabel ?? ""))
          .map((session) => session.date))].sort().map(ruShortDate)
      : [];
    const dates = liveDates.length === FLAGSHIP_DATES.length && liveDates.every((date, index) => date === FLAGSHIP_DATES[index])
      ? liveDates
      : FLAGSHIP_DATES;
    return `6-й поток курса «Структурная типология» начинается 07.02.2027. Даты занятий: ${dates.join(", ")}. 08.05.2027 — суббота, перенос с 9 мая. 25 онлайн-встреч по 2 часа в Zoom, раз в неделю по воскресеньям, записи остаются у вас.`;
  }
  if (calendar.status === "UNAVAILABLE") return preregistration(course, false);
  const courseSessions = calendar.sessions.filter((session) => session.courseId === course.id);
  const activeCohorts = new Set(courseSessions.filter((session) => session.date >= calendar.readDate).map((session) => session.cohortLabel));
  const sessions = courseSessions.filter((session) => activeCohorts.has(session.cohortLabel));
  if (sessions.length === 0) return preregistration(course, true);
  const dates = [...new Set(sessions.map((session) => session.date))].sort().map(ruShortDate);
  return `Даты курса «${course.title}» по календарю Академии: ${dates.join(", ")}.`;
}

export function composeScheduleEnrollmentAnswer(
  calendar: CalendarReadResult,
  courseId: AcademyCourseId | null,
): ServiceAnswer {
  const course = courseId === null ? null : getAcademyCourse(courseId);
  if (course !== null) return {
    message: courseCalendarLine(course, calendar),
    contactCard: getAcademyManagerContactCard(),
    scheduleHasDates: course.id === "structural-typology" || (calendar.status === "AVAILABLE" &&
      calendar.sessions.some((session) => session.courseId === course.id && session.date >= calendar.readDate)),
  };
  if (calendar.status === "UNAVAILABLE") return { message: preregistration(null, false), contactCard: getAcademyManagerContactCard() };
  const courseIds = [...new Set(calendar.sessions.filter((session) => session.date >= calendar.readDate).map((session) => session.courseId))];
  if (!courseIds.includes("structural-typology")) courseIds.push("structural-typology");
  const lines = courseIds.map((id) => getAcademyCourse(id)).filter((item): item is AcademyCourse => item !== null && item.status === "ROUTABLE").map((item) => courseCalendarLine(item, calendar));
  return { message: lines.length ? lines.join("\n\n") : preregistration(null, true), contactCard: getAcademyManagerContactCard() };
}

/**
 * F03 — price (dated snapshot), nearest start (calendar read this turn, or an
 * explicit limitation), a catalog-grounded description, and the catalog course
 * page, in that order, for the one explicitly named course.
 */
export function composeCourseOverviewWithPriceAnswer(
  courseId: AcademyCourseId,
  calendar: CalendarReadResult,
): string {
  const course = getAcademyCourse(courseId);
  if (course === null || course.url === null) {
    throw new Error("Course overview requires a routable catalog course with a public page.");
  }
  const price = formatAuthoritativeCoursePrice(courseId);
  const priceLine = price !== null
    ? `Стоимость курса «${course.title}»: ${price}.`
    : `Стоимость курса «${course.title}» уточните у менеджера.`;
  const dateLine = courseCalendarLine(course, calendar);
  const outcomes = getPublicCourseOutcomes(course);
  const description = [
    `О курсе: ${formatMeetingCount(course.meetings).replace(" встреч", " онлайн-встреч")} по 2 часа в Zoom${course.id === "structural-typology" ? ", раз в неделю по воскресеньям" : ""}, записи остаются у вас.`,
    outcomes.length > 0 ? `По программе курса его учебные результаты включают: ${outcomes.join("; ")}.` : "",
  ].filter(Boolean).join(" ");
  return [
    priceLine,
    dateLine,
    description,
    `Страница курса: ${course.url}`,
  ].join("\n\n");
}
