import type {
  ConversationMessage,
  ConversationProfile,
} from "../chat-contract.ts";
import {
  ACADEMY_COURSES,
  getHistoricalCourseTitles,
  getAcademyCourse,
  type AcademyCourse,
} from "../academy/course-catalog.ts";
import { getPublicCourseOutcomes } from "../academy/public-course-outcomes.ts";
import { resolveCourseReferences } from "../academy/course-reference.ts";
import { ACADEMY_PAYMENT_POLICY, type PaymentCourseId } from "../academy/payment-policy.ts";
import {
  formatAuthoritativeCoursePrice,
} from "./commercial-price-response.ts";
import type { ResolvedCourseEvidence } from "../knowledge/retrieval/authority-resolver.ts";
import type { CourseEvidenceSelection } from "../knowledge/retrieval/evidence-selector.ts";
import {
  callDeepSeekJson,
  callDeepSeekText,
  type DeepSeekClientOptions,
} from "./deepseek-client.ts";
import type {
  ConversationActDecision,
  FactualIntent,
} from "./conversation-act-router.ts";
import {
  addressStyleInstruction,
} from "./conversation-profile.ts";
import {
  auditCourseFollowUpAnswer,
  buildFollowUpAuthorityPayload,
  composeCatalogFollowUpAnswer,
  formatMeetingCount,
  isCatalogAnswerableFollowUp,
  type FollowUpAuthorityPayload,
  type FollowUpEvidenceExcerpt,
  type FollowUpGroundingAudit,
} from "./follow-up-grounding.ts";
import type { NavigatorGroundingDetails } from "./navigator-observability.ts";
import {
  composeCourseFactualCeilingAnswer,
  composeAcademyContactAnswer,
} from "../academy/contact-policy.ts";
import type {
  HandoffReason,
  LastAssistantAction,
} from "./conversation-state.ts";
import { handoffOfferClause } from "./handoff.ts";

/* ---------------------------------------------------------------------------
 * Package A — deterministic conversation-control responses.
 *
 * These are control-lane answers: they never route through the conversation-act
 * router, never select or re-select a course, and never introduce factual or
 * commercial claims. Wording follows the selected TY/VY mode using the same
 * ternary idiom as the existing deterministic composers.
 * ------------------------------------------------------------------------ */

type PackageAProfile = ConversationProfile | undefined;

function modePick(
  profile: PackageAProfile,
  ty: string,
  vy: string,
): string {
  return profile?.addressMode === "TY" ? ty : vy;
}

export function composeConversationCloseAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "Хорошо, до связи. Если понадобится — просто напиши.",
    "Хорошо, до связи. Если понадобится — просто напишите.",
  );
}

export function composeCancelFlowAnswer(profile: PackageAProfile): string {
  return modePick(
    profile,
    "Хорошо, текущий подбор отменён. Ничего не выбрано. Если захочешь, опиши задачу заново — и я начну с начала.",
    "Хорошо, текущий подбор отменён. Ничего не выбрано. Если захотите, опишите задачу заново — и я начну с начала.",
  );
}

export function composeResumeFlowAnswer(
  pendingQuestion: string | null,
  profile: PackageAProfile,
): string {
  if (pendingQuestion) {
    return `Возвращаюсь к подбору. ${pendingQuestion}`;
  }

  return modePick(
    profile,
    "Возвращаюсь к тому, на чём мы остановились. Опиши, пожалуйста, что для тебя важнее всего.",
    "Возвращаюсь к тому, на чём мы остановились. Опишите, пожалуйста, что для вас важнее всего.",
  );
}

export function composeSkipAnswer(profile: PackageAProfile): string {
  return modePick(
    profile,
    "Хорошо, пропускаем этот вопрос — повторять его не буду. Можешь описать задачу своими словами или выбрать другое направление.",
    "Хорошо, пропускаем этот вопрос — повторять его не буду. Можете описать задачу своими словами или выбрать другое направление.",
  );
}

export function composeStaleReferenceConfirmationAnswer(
  courseTitle: string,
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    `Ранее мы обсуждали курс «${courseTitle}». Ты имеешь в виду его?`,
    `Ранее мы обсуждали курс «${courseTitle}». Вы имеете в виду его?`,
  );
}

export function composeStaleReferenceConfirmedAnswer(
  courseTitle: string,
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    `Хорошо, продолжаем с курсом «${courseTitle}». Спрашивай, что важно.`,
    `Хорошо, продолжаем с курсом «${courseTitle}». Спрашивайте, что важно.`,
  );
}

export function composeStaleReferenceDeclinedAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "Понятно. Тогда уточни, пожалуйста, о каком курсе речь.",
    "Понятно. Тогда уточните, пожалуйста, о каком курсе речь.",
  );
}

/**
 * Bounded, neutral explanation for an unsupported addressing variant (A02).
 * It states the supported modes, does not debate identity, and does not treat
 * identity language as educational evidence. Attempt count changes the wording
 * so repeated invalid input never re-emits the same initial prompt.
 */
export function composeUnsupportedAddressModeAnswer(
  priorAttempts: number,
  budget: number,
): string {
  if (priorAttempts === 0) {
    return "Сейчас в Навигаторе поддерживаются только два варианта обращения: на «ты» и на «вы». Другие формы использовать не получится. Выберите, пожалуйста: на «ты» или на «вы».";
  }

  if (priorAttempts >= budget - 1) {
    return "Других вариантов обращения, кроме «ты» и «вы», в Навигаторе нет. Как только напишете «на ты» или «на вы», продолжим.";
  }

  return "Чтобы продолжить, нужно выбрать один из двух вариантов обращения: на «ты» или на «вы». Напишите просто «на ты» или «на вы» — и мы продолжим.";
}

/**
 * Structured clarification exhaustion (A14). Package A stops asking; it does
 * not implement human handoff, which is Package B.
 */
export function composeClarificationExhaustionAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "Вижу, что уточняющие вопросы здесь не помогают. Больше их задавать не буду — попробуем иначе. Опиши, пожалуйста, своими словами, что для тебя сейчас самое важное.",
    "Вижу, что уточняющие вопросы здесь не помогают. Больше их задавать не буду — попробуем иначе. Опишите, пожалуйста, своими словами, что для вас сейчас самое важное.",
  );
}

export function composeRestatementUnavailableAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "Пока нечего повторять — я ещё ничего не отвечал. Опиши, пожалуйста, свою задачу.",
    "Пока нечего повторять — я ещё ничего не отвечал. Опишите, пожалуйста, свою задачу.",
  );
}

/**
 * Session context expired and the user referred to something from the previous
 * conversation without naming it. Nothing is restored; the user is asked to
 * restate what they want.
 */
export function composeExpiredContextAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "С прошлого разговора прошло больше суток, поэтому прежний контекст я не сохраняю. Напиши, пожалуйста, с чем хочешь разобраться сейчас.",
    "С прошлого разговора прошло больше суток, поэтому прежний контекст я не сохраняю. Напишите, пожалуйста, с чем хотите разобраться сейчас.",
  );
}

export function composeDeferredRequestAnswer(
  deferredRequest: string,
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    `Твой запрос я сохранил: «${deferredRequest}».`,
    `Ваш запрос я сохранил: «${deferredRequest}».`,
  );
}

/**
 * What a rejected capture has to report on: whether an earlier remainder is
 * already waiting, or the fragment stood alone.
 */
export type DeferredCapacityNoticeScope = "ALONGSIDE_STORED" | "STANDALONE";

/**
 * Bounded, non-technical explanation for a remainder that could not be
 * preserved (A19). It names no internal limit, no queue and no state, and it
 * never claims the new text was saved: an already acknowledged request stays
 * intact and the newest fragment is asked for again.
 */
export function composeDeferredCapacityRejectedAnswer(
  scope: DeferredCapacityNoticeScope,
  profile: PackageAProfile,
): string {
  if (scope === "STANDALONE") {
    return modePick(
      profile,
      "Этот запрос слишком длинный, чтобы я мог сохранить его целиком. Пришли его, пожалуйста, короче — и я сразу за него возьмусь.",
      "Этот запрос слишком длинный, чтобы я мог сохранить его целиком. Пришлите его, пожалуйста, короче — и я сразу за него возьмусь.",
    );
  }

  return modePick(
    profile,
    "Предыдущий запрос у меня сохранён. Этот дополнительный фрагмент слишком длинный, чтобы сохранить его вместе с ним — пришли его ещё раз после того, как разберём первый.",
    "Предыдущий запрос у меня сохранён. Этот дополнительный фрагмент слишком длинный, чтобы сохранить его вместе с ним — пришлите его ещё раз после того, как разберём первый.",
  );
}

export type RestatementKind = "REPEAT" | "REPHRASE" | "SIMPLIFY";

/**
 * Sentences that carry an explicit limitation or factual ceiling. Cyrillic
 * letter lookarounds are used instead of \b, which is ASCII-only in JavaScript
 * and therefore never matches between Cyrillic characters.
 */
const LIMITATION_MARKERS =
  /(?<![а-яё])(?:не могу|не является|не подтвержд[а-яё]*|не вижу|только|лишь|не гарантир[а-яё]*|ограничен[а-яё]*|не относится|вне функции|не содержит|нельзя|без натяжки)(?![а-яё])/iu;

/** Navigator self-framing sentences, i.e. meta rather than substance. */
const SELF_FRAMING_MARKERS =
  /^(?:навигатор(?![а-яё])|я показываю|цитаты|если вопрос|этот вопрос|для общего поиска)/iu;

function toSentences(content: string): string[] {
  return content
    .split(/(?<=[.!?…])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Deterministic restatement (A20).
 *
 * These transforms only ever remove or re-frame the previously returned public
 * content: no new factual claim is ever produced, no authority is consulted, no
 * routing decision is taken and no navigation state is changed. REPHRASE and
 * SIMPLIFY keep every sentence that carries an explicit limitation, so a
 * factual ceiling is never compressed away.
 */
export function restateAssistantContent(
  content: string,
  kind: RestatementKind,
): string {
  const normalized = content.replace(/[ \t]+/gu, " ").trim();

  if (kind === "REPEAT") {
    return normalized;
  }

  const sentences = toSentences(normalized);
  if (sentences.length <= 1) {
    return normalized;
  }

  if (kind === "REPHRASE") {
    const substantive = sentences.filter(
      (sentence) => !SELF_FRAMING_MARKERS.test(sentence),
    );

    if (substantive.length === 0 || substantive.length === sentences.length) {
      return normalized;
    }

    return ["Скажу то же самое, но без лишних пояснений.", ...substantive].join(
      "\n\n",
    );
  }

  const kept = sentences.filter(
    (sentence, index) => index === 0 || LIMITATION_MARKERS.test(sentence),
  );

  return kept.join(" ");
}

type CourseFollowUpAct = Extract<
  ConversationActDecision,
  { state: "COURSE_FOLLOW_UP" }
>;

/* ---------------------------------------------------------------------------
 * Package B — repair, handoff, execution and technical-error responses.
 *
 * The same discipline as Package A applies: these are control-lane answers
 * built from structured state and canonical entities. None of them re-routes,
 * re-selects a course, introduces a factual or commercial claim, or exposes an
 * internal route, state, provider, or error label.
 * ------------------------------------------------------------------------ */

const REPAIR_PRIOR_ANSWER_UNAVAILABLE_HEAD =
  "Пока мне нечего объяснять заново: в этом разговоре я ещё ничего не отвечал.";

function priorCourseTitle(prior: LastAssistantAction): string | null {
  if (prior.courseId === null) return null;

  return getAcademyCourse(prior.courseId)?.title ?? null;
}

/**
 * "ответь нормально" (A05): a bounded re-explanation of the prior public
 * answer. It reuses the recorded content and removes framing rather than
 * adding new claims, so no factual authority is created.
 */
export function composeRepairRestateAnswer(
  prior: LastAssistantAction,
  profile: PackageAProfile,
): string {
  return [
    "Хорошо, скажу то же самое, но по делу.",
    restateAssistantContent(prior.content, "REPHRASE"),
    modePick(
      profile,
      "Если и так непонятно — напиши, что именно смущает, и я объясню иначе.",
      "Если и так непонятно — напишите, что именно смущает, и я объясню иначе.",
    ),
  ].join("\n\n");
}

/**
 * "что ты имел в виду?" (A05): clarifies the prior assistant statement from its
 * recorded action and content — not the user's business intent.
 */
export function composeRepairClarifyAnswer(
  prior: LastAssistantAction,
  profile: PackageAProfile,
): string {
  const courseTitle = priorCourseTitle(prior);

  return [
    "Поясню, что я имел в виду.",
    ...(courseTitle !== null
      ? [`Мой прошлый ответ относился к курсу «${courseTitle}».`]
      : []),
    restateAssistantContent(prior.content, "REPHRASE"),
    modePick(
      profile,
      "Если ты спрашивал о чём-то другом, напиши прямо — я отвечу по существу.",
      "Если вы спрашивали о чём-то другом, напишите прямо — я отвечу по существу.",
    ),
  ].join("\n\n");
}

/**
 * "ты сам сказал, что..." (A05): a challenge is answered against the record.
 *
 * The recorded answer speaks for itself: the response restates what was
 * actually returned and adds no new factual claim, so it neither invents
 * agreement nor argues with the user about what was said.
 */
export function composeRepairChallengeAnswer(
  prior: LastAssistantAction,
  profile: PackageAProfile,
): string {
  const courseTitle = priorCourseTitle(prior);

  return [
    modePick(
      profile,
      "Давай сверимся с тем, что было в моём предыдущем ответе.",
      "Давайте сверимся с тем, что было в моём предыдущем ответе.",
    ),
    ...(courseTitle !== null
      ? [`В нём речь шла о курсе «${courseTitle}».`]
      : []),
    restateAssistantContent(prior.content, "REPHRASE"),
    modePick(
      profile,
      "Новых утверждений я к этому не добавлю: всё, что могу подтвердить, уже сказано выше. Если расхождение осталось, скажи, в каком именно месте, — и я разберу именно его.",
      "Новых утверждений я к этому не добавлю: всё, что могу подтвердить, уже сказано выше. Если расхождение осталось, напишите, в каком именно месте, — и я разберу именно его.",
    ),
  ].join("\n\n");
}

/**
 * Repair with nothing recorded to repair (A05). The honest answer says so and
 * offers the bounded next step instead of inventing a plausible prior reply.
 */
export function composeRepairUnavailableAnswer(
  profile: PackageAProfile,
): string {
  return [
    REPAIR_PRIOR_ANSWER_UNAVAILABLE_HEAD,
    modePick(
      profile,
      "Опиши, пожалуйста, что нужно, — и я отвечу. Если удобнее поговорить с человеком, я подготовлю краткую сводку и дам контакты для связи.",
      "Опишите, пожалуйста, что нужно, — и я отвечу. Если удобнее поговорить с человеком, я подготовлю краткую сводку и дам контакты для связи.",
    ),
  ].join("\n\n");
}

/** The canonical human contact path, read-only from the contact authority. */
function canonicalContactPath(): string {
  return composeAcademyContactAnswer("LIVE").message;
}

/**
 * The Navigator can prepare a handoff and give the canonical contact path. It
 * cannot notify anyone, so the wording says exactly that (A23).
 */
export function composeHandoffOfferedAnswer(
  profile: PackageAProfile,
  reason: HandoffReason,
): string {
  return [
    handoffOfferClause(reason),
    modePick(
      profile,
      "Если хочешь, подготовлю краткую сводку по нашему разговору, чтобы не пришлось пересказывать всё заново. Напиши «да» — и я её соберу. Или продолжим здесь: я никуда не пропадаю.",
      "Если хотите, подготовлю краткую сводку по нашему разговору, чтобы не пришлось пересказывать всё заново. Напишите «да» — и я её соберу. Или продолжим здесь: я никуда не пропадаю.",
    ),
    "Связаться с человеком можно так:",
    canonicalContactPath(),
  ].join("\n\n");
}

/**
 * A READY handoff (A23/A24): the prepared bounded summary plus the canonical
 * contact path. It never claims that the summary was sent or that a human was
 * notified, because no such transport exists.
 */
export function composeHandoffReadyAnswer(
  contextText: string,
): string {
  return [
    "Я подготовил краткую сводку по нашему разговору. Передать её человеку можно самому, чтобы не пересказывать всё заново:",
    contextText,
    "Связаться можно так:",
    canonicalContactPath(),
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/** A replay of a completed request identity (A22): nothing is executed twice. */
export function composeDuplicateRequestAnswer(
  profile: PackageAProfile,
): string {
  return modePick(
    profile,
    "Это сообщение я уже обработал, поэтому второй раз выполнять его не буду. Напиши, пожалуйста, следующий вопрос.",
    "Это сообщение я уже обработал, поэтому второй раз выполнять его не буду. Напишите, пожалуйста, следующий вопрос.",
  );
}

/**
 * Public technical-failure response (A21).
 *
 * It states that the failure was technical, makes clear that the user does not
 * need to reformulate because of it, and preserves the conversation for retry.
 * It names no provider, stage, route, error class, exception, or stack frame.
 */
export function composeTechnicalErrorAnswer(
  profile: PackageAProfile,
  retryable: boolean,
): string {
  if (retryable) {
    return modePick(
      profile,
      "Извини, на моей стороне произошёл технический сбой — к твоему запросу это отношения не имеет. Переписывать или формулировать заново ничего не нужно: попробуй, пожалуйста, отправить сообщение ещё раз.",
      "Извините, на моей стороне произошёл технический сбой — к вашему запросу это отношения не имеет. Переписывать или формулировать заново ничего не нужно: попробуйте, пожалуйста, отправить сообщение ещё раз.",
    );
  }

  return modePick(
    profile,
    "Извини, у меня сейчас техническая проблема, из-за которой я не могу ответить. Дело не в твоём запросе — переформулировать его не нужно. Попробуй, пожалуйста, чуть позже.",
    "Извините, у меня сейчас техническая проблема, из-за которой я не могу ответить. Дело не в вашем запросе — переформулировать его не нужно. Попробуйте, пожалуйста, чуть позже.",
  );
}
export type ComposeCourseFollowUpOptions = DeepSeekClientOptions & {
  callText?: typeof callDeepSeekText;
  callJson?: typeof callDeepSeekJson;
  courseEvidence?: readonly ResolvedCourseEvidence[];
  evidenceSelection?: CourseEvidenceSelection;
  onOutcome?: (outcome: CourseFollowUpOutcome) => void;
  profile?: ConversationProfile;
  /**
   * Bounded hybrid grounding guardrail trace. The composer reports which of the
   * nine bounded outcomes the turn took; the caller owns the requestId and the
   * log line, so no answer text or evidence ever leaves this function.
   */
  onGroundingEvent?: (details: NavigatorGroundingDetails) => void;
};

export type CourseFollowUpOutcome = {
  answerOrigin: "CATALOG_AUTHORITY" | "FACTUAL_CEILING" | "RAG_EVIDENCE";
  fallback: "NONE" | "CATALOG_FOLLOW_UP" | "FACTUAL_CEILING";
};

export function composeNavigatorMetaAnswer(): string {
  return "Я Навигатор Академии структурной типологии. Помогу выбрать курс, расскажу о программе, сроках и оплате и подскажу, как записаться.";
}

export function composeNavigatorOutOfScopeAnswer(profile?: PackageAProfile): string {
  return modePick(profile,
    "Это уже вне моей темы — я помогаю с курсами Академии: подобрать программу, рассказать о сроках и оплате, подсказать, как записаться. Спроси, например, с чего начать или про конкретный курс.",
    "Это уже вне моей темы — я помогаю с курсами Академии: подобрать программу, рассказать о сроках и оплате, подсказать, как записаться. Спросите, например, с чего начать или про конкретный курс.");
}

export function composeStableNoMatchAnswer(): string {
  return "Пока я не вижу подходящего курса под эту задачу. Если расскажете о ней подробнее, попробую помочь с выбором.";
}

export function composePaymentAmbiguityAnswer(
  profile?: PackageAProfile,
): string {
  return modePick(
    profile,
    `Уточни, пожалуйста, какой курс хочешь оплатить — и я пришлю ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}.`,
    `Уточните, пожалуйста, какой курс хотите оплатить — и я пришлю ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}.`,
  );
}

export function composePaymentCourseChangeConfirmationAnswer(
  currentTitle: string,
  requestedTitle: string,
  profile?: PackageAProfile,
): string {
  // Both second-person forms in this prompt follow the mode: the statement
  // about what the user asked for, and the request for confirmation.
  const statement = modePick(
    profile,
    `Сейчас выбран курс «${currentTitle}», а оплатить ты просишь курс «${requestedTitle}».`,
    `Сейчас выбран курс «${currentTitle}», а оплатить вы просите курс «${requestedTitle}».`,
  );
  const request = modePick(
    profile,
    "Подтверди, пожалуйста",
    "Подтвердите, пожалуйста",
  );

  return `${statement} ${request}: переключиться на «${requestedTitle}» и открыть оплату?`;
}

export function composePaymentCourseChangeDeclinedAnswer(
  currentTitle: string,
  profile?: PackageAProfile,
): string {
  return modePick(profile,
    `Хорошо, остаёмся на курсе «${currentTitle}». Если понадобится ссылка на бота оплаты — напиши.`,
    `Хорошо, остаёмся на курсе «${currentTitle}». Если понадобится ссылка на бота оплаты — напишите.`);
}

export function composePaymentCourseIdentityRequiredAnswer(
  profile?: PackageAProfile,
): string {
  return modePick(
    profile,
    `Напиши, какой курс хочешь оплатить, — и я дам ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}.`,
    `Напишите, какой курс хотите оплатить, — и я дам ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}.`,
  );
}

/* ---------------------------------------------------------------------------
 * NAVIGATOR-ACT-ROUTER-ALIAS-CORRECTION-1 — controlled course-reference
 * uncertainty (COURSE_REFERENCE_UNRESOLVED). Wording is the CORR4-approved text.
 *   - no catalog title, no course URL and no catalog alias, so the Navigator's
 *     own uncertainty text can never mint literal course authority;
 *   - no technical-failure wording and no "course does not exist" claim;
 *   - the exhausted variant offers three exits and asks nothing.
 * ------------------------------------------------------------------------ */

export function composeFollowUpReferenceClarification(profile?: PackageAProfile): string {
  return modePick(profile, "Уточни, пожалуйста, какой курс ты имеешь в виду — и я отвечу по нему.", "Уточните, пожалуйста, какой курс вы имеете в виду — и я отвечу по нему.");
}

export function composeContentReferenceClarification(profile?: PackageAProfile): string {
  return modePick(profile, "Чтобы ответить точнее, напиши название курса или тему — например, уровни сознания, структурная типология, Маслоу, нормативная ситуация или игра и творчество.", "Чтобы ответить точнее, напишите название курса или тему — например, уровни сознания, структурная типология, Маслоу, нормативная ситуация или игра и творчество.");
}

export function composeReferenceClarificationExhausted(): string {
  return "Я всё ещё не уверен, о каком курсе речь. Напишите название — или начнём с курса «Различные уровни сознания», с него обычно входят.";
}

const COURSE_REFERENCE_CLARIFICATION_TEXTS: ReadonlySet<string> = new Set(
  (["TY", "VY"] as const).flatMap((addressMode) => {
    const profile: ConversationProfile = {
      displayName: null,
      addressMode,
      nameDeclined: false,
      pendingUserRequest: null,
    };
    return [
      composeFollowUpReferenceClarification(profile),
      composeContentReferenceClarification(profile),
    ];
  }),
);

/**
 * True for an assistant text that is one of the course-reference
 * clarifications (not the exhausted variant). The bounded exit counts these
 * in the relayed history.
 */
export function isCourseReferenceClarificationText(content: string): boolean {
  return COURSE_REFERENCE_CLARIFICATION_TEXTS.has(content);
}

export function composePaymentUnavailableAnswer(courseTitle: string, profile?: PackageAProfile): string {
  return `Ссылку на оплату курса «${courseTitle}» сейчас не могу открыть. ${modePick(profile, "Напиши", "Напишите")}, пожалуйста, менеджеру Алексею Лебедеву: https://t.me/LebedevOo — он поможет закончить запись.`;
}

/**
 * PREVIEW-LIVE-DEEPSEEK-VERIFICATION-1.MAJOR-REMEDIATION-1 (V-MAJ-02) — the
 * deterministic lead of an explicit enrollment/payment request that the payment
 * policy did not qualify for a payment link. It states the Navigator's
 * transactional limitation (nothing is enrolled, paid or booked), the dated
 * authoritative price of the uniquely identified course, the current Owner commercial
 * addendum as it applies to that course, and that no other
 * amount, discount size, eligibility or special condition is confirmed. It
 * never names a payment destination; the caller appends the contact-policy
 * handoff.
 */
export function composePaymentIntentBoundaryAnswer(courseId: string | null, profile?: PackageAProfile): string {
  const course = courseId === null ? null : getAcademyCourse(courseId);
  const price = course === null ? null : formatAuthoritativeCoursePrice(course.id as Parameters<typeof formatAuthoritativeCoursePrice>[0]);
  const payment = courseId !== null && courseId in ACADEMY_PAYMENT_POLICY.courses
    ? ACADEMY_PAYMENT_POLICY.courses[courseId as PaymentCourseId]
    : null;
  const next = payment === null
    ? modePick(profile, `Напиши, какой курс имеешь в виду, — я пришлю ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}, где заявку принимает Тихон, AI-секретарь Академии.`, `Напишите, какой курс имеете в виду, — я пришлю ссылку на бота ${ACADEMY_PAYMENT_POLICY.botHandle}, где заявку принимает Тихон, AI-секретарь Академии.`)
    : `Заявку принимает Тихон — AI-секретарь Академии в Telegram-боте ${ACADEMY_PAYMENT_POLICY.botHandle}: ${payment.paymentUrl}.`;
  return ["Оплату в этом чате принять нельзя.", price === null || course === null ? "" : `Курс «${course.title}»: ${price}.`, next].filter(Boolean).join("\n\n");
}

export function composeAcademyOverviewAnswer(): string {
  return "Академия структурной типологии — это учебные программы Николая Петяева по структурной типологии личности. Есть короткий входной курс «Различные уровни сознания» и флагманский курс «Структурная типология»; отдельно идут тематические курсы «Пирамида потребностей Маслоу», «Нормативная ситуация» и «Игра и творчество в жизни взрослого». Могу подсказать, с чего начать, или ответить про программу, сроки и оплату.";
}

export function composePsychologyBoundaryAnswer(): string {
  return "Это не психологическая консультация и не терапия. Академия даёт учебные курсы по структурной типологии и смежным темам. Если вы подбираете обучение, я помогу с выбором курса, программой и записью.";
}

/**
 * Public statement of the substantive limitation for a catalog course that is
 * listed but not recommendable (A31).
 *
 * The catalog's own `routingBlockReason` is an internal note: it explains the
 * Navigator's routing to the team rather than describing the course to the
 * user. The public renderer therefore states the same limitation in ordinary
 * user-facing Russian instead of printing that note. The catalog authority is
 * unchanged and the fact is not softened — the course is listed in the current
 * catalog, and there is no public page with a sufficient description for it.
 */
const LISTED_COURSE_LIMITATION =
  "публичной страницы с достаточным описанием пока нет";

export function composeCatalogListAnswer(): string {
  return ["Сейчас в Академии такие курсы:", ...ACADEMY_COURSES.filter((course) => course.status === "ROUTABLE").map((course) => `• «${course.title}» — ${formatMeetingCount(course.meetings).replace(" встреч", " онлайн-встреч")} по 2 часа в Zoom${course.id === "structural-typology" ? ", раз в неделю по воскресеньям" : ""}, записи остаются у вас.`), "Если нужно, подскажу, с какого начать."].join("\n");
}

function metadataCourseIds(
  intent: Extract<FactualIntent, { kind: "CURRENT_METADATA" }>,
  selectedCourseId: string | null,
): string[] {
  if (intent.scope === "ALL") return ACADEMY_COURSES.map((course) => course.id);
  if (intent.courseIds.length > 0) return intent.courseIds;
  return selectedCourseId === null ? [] : [selectedCourseId];
}

export function composeCurrentMetadataAnswer(
  intent: Extract<FactualIntent, { kind: "CURRENT_METADATA" }>,
  selectedCourseId: string | null,
  profile?: PackageAProfile,
): string {
  const courseIds = metadataCourseIds(intent, selectedCourseId);
  if (courseIds.length === 0 && intent.fields.includes("PRICE")) {
    return modePick(
      profile,
      "Уточни, пожалуйста, название курса. Без выбранного или названного курса я не могу определить, о какой цене идёт речь.",
      "Уточните, пожалуйста, название курса. Без выбранного или названного курса я не могу определить, о какой цене идёт речь.",
    );
  }

  const lines: string[] = [];
  if (intent.fields.includes("PRICE")) {
    for (const courseId of courseIds) {
      const course = getAcademyCourse(courseId);
      if (!course) continue;
      const price = formatAuthoritativeCoursePrice(courseId as Parameters<typeof formatAuthoritativeCoursePrice>[0]);
      lines.push(
        price !== null
          ? `• «${course.title}»: ${price}.`
          : `• «${course.title}»: стоимость можно уточнить у менеджера.`,
      );
    }
  }

  if (intent.fields.some((field) => field !== "PRICE")) {
    const courseId = courseIds.length === 1 ? courseIds[0] : null;
    const course = courseId === null ? null : getAcademyCourse(courseId);
    const payment = courseId !== null && courseId in ACADEMY_PAYMENT_POLICY.courses
      ? ACADEMY_PAYMENT_POLICY.courses[courseId as PaymentCourseId]
      : null;
    lines.push(course !== null && payment !== null
      ? `Даты курса «${course.title}» можно уточнить и оставить предварительную запись у Тихона — AI-секретаря Академии: ${payment.paymentUrl}.`
      : modePick(profile,
          `Уточни название курса — помогу узнать даты. Предварительную запись принимает Тихон — AI-секретарь Академии: ${ACADEMY_PAYMENT_POLICY.generalUrl}.`,
          `Уточните название курса — помогу узнать даты. Предварительную запись принимает Тихон — AI-секретарь Академии: ${ACADEMY_PAYMENT_POLICY.generalUrl}.`));
  }

  return [
    ...lines,
  ].join("\n");
}

function courseComparisonBlock(course: AcademyCourse, profile?: PackageAProfile): string {
  const outcomes = getPublicCourseOutcomes(course);
  if (course.status !== "ROUTABLE") return `«${course.title}»: ${LISTED_COURSE_LIMITATION}.`;
  return [
    `«${course.title}»`,
    `${formatMeetingCount(course.meetings).replace(" встреч", " онлайн-встреч")} по 2 часа в Zoom${course.id === "structural-typology" ? ", раз в неделю по воскресеньям" : ""}, записи остаются ${modePick(profile, "у тебя", "у вас")}.`,
    outcomes.length > 0 ? `Курс помогает ${outcomes.join("; ")}.` : "",
    course.url === null ? "" : `Подробнее: ${course.url}.`,
  ].filter(Boolean).join("\n");
}

/* ---------------------------------------------------------------------------
 * NAVIGATOR-COURSE-IDENTITY-COMPARISON-CORR-1 — same-course equivalence.
 *
 * A validated COURSE_COMPARISON may carry one known course plus the unknown
 * flag when the user in fact named that one course twice. The identity is
 * confirmed only when the latest effective user message is exactly the bounded
 * construction «<A> и <B> — это же одно и то же» (em dash or ASCII hyphen) and
 * EACH operand is proved, on its own, to be a complete name of the proposed
 * course: its exact catalog title, or a governed alias span with no residue.
 * Whole-message resolver output is supporting evidence only, never the proof,
 * so a known name beside a foreign program, or inside a longer foreign title,
 * keeps the unknown-name answer. No binding, retrieval or commercial effect.
 * ------------------------------------------------------------------------ */

const SAME_COURSE_EQUIVALENCE =
  /^\s*(\S.*?)\s+[—-]\s+это\s+же\s+одно\s+и\s+то\s+же\s*$/iu;

const EQUIVALENCE_OPERAND_WORD = /^[а-яёa-z]+$/iu;

/** Longest inflectional ending accepted after a governed alias stem. */
const MAX_ALIAS_ENDING_LETTERS = 3;

export type CourseOperandAuthority = "CATALOG_TITLE" | "GOVERNED_ALIAS_SPAN";

export type SameCourseEquivalence = {
  courseId: string;
  operands: readonly [
    { text: string; authority: CourseOperandAuthority },
    { text: string; authority: CourseOperandAuthority },
  ];
};

function namesCourse(text: string, courseId: string): boolean {
  return resolveCourseReferences(text).courseIds.some((id) => id === courseId);
}

/**
 * The complete operand is a name of the course: either exactly its catalog
 * title, or letters-only words that the governed resolver maps to this one
 * course with nothing left over — every word is required for the match, no
 * word carries a glued foreign prefix, and only a short ending follows the
 * matched stem. Anything else is not proved.
 */
export function proveCourseOperandIdentity(
  operand: string,
  course: AcademyCourse,
): CourseOperandAuthority | null {
  const normalized = operand.trim().replace(/\s+/gu, " ");
  if (normalized.length === 0) return null;
  if ([course.title, ...getHistoricalCourseTitles(course.id)].some(
    (title) => normalized.toLowerCase() === title.toLowerCase(),
  )) {
    return "CATALOG_TITLE";
  }

  const words = normalized.split(" ");
  if (!words.every((word) => EQUIVALENCE_OPERAND_WORD.test(word))) return null;
  const resolution = resolveCourseReferences(normalized);
  if (resolution.kind !== "ONE" || resolution.courseIds[0] !== course.id) {
    return null;
  }

  const withWord = (index: number, replacement: string): string =>
    words
      .map((word, at) => (at === index ? replacement : word))
      .filter((word) => word.length > 0)
      .join(" ");

  for (const [index, word] of words.entries()) {
    if (namesCourse(withWord(index, ""), course.id)) return null;
    if (namesCourse(withWord(index, word.slice(1)), course.id)) return null;
    let stem = word.length;
    while (stem > 1 && namesCourse(withWord(index, word.slice(0, stem - 1)), course.id)) {
      stem -= 1;
    }
    if (word.length - stem > MAX_ALIAS_ENDING_LETTERS) return null;
  }
  return "GOVERNED_ALIAS_SPAN";
}

export function proveSameCourseEquivalence(
  intent: Extract<FactualIntent, { kind: "COURSE_COMPARISON" }>,
  latestUserMessage: string,
): SameCourseEquivalence | null {
  if (!intent.hasUnknownCourse || intent.courseIds.length !== 1) return null;
  const course = getAcademyCourse(intent.courseIds[0]);
  if (course === null) return null;

  const construction = SAME_COURSE_EQUIVALENCE.exec(latestUserMessage);
  if (construction === null) return null;
  const words = construction[1].split(/\s+/u);
  const conjunctions = words.flatMap((word, index) =>
    word.toLowerCase() === "и" ? [index] : [],
  );
  if (conjunctions.length !== 1) return null;
  const at = conjunctions[0];
  const first = words.slice(0, at).join(" ");
  const second = words.slice(at + 1).join(" ");

  const firstAuthority = proveCourseOperandIdentity(first, course);
  const secondAuthority = proveCourseOperandIdentity(second, course);
  if (firstAuthority === null || secondAuthority === null) return null;

  const whole = resolveCourseReferences(latestUserMessage);
  if (whole.kind !== "ONE" || whole.courseIds[0] !== course.id) return null;

  return {
    courseId: course.id,
    operands: [
      { text: first, authority: firstAuthority },
      { text: second, authority: secondAuthority },
    ],
  };
}

function composeSameCourseIdentityAnswer(
  equivalence: SameCourseEquivalence,
): string {
  const course = getAcademyCourse(equivalence.courseId) as AcademyCourse;
  const [first, second] = equivalence.operands;
  return `Да, «${first.text}» и «${second.text}» обозначают один и тот же курс Академии: «${course.title}».`;
}

export function composeCourseComparisonAnswer(
  intent: Extract<FactualIntent, { kind: "COURSE_COMPARISON" }>,
  profile?: PackageAProfile,
  latestUserMessage?: string,
): string {
  if (intent.hasUnknownCourse || intent.courseIds.length !== 2) {
    const equivalence =
      latestUserMessage === undefined
        ? null
        : proveSameCourseEquivalence(intent, latestUserMessage);
    if (equivalence !== null) {
      return composeSameCourseIdentityAnswer(equivalence);
    }
    return modePick(
      profile,
      "Не могу выполнить сравнение: один из названных курсов не найден в текущем каталоге Академии. Уточни точное название.",
      "Не могу выполнить сравнение: один из названных курсов не найден в текущем каталоге Академии. Уточните точное название.",
    );
  }
  const courses = intent.courseIds.map(getAcademyCourse);
  if (courses.some((course) => course === null)) {
    return "Не могу выполнить сравнение: один из курсов отсутствует в текущем каталоге Академии.";
  }
  return [
    "Вот чем отличаются эти курсы:",
    ...courses.map((course) => courseComparisonBlock(course as AcademyCourse, profile)),
    ...(intent.courseIds.includes("levels-of-consciousness") && intent.courseIds.includes("structural-typology")
      ? ["«Различные уровни сознания» — короткая первая ступень, а «Структурная типология» — основная и более объёмная программа."]
      : []),
  ].join("\n\n");
}

export function composeFactualAnswer(
  intents: readonly FactualIntent[],
  selectedCourseId: string | null,
  profile?: PackageAProfile,
  latestUserMessage?: string,
): string {
  return intents.map((intent) => {
    switch (intent.kind) {
      case "ACADEMY_OVERVIEW":
        return composeAcademyOverviewAnswer();
      case "CATALOG_LIST":
        return composeCatalogListAnswer();
      case "PSYCHOLOGY_BOUNDARY":
        return composePsychologyBoundaryAnswer();
      case "CURRENT_METADATA":
        return composeCurrentMetadataAnswer(intent, selectedCourseId, profile);
      case "COURSE_COMPARISON":
        return composeCourseComparisonAnswer(intent, profile, latestUserMessage);
    }
  }).join("\n\n");
}

function sourceProvenance(source: ResolvedCourseEvidence): string {
  const primary =
    typeof source.locator.primary === "object" &&
    source.locator.primary !== null &&
    !Array.isArray(source.locator.primary)
      ? (source.locator.primary as Record<string, unknown>)
      : {};

  const parts: string[] = [];
  if (Number.isInteger(primary.questionNumber)) {
    parts.push(`вопрос ${String(primary.questionNumber)}`);
  }
  if (Number.isInteger(primary.pdfPageStart)) {
    parts.push(`PDF стр. ${String(primary.pdfPageStart)}`);
  }
  if (Number.isInteger(primary.pageStart)) {
    parts.push(`стр. ${String(primary.pageStart)}`);
  }
  if (Number.isInteger(primary.slideStart)) {
    parts.push(`слайд ${String(primary.slideStart)}`);
  }

  return parts.length > 0
    ? `${source.sourceTitle} (${parts.join(", ")})`
    : source.sourceTitle;
}

function selectedEvidence(
  selection: CourseEvidenceSelection | undefined,
  evidence: readonly ResolvedCourseEvidence[] | undefined,
): FollowUpEvidenceExcerpt[] {
  if (!selection || selection.status !== "SUPPORTED" || !evidence) {
    return [];
  }

  const byChunkId = new Map(evidence.map((item) => [item.chunkId, item]));

  return selection.evidence.map((item) => {
    const source = byChunkId.get(item.chunkId);
    if (!source) {
      throw new Error("Selected follow-up evidence chunk is unavailable.");
    }

    return {
      quote: item.quote,
      source: sourceProvenance(source),
    };
  });
}

function coursePublicPayload(
  course: AcademyCourse,
  evidence: readonly FollowUpEvidenceExcerpt[],
) {
  return buildFollowUpAuthorityPayload(course, evidence);
}

/* ---------------------------------------------------------------------------
 * Bounded hybrid grounding guardrail.
 *
 * AUDIT-STABILITY-REPLAY-1 measured the semantic auditor directly: 352 frozen
 * fixed-input trials produced 333 effective PASS, zero STABLE_FAIL, a PASS
 * majority on every item, and 12 of 32 items that flipped at least once. One
 * fresh auditor call is therefore not a trustworthy sole authority for
 * destroying an otherwise valid candidate answer — but it is also not something
 * to loosen. The auditor in `follow-up-grounding.ts` is unchanged: same prompt,
 * same model, same PASS/FAIL contract, same reasonCode enum, same validator.
 *
 * What changes is only what production does with a FAIL: the turn gets exactly
 * ONE controlled repair composition over the SAME evidence, re-audited by the
 * SAME auditor. There is no majority vote, no third cycle and no fail-open
 * path — every terminal branch that is not an explicit PASS ends at the
 * factual ceiling.
 * ------------------------------------------------------------------------- */

type GroundingAuditOutcome =
  | { kind: "VERDICT"; audit: FollowUpGroundingAudit }
  | { kind: "ERROR"; errorName: string };

/**
 * The audit-error containment boundary (§15). A transport failure, a malformed
 * provider body, a parser failure or a validator rejection — including the
 * measured `{"status":"PASS","reasonCode":null}` case the frozen validator
 * correctly rejects — must never become a PASS, an unhandled 500 or a raw
 * exception shown to the user. It becomes an ERROR outcome, and every ERROR
 * outcome ends at the factual ceiling.
 */
async function runGroundingAudit(
  answer: string,
  latestUserMessage: string,
  authority: FollowUpAuthorityPayload,
  options: ComposeCourseFollowUpOptions,
): Promise<GroundingAuditOutcome> {
  try {
    const audit = await auditCourseFollowUpAnswer(
      answer,
      latestUserMessage,
      authority,
      {
        env: options.env,
        fetch: options.fetch,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
        callJson: options.callJson,
      },
    );

    return { kind: "VERDICT", audit };
  } catch (error) {
    return {
      kind: "ERROR",
      errorName: error instanceof Error ? error.name : "UnknownError",
    };
  }
}

/**
 * The single repair instruction. It is deliberately narrow: no new retrieval,
 * no new selector call, no new evidence, no new source, no world knowledge and
 * no course change — the same authority payload, rewritten to drop what the
 * audit rejected.
 */
function groundingRepairInstruction(reasonCode: string): string {
  return `РЕЖИМ ИСПРАВЛЕНИЯ ОБОСНОВАННОСТИ.

Предыдущий вариант ответа отклонён независимым аудитом обоснованности с кодом причины ${reasonCode}. Он передан тебе как rejectedAnswer и НЕ является источником фактов.

Перепиши ответ так, чтобы КАЖДОЕ содержательное утверждение опиралось на переданный authorityPayload. Убери то утверждение или вывод, которое аудит не смог подтвердить переданным материалом.

ЗАПРЕЩЕНО при исправлении:
- вводить новые факты, термины, сравнения, примеры, источники;
- добавлять утверждения о структуре, составе или полноте курса;
- использовать общие знания модели;
- предполагать материал, который не передан в authorityPayload.

СОХРАНИ:
- содержание, которое подтверждается evidence;
- оговорки и ограничения источника;
- прямое указание на то, чего в переданных материалах нет.

Верни только исправленный текст ответа.`;
}

/**
 * CORR3.CONVERSATION-REPAIR-AND-FOLLOWUP-1 (D3) — an explicit request for what
 * the source/course itself says. Source attribution is appropriate here; for an
 * ordinary content question the grounded composer prefers a direct teaching
 * voice instead of repeatedly narrating "курс говорит / заявляет".
 */
const EXPLICIT_SOURCE_ATTRIBUTION_PATTERN =
  /(?:что\s+(?:именно\s+)?(?:говор(?:ит|ится)|сказано|написано|указано|пишут|пишется)\s+(?:в\s+)?(?:материал|курс|источник|тексте|занят)|что\s+(?:курс|материалы?|источник|автор)\s+(?:говор|заявл|утвержд|пиш)|как\s+(?:это\s+)?(?:описан|сформулирован|подан|назван)[оаы]?\s+(?:в\s+)?(?:материал|курс)|(?:покажи|приведи|дай|процитируй|цитир)\w*\s+(?:мне\s+)?(?:цитат|источник|выдержк|фрагмент|дослов)|на\s+ч[её]м\s+(?:это\s+)?основан|дослов(?:но|ная\s+цитата)|прям(?:ая|ую)\s+цитат)/iu;

export function isExplicitSourceAttributionRequest(query: string): boolean {
  return EXPLICIT_SOURCE_ATTRIBUTION_PATTERN.test(query);
}

export async function composeCourseFollowUpAnswer(
  messages: readonly ConversationMessage[],
  act: CourseFollowUpAct,
  options: ComposeCourseFollowUpOptions = {},
): Promise<string> {
  const course = getAcademyCourse(act.courseId);
  if (!course || course.status !== "ROUTABLE") {
    throw new Error("Follow-up course is unavailable.");
  }

  const evidence = selectedEvidence(
    options.evidenceSelection,
    options.courseEvidence,
  );
  const latestUserMessage = messages.at(-1)?.content ?? "";

  if (
    options.evidenceSelection?.status !== "SUPPORTED" ||
    evidence.length === 0
  ) {
    if (isCatalogAnswerableFollowUp(latestUserMessage)) {
      options.onOutcome?.({
        answerOrigin: "CATALOG_AUTHORITY",
        fallback: "CATALOG_FOLLOW_UP",
      });
      return composeCatalogFollowUpAnswer(
        course,
        latestUserMessage,
      );
    }

    // A structural failure is a hard failure: there is nothing to repair,
    // because there is no authority to repair against. No composition runs and
    // no repair is attempted.
    options.onGroundingEvent?.({
      stage: "FACTUAL_CEILING_STRUCTURAL",
      courseId: act.courseId,
      reasonCode: null,
      errorName: null,
      selectedEvidenceCount: evidence.length,
      repairAttempted: false,
    });
    options.onOutcome?.({
      answerOrigin: "FACTUAL_CEILING",
      fallback: "FACTUAL_CEILING",
    });
    return composeCourseFactualCeilingAnswer(course.title);
  }

  const callText = options.callText ?? callDeepSeekText;
  const authority = coursePublicPayload(course, evidence);
  const userContext = messages
    .filter((message) => message.role === "user")
    .map((message) => message.content);

  // CORR3.CONVERSATION-REPAIR-AND-FOLLOWUP-1 (D3) — voice selection. An ordinary
  // grounded content question is answered in a direct teaching voice; source
  // attribution is reserved for an explicit source request (or evidenceRequested).
  const preferDirectVoice =
    !act.evidenceRequested &&
    !isExplicitSourceAttributionRequest(latestUserMessage);

  const voiceInstruction = preferDirectVoice
    ? `ГОЛОС ОТВЕТА — по умолчанию прямой обучающий:
- объясняй понятие напрямую («S–O активность — это ...»), а не через рамку внешнего пересказа;
- НЕ обрамляй обычный содержательный ответ повторяющейся атрибуцией «курс говорит», «курс заявляет», «курс также заявляет», «в материалах курса это описывается/поясняется как ...»;
- атрибуцию к источнику оставляй только там, где она несёт смысл: спор или противоречие в evidence, обозначение неопределённости, утверждение, специфичное именно для источника, или фактический потолок;
- содержательная граница авторитета при этом НЕ меняется: по-прежнему отвечай строго из evidence и полей course, без общих знаний.`
    : `ГОЛОС ОТВЕТА — пользователь спрашивает про источник:
- пользователь прямо просит показать или назвать, что именно сказано в материалах курса, поэтому атрибуция к источнику здесь уместна и ожидаема;
- всё равно отвечай строго из переданного evidence и полей course, без общих знаний.`;

  const composerSystemPrompt = `Ты — публичный Навигатор Академии структурной типологии.

Ответь ТОЛЬКО на последнюю реплику пользователя как на follow-up по уже обсуждаемому курсу.
Не выбирай курс заново и не повторяй полный recommendation template.

КРИТИЧЕСКАЯ ГРАНИЦА АВТОРИТЕТА:
- используй только authorityPayload;
- НЕ используй общие знания модели;
- НЕ используй предыдущие ответы assistant как фактический источник;
- предыдущие сообщения assistant намеренно не передаются как authority;
- научная/эмпирическая оценка допустима только если прямо подтверждена evidence, и тогда формулируй её как утверждение подключённого материала курса, а не как внешний научный консенсус;
- не придумывай формат курса, упражнения, психологическую безопасность, эффективность, поддержку, преподавателей, контакты или гарантии;
- если делаешь практический вывод, явно обозначь его словами "из этого следует", "это может означать" или аналогично и не добавляй новых фактов.

ЗАПРЕЩЁННЫЕ ПАТТЕРНЫ ВЫХОДА ЗА ГРАНИЦУ АВТОРИТЕТА:
- НЕ строй отрицательные сравнения вида "это X, а не Y", если Y отсутствует в evidence — не привноси из общих знаний то, чем понятие НЕ является;
- НЕ делай утверждений о структуре, составе или полноте материалов курса ("это отдельный слой курса", "подтверждается тремя местами", "в другом занятии") — ты не знаешь структуру курса за пределами переданного evidence;
- НЕ вводи терминологию или категории, которых нет в evidence, для организации ответа — используй только ту лексику, которая присутствует в переданных цитатах и полях course;
- НЕ делай педагогических рекомендаций, предложений к действию или мета-комментариев, не подтверждённых evidence ("можно разобрать на примере", "стоит обратить внимание");
- НЕ утверждай количество источников, подтверждений или мест в материалах.

ОБЯЗАТЕЛЬНЫЕ ПРАВИЛА ФОРМУЛИРОВКИ:
- отвечай строго из переданного evidence и полей course;
- сохраняй контринтуитивные утверждения источника в точности — не смягчай и не переформулируй;
- сохраняй оговорки и ограничения, присутствующие в evidence;
- если evidence не поддерживает запрошенное утверждение — скажи это прямо, а не заполняй из общих знаний;
- чётко отличай прямые утверждения источника от своих выводов.
- если пользователь спрашивает, разбирается ли тема на уже рекомендованном курсе, отвечай прямо по теме из полей course и evidence и НЕ пиши, что связь курса с бытовым примером пользователя из предыдущей реплики «не подтверждается» только потому, что этого частного примера нет дословно в программе;
- в вопросах о стадиях развития детского интеллекта не определяй стадию конкретного ребёнка по одному эпизоду и прямо обозначь эту границу: по одному эпизоду стадию развития ребёнка не определяют.

${voiceInstruction}

${addressStyleInstruction(options.profile)}

Если evidenceRequested=false, не показывай пользователю сырые цитаты, названия внутренних документов, страницы и provenance.
Если evidenceRequested=true, список точных цитат и provenance будет добавлен системой после твоего ответа.
Не раскрывай внутренние формулы, служебные labels или технические обозначения, если пользователь сам прямо о них не спрашивает.
Пиши по-русски, коротко и по существу.`;

  const composerUserPayload = JSON.stringify(
    {
      latestUserMessage,
      userContext,
      evidenceRequested: act.evidenceRequested,
      authorityPayload: authority,
    },
    null,
    2,
  );

  const answer = await callText(
    [
      { role: "system", content: composerSystemPrompt },
      { role: "user", content: composerUserPayload },
    ],
    options,
  );

  const deliver = (delivered: string): string => {
    options.onOutcome?.({
      answerOrigin: "RAG_EVIDENCE",
      fallback: "NONE",
    });

    if (!act.evidenceRequested) {
      return delivered;
    }

    return [
      delivered,
      "Основание в подключённых материалах:",
      ...evidence.map(
        (item) => `• «${item.quote}» — ${item.source}`,
      ),
    ].join("\n\n");
  };

  // The rejected candidate is never returned to the user on any failing branch:
  // it is only ever an input to the single repair composition.
  const factualCeiling = (
    stage: "FACTUAL_CEILING_AUDIT",
    reasonCode: NavigatorGroundingDetails["reasonCode"],
    errorName: string | null,
    repairAttempted: boolean,
  ): string => {
    options.onGroundingEvent?.({
      stage,
      courseId: act.courseId,
      reasonCode,
      errorName,
      selectedEvidenceCount: evidence.length,
      repairAttempted,
    });
    options.onOutcome?.({
      answerOrigin: "FACTUAL_CEILING",
      fallback: "FACTUAL_CEILING",
    });
    return composeCourseFactualCeilingAnswer(course.title);
  };

  const primary = await runGroundingAudit(
    answer,
    latestUserMessage,
    authority,
    options,
  );

  if (primary.kind === "ERROR") {
    // Malformed or failed audit state is fail-closed and is NOT repaired:
    // there is no valid verdict to repair against.
    options.onGroundingEvent?.({
      stage: "PRIMARY_AUDIT_ERROR",
      courseId: act.courseId,
      reasonCode: null,
      errorName: primary.errorName,
      selectedEvidenceCount: evidence.length,
      repairAttempted: false,
    });
    return factualCeiling("FACTUAL_CEILING_AUDIT", null, primary.errorName, false);
  }

  if (primary.audit.status === "PASS") {
    options.onGroundingEvent?.({
      stage: "PRIMARY_AUDIT_PASS",
      courseId: act.courseId,
      reasonCode: null,
      errorName: null,
      selectedEvidenceCount: evidence.length,
      repairAttempted: false,
    });
    return deliver(answer);
  }

  const primaryReasonCode = primary.audit.reasonCode;
  options.onGroundingEvent?.({
    stage: "PRIMARY_AUDIT_FAIL",
    courseId: act.courseId,
    reasonCode: primaryReasonCode,
    errorName: null,
    selectedEvidenceCount: evidence.length,
    repairAttempted: false,
  });

  // Exactly ONE repair opportunity. Straight-line code, no loop: there is no
  // second repair and no third audit anywhere below this point.
  options.onGroundingEvent?.({
    stage: "REPAIR_ATTEMPTED",
    courseId: act.courseId,
    reasonCode: primaryReasonCode,
    errorName: null,
    selectedEvidenceCount: evidence.length,
    repairAttempted: true,
  });

  let repaired: string;
  try {
    repaired = await callText(
      [
        { role: "system", content: composerSystemPrompt },
        {
          role: "system",
          content: groundingRepairInstruction(primaryReasonCode),
        },
        {
          role: "user",
          content: JSON.stringify(
            {
              latestUserMessage,
              userContext,
              evidenceRequested: act.evidenceRequested,
              // Identical authority: no new retrieval, no new selector call,
              // no new evidence, no new source, no course change.
              authorityPayload: authority,
              rejectedAnswer: answer,
              auditReasonCode: primaryReasonCode,
            },
            null,
            2,
          ),
        },
      ],
      options,
    );
  } catch (error) {
    return factualCeiling(
      "FACTUAL_CEILING_AUDIT",
      primaryReasonCode,
      error instanceof Error ? error.name : "UnknownError",
      true,
    );
  }

  const second = await runGroundingAudit(
    repaired,
    latestUserMessage,
    authority,
    options,
  );

  if (second.kind === "ERROR") {
    options.onGroundingEvent?.({
      stage: "REPAIR_AUDIT_ERROR",
      courseId: act.courseId,
      reasonCode: primaryReasonCode,
      errorName: second.errorName,
      selectedEvidenceCount: evidence.length,
      repairAttempted: true,
    });
    return factualCeiling(
      "FACTUAL_CEILING_AUDIT",
      primaryReasonCode,
      second.errorName,
      true,
    );
  }

  if (second.audit.status !== "PASS") {
    options.onGroundingEvent?.({
      stage: "REPAIR_AUDIT_FAIL",
      courseId: act.courseId,
      reasonCode: second.audit.reasonCode,
      errorName: null,
      selectedEvidenceCount: evidence.length,
      repairAttempted: true,
    });
    return factualCeiling(
      "FACTUAL_CEILING_AUDIT",
      second.audit.reasonCode,
      null,
      true,
    );
  }

  options.onGroundingEvent?.({
    stage: "REPAIR_AUDIT_PASS",
    courseId: act.courseId,
    reasonCode: primaryReasonCode,
    errorName: null,
    selectedEvidenceCount: evidence.length,
    repairAttempted: true,
  });

  return deliver(repaired);
}
