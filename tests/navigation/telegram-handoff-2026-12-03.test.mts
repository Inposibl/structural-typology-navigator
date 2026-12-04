import assert from "node:assert/strict";
import test from "node:test";

import {
  ACADEMY_COURSE_CATALOG_SNAPSHOT_DATE,
  courseTitleAppears,
  getAcademyCourse,
  getRoutingCourseSummaries,
} from "../../src/lib/academy/course-catalog.ts";
import { getPublicCourseOutcomes } from "../../src/lib/academy/public-course-outcomes.ts";
import { resolveCourseReferences } from "../../src/lib/academy/course-reference.ts";
import {
  composeCommercialConditionsAnswer,
  detectServiceRequest,
} from "../../src/lib/navigation/owner-service-lanes.ts";
import { composeCourseFollowUpAnswer } from "../../src/lib/navigation/conversation-response.ts";
import { auditCourseFollowUpAnswer, buildFollowUpAuthorityPayload } from "../../src/lib/navigation/follow-up-grounding.ts";
import type { ResolvedCourseEvidence } from "../../src/lib/knowledge/retrieval/authority-resolver.ts";
import { detectRequestedFamilies } from "../../src/lib/navigation/metadata-field-consistency.ts";
import {
  createInitialConversationState,
  withCourseBinding,
} from "../../src/lib/navigation/conversation-state.ts";
import { orchestrateNavigatorResponse } from "../../src/lib/navigation/orchestrate-navigation.ts";
import { proveCourseOperandIdentity } from "../../src/lib/navigation/conversation-response.ts";
import { routeEducationalNavigation } from "../../src/lib/navigation/router.ts";
import { composeNavigatorAnswer } from "../../src/lib/navigation/answer-composer.ts";

test("P0: play-and-creativity exports parent & child intelligence development learningNeeds in router catalog JSON", async () => {
  const course = getAcademyCourse("play-and-creativity");
  assert.ok(course);
  assert.equal(course.title, "Игра и творчество в жизни взрослого");
  assert.equal(
    course.url,
    "https://structural-typology.academy/courses/play-and-creativity",
  );
  assert.equal(course.status, "ROUTABLE");

  const summaries = getRoutingCourseSummaries();
  const playSummary = summaries.find((item) => item.id === "play-and-creativity");
  assert.ok(playSummary);
  const joinedNeeds = playSummary.learningNeeds.join(" | ").toLowerCase();
  assert.match(joinedNeeds, /для родителей/u);
  assert.match(joinedNeeds, /стадий развития детского интеллекта/u);
  assert.match(joinedNeeds, /игра, обучение, творчество/u);
  assert.match(joinedNeeds, /действие по образцу/u);
  assert.match(joinedNeeds, /самостоятельному решению/u);

  const outcomes = getPublicCourseOutcomes(course);
  assert.ok(
    outcomes.some((item) => /стадии развития детского интеллекта/iu.test(item)),
  );

  // Previous titles remain recognized aliases everywhere.
  assert.equal(courseTitleAppears(course, "Курс «Игра и творчество»"), true);
  assert.equal(
    courseTitleAppears(course, "Курс «Игра и творчество в жизни взрослых людей»"),
    true,
  );
  assert.equal(
    courseTitleAppears(course, "Курс «Игра и творчество в жизни взрослого»"),
    true,
  );
  assert.equal(proveCourseOperandIdentity("Игра и творчество", course), "CATALOG_TITLE");
  assert.equal(
    proveCourseOperandIdentity("Игра и творчество в жизни взрослых людей", course),
    "CATALOG_TITLE",
  );
  assert.equal(
    proveCourseOperandIdentity("Игра и творчество в жизни взрослого", course),
    "CATALOG_TITLE",
  );
  assert.deepEqual(resolveCourseReferences("Игра и творчество в жизни взрослого"), {
    kind: "ONE",
    courseIds: ["play-and-creativity"],
  });

  // Router sends updated catalogSnapshot date and learningNeeds in JSON payload.
  let capturedUserPrompt = "";
  await routeEducationalNavigation(
    [{ role: "user", content: "Пятилетняя девочка не учитывает, что папа не видит рисунок." }],
    {
      callJson: async (promptMessages) => {
        capturedUserPrompt = promptMessages[1]?.content ?? "";
        return {
          state: "RECOMMEND_COURSE",
          primaryCourseId: "play-and-creativity",
          secondaryCourseIds: [],
          learningNeed: "Понять этап развития ребёнка и восприятие точки зрения другого человека",
          evidence: [{ messageIndex: 0, quote: "папа не видит рисунок" }],
          confidence: "strong",
        };
      },
    },
  );
  assert.ok(capturedUserPrompt.includes(`"catalogSnapshot": "${ACADEMY_COURSE_CATALOG_SNAPSHOT_DATE}"`));
  assert.ok(capturedUserPrompt.includes("стадий развития детского интеллекта"));
});

test("P1: client discount and client terms stay in educational lane; direct Academy price and post-recommendation 'А частями можно?' work", async () => {
  const clientDiscountQuery =
    "При передаче ключевого клиента в команде спор: кому согласовывать скидку и отвечать за маржу. Какой курс поможет разобраться с этой управленческой задачей?";
  const clientTermsQuery =
    "При передаче крупного клиента возник конфликт полномочий: кто имеет право менять условия крупного клиента. Какой курс подойдёт?";

  assert.equal(detectServiceRequest(clientDiscountQuery), null);
  assert.equal(detectServiceRequest(clientTermsQuery), null);
  assert.deepEqual(detectRequestedFamilies(clientDiscountQuery), []);
  assert.deepEqual(detectRequestedFamilies(clientTermsQuery), []);

  // End-to-end orchestration for both 08.12 phrasings must reach router, not commercial pricing
  // (even if the act classifier misclassifies a short client-discount case as OUT_OF_SCOPE).
  const cases08: ReadonlyArray<readonly [string, "NAVIGATE" | "OUT_OF_SCOPE"]> = [
    [clientDiscountQuery, "NAVIGATE"],
    [clientTermsQuery, "NAVIGATE"],
    ["Передача клиента: кому согласовывать скидку и отвечать за маржу?", "OUT_OF_SCOPE"],
  ];
  for (const [query, actState] of cases08) {
    let routed = 0;
    const result = await orchestrateNavigatorResponse([{ role: "user", content: query }], {
      dependencies: {
        classifyAct: async () => ({ state: actState }),
        route: async () => {
          routed += 1;
          return {
            state: "RECOMMEND_COURSE",
            primaryCourseId: "normative-situation",
            secondaryCourseIds: [],
            learningNeed: "Распределить полномочия и ответственность в команде",
            evidence: [{ messageIndex: 0, quote: query.slice(0, 20) }],
            confidence: "strong",
          };
        },
        retrieve: async () => ({ hasActiveSources: false, bindings: [], matches: [] }),
      },
    });
    assert.equal(routed, 1, query);
    assert.equal(result.contactCard, null, query);
    assert.match(result.message, /Нормативная ситуация/u, query);
    assert.doesNotMatch(result.message, /200[\s\u00a0]000|160[\s\u00a0]000|50[\s\u00a0]000/u, query);
  }

  // Control 1: direct flagship price + payment in parts question works.
  const directFlagshipQuery =
    "Сколько стоит флагманский курс Академии и можно ли оплатить его частями?";
  assert.equal(detectServiceRequest(directFlagshipQuery), "COMMERCIAL_CONDITIONS");
  const flagshipTurn = await orchestrateNavigatorResponse(
    [{ role: "user", content: directFlagshipQuery }],
    {
      dependencies: {
        classifyAct: async () => ({
          state: "FACTUAL",
          intents: [{ kind: "CURRENT_METADATA", courseIds: [], fields: ["PRICE"], scope: "ALL" }],
        }),
      },
    },
  );
  assert.match(flagshipTurn.message, /200[\s\u00a0]000/u);
  assert.match(flagshipTurn.message, /оплатить частями/u);
  assert.doesNotMatch(flagshipTurn.message, /45[\s\u00a0]000/u);

  // Control 2: "А частями можно?" after a recommendation works and binds to the recommended course.
  const normState = withCourseBinding(
    createInitialConversationState(Date.now()),
    "MATCHED",
    "normative-situation",
  );
  assert.equal(
    detectServiceRequest("А частями можно?", { hasSelectedCourse: true }),
    "COMMERCIAL_CONDITIONS",
  );
  const partsAfterNorm = await orchestrateNavigatorResponse(
    [
      { role: "user", content: "Как закрепить порядок передачи рисков?" },
      {
        role: "assistant",
        content:
          "Вам подойдёт курс «Нормативная ситуация» — https://structural-typology.academy/courses/normative-situation.",
      },
      { role: "user", content: "А частями можно?" },
    ],
    {
      conversationState: normState,
      dependencies: {
        classifyAct: async () => ({ state: "NAVIGATE" }),
      },
    },
  );
  assert.equal(
    partsAfterNorm.message,
    composeCommercialConditionsAnswer("normative-situation").message,
  );
  assert.match(partsAfterNorm.message, /Нормативная ситуация.*оплачивается целиком/u);
  assert.match(partsAfterNorm.message, /Структурная типология/u);

  const flagshipState = withCourseBinding(
    createInitialConversationState(Date.now()),
    "MATCHED",
    "structural-typology",
  );
  const partsAfterFlagship = await orchestrateNavigatorResponse(
    [
      { role: "user", content: "Я коуч, хочу типологию для клиентов. Что выбрать?" },
      {
        role: "assistant",
        content:
          "Вам подойдёт курс «Структурная типология личности (на основе типологии Майерс-Бриггс, MBTI)» — https://structural-typology.academy/courses/structural-typology.",
      },
      { role: "user", content: "А частями можно?" },
    ],
    {
      conversationState: flagshipState,
      dependencies: {
        classifyAct: async () => ({ state: "NAVIGATE" }),
      },
    },
  );
  assert.match(partsAfterFlagship.message, /200[\s\u00a0]000/u);
  assert.match(partsAfterFlagship.message, /оплатить частями/u);
});

test("P1: greeting or thanks keeps generic start fast-path; described situation and clarification reply bypass fast-path", async () => {
  const afterGreeting = await orchestrateNavigatorResponse(
    [
      { role: "user", content: "Здравствуйте" },
      { role: "assistant", content: "Здравствуйте! Чем могу помочь?" },
      { role: "user", content: "С чего начать?" },
    ],
    {
      dependencies: {
        classifyAct: async () => {
          throw new Error("generic start after greeting must still use fast shortcut");
        },
      },
    },
  );
  assert.match(afterGreeting.message, /Различные уровни сознания/u);

  const afterThanks = await orchestrateNavigatorResponse(
    [
      { role: "user", content: "Спасибо!" },
      { role: "assistant", content: "Пожалуйста, всегда рад помочь." },
      { role: "user", content: "С чего начать?" },
    ],
    {
      dependencies: {
        classifyAct: async () => {
          throw new Error("generic start after thanks must still use fast shortcut");
        },
      },
    },
  );
  assert.match(afterThanks.message, /Различные уровни сознания/u);

  // Substantive situation mentioning "руководитель" and "команда" MUST bypass shortcut.
  let routed03 = 0;
  const res03 = await orchestrateNavigatorResponse(
    [
      {
        role: "user",
        content:
          "Руководитель проекта не сообщил собственнику о срыве сроков вовремя. Как выстроить порядок передачи плохих новостей в команде? Какой курс подойдёт?",
      },
    ],
    {
      dependencies: {
        classifyAct: async () => ({ state: "NAVIGATE" }),
        route: async () => {
          routed03 += 1;
          return {
            state: "RECOMMEND_COURSE",
            primaryCourseId: "normative-situation",
            secondaryCourseIds: [],
            learningNeed: "Выстроить порядок передачи плохих новостей в команде",
            evidence: [{ messageIndex: 0, quote: "порядок передачи плохих новостей" }],
            confidence: "strong",
          };
        },
        retrieve: async () => ({ hasActiveSources: false, bindings: [], matches: [] }),
      },
    },
  );
  assert.equal(routed03, 1);
  assert.match(res03.message, /Нормативная ситуация/u);

  // Reply to a Navigator clarification mentioning "руководитель" MUST bypass shortcut.
  let routedClarification = 0;
  const resClar = await orchestrateNavigatorResponse(
    [
      {
        role: "user",
        content:
          "Руководитель вовремя не поднял тревогу по проекту — непонятно, не увидел риск или решил устранить сам.",
      },
      {
        role: "assistant",
        content:
          "Чтобы точнее подобрать курс, уточните: для вас важнее, как руководитель оценивает риск под давлением или как команда сообщает о риске?",
      },
      {
        role: "user",
        content: "Важнее, как руководитель оценивает риск под давлением. Какой курс подойдёт?",
      },
    ],
    {
      conversationState: {
        ...createInitialConversationState(Date.now()),
        lastAssistant: {
          act: "CLARIFICATION",
          courseId: null,
          content:
            "Чтобы точнее подобрать курс, уточните: для вас важнее, как руководитель оценивает риск под давлением или как команда сообщает о риске?",
        },
      },
      dependencies: {
        classifyAct: async () => ({ state: "NAVIGATE" }),
        route: async () => {
          routedClarification += 1;
          return {
            state: "RECOMMEND_COURSE",
            primaryCourseId: "levels-of-consciousness",
            secondaryCourseIds: [],
            learningNeed: "Понять, как человек оценивает риск под давлением",
            evidence: [{ messageIndex: 2, quote: "оценивает риск под давлением" }],
            confidence: "strong",
          };
        },
        retrieve: async () => ({ hasActiveSources: false, bindings: [], matches: [] }),
      },
    },
  );
  assert.equal(routedClarification, 1);
  assert.match(resClar.message, /Различные уровни сознания/u);
});

test("P0: stored NO_CURRENT_COURSE_MATCH from old catalog version is re-evaluated after catalog version bump", async () => {
  const oldNoMatchState = {
    ...createInitialConversationState(Date.now()),
    courseMatch: "NO_CURRENT_COURSE_MATCH" as const,
    selectedCourseId: null,
    catalogAuthorityVersion: "2026-09-18",
  };
  let routeCalls = 0;
  const reevaluated = await orchestrateNavigatorResponse(
    [
      {
        role: "user",
        content:
          "Пятилетняя девочка показывает папе рисунок и не учитывает, что папа не видит картинку.",
      },
      {
        role: "assistant",
        content:
          "По вашему описанию я пока не вижу подходящего курса в Академии. Могу помочь разобраться, какая программа ближе к вашей задаче.",
      },
      {
        role: "user",
        content: "Посмотри ещё раз, пожалуйста.",
      },
    ],
    {
      conversationState: oldNoMatchState,
      dependencies: {
        // Deliberately NO newTaskEvidence — only the catalog version change unlocks re-routing.
        classifyAct: async () => ({ state: "NAVIGATE" }),
        route: async () => {
          routeCalls += 1;
          return {
            state: "RECOMMEND_COURSE",
            primaryCourseId: "play-and-creativity",
            secondaryCourseIds: [],
            learningNeed:
              "Понять возрастной этап восприятия точки зрения другого человека в детской игре",
            evidence: [{ messageIndex: 0, quote: "папа не видит картинку" }],
            confidence: "strong",
          };
        },
        retrieve: async () => ({ hasActiveSources: false, bindings: [], matches: [] }),
      },
    },
  );
  assert.equal(routeCalls, 1, "router must be invoked when stored catalog version differs");
  assert.match(reevaluated.message, /Игра и творчество в жизни взрослого/u);
  assert.match(
    reevaluated.message,
    /https:\/\/structural-typology\.academy\/courses\/play-and-creativity/u,
  );
  assert.equal(
    reevaluated.stateEffects.catalogAuthorityVersion,
    ACADEMY_COURSE_CATALOG_SNAPSHOT_DATE,
  );
});

test("P1: composer explains difference and starting order when two programs are returned", async () => {
  const message = await composeNavigatorAnswer(
    [{ role: "user", content: "Как оценивать риск под давлением и глубже понять структуру личности?" }],
    {
      state: "RECOMMEND_COURSE",
      primaryCourseId: "levels-of-consciousness",
      secondaryCourseIds: ["structural-typology"],
      learningNeed: "Понимание оценки рисков под давлением",
      evidence: [{ messageIndex: 0, quote: "оценивать риск под давлением" }],
      confidence: "strong",
    },
  );
  assert.match(message, /Начать лучше с курса «Различные уровни сознания»/u);
  assert.match(message, /Следующий шаг — «Структурная типология личности/u);
});

test("parent follow-up without course title holds play-and-creativity, avoids refuting prior example, and keeps unsupported content fail-closed", async () => {
  const playCourse = getAcademyCourse("play-and-creativity");
  assert.ok(playCourse, "play-and-creativity must exist in catalog");

  const playEvidence: ResolvedCourseEvidence[] = [
    {
      chunkId: 701,
      documentId: "doc-play-1",
      sourceId: "src-play-1",
      courseId: "play-and-creativity",
      sourceSlug: "play-and-creativity-program",
      sourceTitle: "Игра и творчество в жизни взрослого",
      sourceKind: "PROGRAM",
      authorityRelation: "FOUNDATIONAL",
      courseSourceMetadata: {},
      sourceMetadata: {},
      documentMetadata: {},
      content: "Стадии развития детского интеллекта чередуются между двумя типами активности; упоминаются стадии развития интеллекта Ж. Пиаже.",
      contentSha256: "b".repeat(64),
      headingPath: ["Программа"],
      locator: { primary: { pageStart: 1 } },
      chunkMetadata: {},
      similarity: 0.91,
      controllingAuthorityEntries: [],
      evidenceRole: "FOUNDATIONAL",
    },
  ];

  // 1. Anaphoric follow-up without repeating the course title holds play-and-creativity
  //    through orchestrateNavigatorResponse and receives the grounded follow-up composer prompt.
  const selectedPlayState = withCourseBinding(
    createInitialConversationState(Date.now()),
    "MATCHED",
    "play-and-creativity",
  );
  let capturedSystemPrompt = "";
  let capturedAuditPrompt = "";
  let retrievedCourseId: string | null = null;

  const followUpMessages = [
    {
      role: "user" as const,
      content: "Шестилетний собирает мост по видео и теряется, когда не хватает нужной детали.",
    },
    {
      role: "assistant" as const,
      content:
        "Вам подойдёт курс «Игра и творчество в жизни взрослого» — https://structural-typology.academy/courses/play-and-creativity.",
    },
    {
      role: "user" as const,
      content: "А там разбираются стадии развития детского интеллекта?",
    },
  ];

  const orchestrated = await orchestrateNavigatorResponse(followUpMessages, {
    conversationState: selectedPlayState,
    dependencies: {
      classifyAct: async () => ({
        state: "COURSE_FOLLOW_UP",
        courseId: "play-and-creativity",
        evidenceRequested: false,
      }),
      retrieve: async (courseId) => {
        retrievedCourseId = courseId;
        return {
          hasActiveSources: true,
          bindings: [],
          matches: playEvidence,
        };
      },
      selectEvidence: async () => ({
        status: "SUPPORTED",
        evidence: [
          {
            chunkId: 701,
            quote: "Стадии развития детского интеллекта чередуются между двумя типами активности; упоминаются стадии развития интеллекта Ж. Пиаже.",
          },
        ],
      }),
      composeFollowUp: (messages, act, options) =>
        composeCourseFollowUpAnswer(messages, act, {
          ...options,
          callText: async (promptMessages) => {
            capturedSystemPrompt = promptMessages[0]?.content ?? "";
            return "Да, в курсе «Игра и творчество в жизни взрослого» разбираются стадии развития детского интеллекта и траектория от действия по образцу к самостоятельному решению. При этом по одному эпизоду стадию развития ребёнка не определяют.";
          },
          callJson: async (auditMessages) => {
            capturedAuditPrompt = auditMessages[0]?.content ?? "";
            return { status: "PASS" };
          },
        }),
    },
  });

  assert.equal(retrievedCourseId, "play-and-creativity");
  assert.equal(orchestrated.conversationAct.state, "COURSE_FOLLOW_UP");
  assert.equal(orchestrated.conversationAct.courseId, "play-and-creativity");
  assert.match(orchestrated.message, /стадии развития детского интеллекта/iu);
  assert.match(orchestrated.message, /по одному эпизоду стадию развития ребёнка не определяют/iu);
  assert.doesNotMatch(orchestrated.message, /связь[^.\n]*не подтверждается/iu);
  assert.match(
    capturedSystemPrompt,
    /НЕ пиши, что связь курса с бытовым примером пользователя из предыдущей реплики «не подтверждается»/u,
  );
  assert.match(
    capturedSystemPrompt,
    /по одному эпизоду стадию развития ребёнка не определяют/u,
  );
  assert.match(
    capturedAuditPrompt,
    /отказа от диагноза по одному эпизоду/u,
  );
  assert.match(
    capturedAuditPrompt,
    /ЗАПРЕЩЕНО БЕЗ ПРЯМОГО ОСНОВАНИЯ/u,
  );

  // 2. Control: unsupported course topics are still NOT fabricated (both UNSUPPORTED retrieval and audit FAIL).
  const unsupportedCeiling = await composeCourseFollowUpAnswer(
    [
      ...followUpMessages.slice(0, 2),
      { role: "user", content: "А там разбирается финансовый учёт по МСФО?" },
    ],
    {
      state: "COURSE_FOLLOW_UP",
      courseId: "play-and-creativity",
      evidenceRequested: false,
    },
    {
      courseEvidence: playEvidence,
      evidenceSelection: { status: "INSUFFICIENT", evidence: [] },
    },
  );
  assert.match(unsupportedCeiling, /Игра и творчество в жизни взрослого/u);
  assert.doesNotMatch(unsupportedCeiling, /МСФО/iu);

  const hallucinatedBlocked = await composeCourseFollowUpAnswer(
    [
      ...followUpMessages.slice(0, 2),
      { role: "user", content: "А там есть отдельный модуль по финансовому учёту по МСФО?" },
    ],
    {
      state: "COURSE_FOLLOW_UP",
      courseId: "play-and-creativity",
      evidenceRequested: false,
    },
    {
      courseEvidence: playEvidence,
      evidenceSelection: {
        status: "SUPPORTED",
        evidence: [
          {
            chunkId: 701,
            quote: "Стадии развития детского интеллекта чередуются между двумя типами активности.",
          },
        ],
      },
      callText: async () => "Да, в курсе есть специальный модуль по финансовому учёту по МСФО и гарантированный сертификат.",
      callJson: async () => ({ status: "FAIL", reasonCode: "UNSUPPORTED_CLAIM" }),
    },
  );
  assert.doesNotMatch(hallucinatedBlocked, /МСФО|гарантированный сертификат/iu);
  assert.match(hallucinatedBlocked, /Игра и творчество в жизни взрослого/u);

  // Direct audit contract sanity check: audit still returns FAIL when auditor flags unsupported content.
  const authority = buildFollowUpAuthorityPayload(playCourse, [
    { quote: "Стадии развития детского интеллекта чередуются между двумя типами активности.", source: "Программа" },
  ]);
  const failAudit = await auditCourseFollowUpAnswer(
    "В курсе есть модуль по МСФО.",
    "А там есть МСФО?",
    authority,
    { callJson: async () => ({ status: "FAIL", reasonCode: "UNSUPPORTED_CLAIM" }) },
  );
  assert.deepEqual(failAudit, { status: "FAIL", reasonCode: "UNSUPPORTED_CLAIM" });
});
