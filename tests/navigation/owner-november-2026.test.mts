import test from 'node:test';
import assert from 'node:assert/strict';
import { composeScheduleEnrollmentAnswer, detectServiceRequest, composeCommercialConditionsAnswer } from '../../src/lib/navigation/owner-service-lanes.ts';
import { formatAuthoritativeCoursePrice } from '../../src/lib/navigation/commercial-price-response.ts';
import { getAcademyCourse } from '../../src/lib/academy/course-catalog.ts';
import { proveCourseOperandIdentity } from '../../src/lib/navigation/conversation-response.ts';
import { composePaymentCourseChangeDeclinedAnswer } from '../../src/lib/navigation/conversation-response.ts';

const unavailable = { status: 'UNAVAILABLE', reason: 'NETWORK' } as const;
const empty = { status: 'AVAILABLE', sourceUrl: 'https://structural-typology.academy/calendar', readDate: '2026-11-30', pageLastModified: null, sessions: [], ignoredItemCount: 0 } as const;

test('the input is disabled in server-rendered markup until the client is ready', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MessageComposer } = await import('../../src/components/chat/message-composer.tsx');
  const markup = renderToStaticMarkup(React.createElement(MessageComposer, {
    value: '', isPending: false, addressMode: 'VY', onChange: () => {}, onSubmit: () => {},
  }));
  assert.match(markup, /<textarea[^>]*disabled/u);
  assert.match(markup, /<button[^>]*disabled/u);
});

test('historical exact course names remain valid identity operands', () => {
  const course = getAcademyCourse('levels-of-consciousness');
  assert.ok(course);
  assert.equal(proveCourseOperandIdentity('Иерархия уровней сознания', course), 'CATALOG_TITLE');
  assert.equal(proveCourseOperandIdentity('Неизвестный курс Иерархия уровней сознания', course), null);
});

test('payment change refusal follows the selected form of address', () => {
  const answer = composePaymentCourseChangeDeclinedAnswer('Курс', { displayName: null, addressMode: 'TY', nameDeclined: true, pendingUserRequest: null });
  assert.match(answer, /напиши\./u);
  assert.doesNotMatch(answer, /напишите/u);
});

test('AT-09 levels price remains available when the language model fails', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  for (const content of ['Сколько стоит курс про уровни сознания?', 'Сколько стоит курс по уровням сознания?', 'Какова цена уровней сознания?']) {
    const result = await orchestrateNavigatorResponse([{ role: 'user', content }], {
      dependencies: { classifyAct: async () => { throw new Error('model unavailable'); } },
    });
    assert.match(result.message, /45[\s\u00a0]000\s?₽/u);
    assert.match(result.message, /4 онлайн-встречи по 2 часа в Zoom/u);
    assert.match(result.message, /оплата целиком/u);
    assert.match(result.message, /записи остаются/u);
    assert.doesNotMatch(result.message, /60[\s\u00a0]000|200[\s\u00a0]000|AST_payment_course_bot/u);
  }
});

test('AT-10 gives a short out-of-scope answer when the language model fails', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Какой сегодня курс доллара?' }], {
    dependencies: { classifyAct: async () => { throw new Error('model unavailable'); } },
  });
  assert.match(result.message, /вне моей темы/u);
  assert.match(result.message, /курс/u);
  assert.doesNotMatch(result.message, /технический сбой/u);
});

test('flagship schedule survives an unavailable calendar and lists every session', () => {
  assert.equal(detectServiceRequest('Какие даты занятий шестого потока курса «Структурная типология личности»?'), 'SCHEDULE_ENROLLMENT');
  const answer = composeScheduleEnrollmentAnswer(unavailable, 'structural-typology').message;
  for (const date of ['07.02.2027', '08.05.2027', '25.07.2027']) assert.ok(answer.includes(date), date);
  assert.match(answer, /суббота.*9 мая/u);
  assert.match(answer, /25 онлайн-встреч/u);
});

test('course without dates offers course-specific preregistration', () => {
  const answer = composeScheduleEnrollmentAnswer(empty, 'maslow').message;
  assert.match(answer, /предварительн/iu);
  assert.match(answer, /Тихон/u);
  assert.match(answer, /start=maslow/u);
});

test('flagship price states payment deadlines without forbidden wording', () => {
  const answer = `${formatAuthoritativeCoursePrice('structural-typology')} ${composeCommercialConditionsAnswer().message}`;
  assert.match(answer, /06\.02\.2027/u);
  assert.match(answer, /100[\s\u00a0]000/u);
  assert.doesNotMatch(answer, /рассрочк/iu);
});

test('named schedule question reaches calendar without depending on model classification', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  let reads = 0;
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Какие даты занятий шестого потока курса «Структурная типология личности»?' }], {
    dependencies: {
      classifyAct: async () => { throw new Error('model must not be needed'); },
      readCalendar: async () => { reads++; return unavailable; },
    },
  });
  assert.equal(reads, 1);
  assert.match(result.message, /07\.02\.2027/u);
  assert.match(result.message, /25\.07\.2027/u);
});

test('live calendar lists every published date of an active short course', () => {
  const calendar = { ...empty, sessions: [
    { courseId: 'maslow' as const, cohortLabel: '1', date: '2026-12-05' },
    { courseId: 'maslow' as const, cohortLabel: '1', date: '2026-12-12' },
  ] };
  const answer = composeScheduleEnrollmentAnswer(calendar, 'maslow').message;
  assert.match(answer, /05\.12\.2026/u);
  assert.match(answer, /12\.12\.2026/u);
  assert.doesNotMatch(answer, /предварительн/iu);
});

test('starting advice gives a specific first step without a model call', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'С чего начать?' }], {
    dependencies: { classifyAct: async () => { throw new Error('model must not be needed'); } },
  });
  assert.match(result.message, /Различные уровни сознания/u);
  assert.match(result.message, /Структурная типология/u);
  assert.doesNotMatch(result.message, /Маслоу|Нормативная ситуация/u);
});

test('mixed price and dates answers both from their sources', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Сколько стоит курс Маслоу и когда старт?' }], {
    dependencies: { classifyAct: async () => ({ state: 'FACTUAL', intents: [{ kind: 'CURRENT_METADATA', courseIds: ['maslow'], fields: ['PRICE', 'COHORT'], scope: 'REFERENCED' }] }), readCalendar: async () => empty },
  });
  assert.match(result.message, /60[\s\u00a0]000/u);
  assert.match(result.message, /предварительн/iu);
  assert.match(result.message, /start=maslow/u);
});

test('a rejected course mention does not trigger the calendar shortcut', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  let reads = 0;
  await orchestrateNavigatorResponse([{ role: 'user', content: 'Курс Маслоу мне не нужен. Когда начинается курс Алхимия?' }], {
    dependencies: { classifyAct: async () => ({ state: 'OUT_OF_SCOPE' }), readCalendar: async () => { reads++; return empty; } },
  });
  assert.equal(reads, 0);
});

test('an unknown named course never inherits a selected course for dates or payment', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const { createInitialConversationState } = await import('../../src/lib/navigation/conversation-state.ts');
  const state = { ...createInitialConversationState(Date.now()), courseMatch: 'MATCHED' as const, selectedCourseId: 'maslow' };
  for (const content of ['Когда начинается курс квантовой физики?', 'Хочу оплатить курс квантовой физики.']) {
    let calendarReads = 0;
    const result = await orchestrateNavigatorResponse([{ role: 'user', content }], {
      conversationState: state,
      dependencies: { classifyAct: async () => ({ state: 'NAVIGATE' }), readCalendar: async () => { calendarReads++; return empty; } },
    });
    assert.equal(calendarReads, 0, content);
    assert.doesNotMatch(result.message, /\?start=maslow|Пирамида потребностей Маслоу|07\.02\.2027/u, content);
  }
});

test('recovered reversed price and enrollment retain the selected play course', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const { ConversationActDecisionValidationError } = await import('../../src/lib/navigation/conversation-act-router.ts');
  const { createInitialConversationState } = await import('../../src/lib/navigation/conversation-state.ts');
  const content = 'Сколько стоит этот курс? Когда будет набор? IV1конец';
  const result = await orchestrateNavigatorResponse([{ role: 'user', content }], {
    conversationState: { ...createInitialConversationState(Date.now()), courseMatch: 'MATCHED', selectedCourseId: 'play-and-creativity', deferredRequest: 'Вернитесь к этому вопросу позже' },
    dependencies: {
      classifyAct: async () => { throw new ConversationActDecisionValidationError('COURSE_CONTENT cannot be used once a catalog course is present in the conversation.'); },
      extractPlan: async () => ({ tasks: [
        { type: 'ENROLLMENT_WINDOW', courseIds: [], evidence: 'Когда будет набор?', role: 'ACTIVE' },
        { type: 'PRICE', courseIds: [], evidence: 'Сколько стоит этот курс', role: 'ACTIVE' },
      ], mentions: [] }),
      readCalendar: async () => empty,
    },
  });
  assert.match(result.message, /60[\s\u00a0]000/u);
  assert.match(result.message, /start=play_and_creativity/u);
  assert.doesNotMatch(result.message, /07\.02\.2027|structural_typology/u);
});

test('selected play course answers price and enrollment in both orders even if the model proposes navigation', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const { createInitialConversationState, withCourseBinding } = await import('../../src/lib/navigation/conversation-state.ts');
  for (const content of ['Сколько стоит этот курс? Когда будет набор?', 'Когда будет набор на этот курс? Сколько он стоит?', 'Сколько стоит этот курс и когда будет набор?', 'Когда будет набор на этот курс и сколько он стоит?']) {
    for (const classifyAct of [async () => ({ state: 'NAVIGATE' as const }), async () => { throw new Error('model unavailable'); }]) {
      let reads = 0;
      const result = await orchestrateNavigatorResponse([{ role: 'user', content }], {
        conversationState: withCourseBinding(createInitialConversationState(Date.now()), 'MATCHED', 'play-and-creativity'),
        dependencies: { classifyAct, readCalendar: async () => { reads++; return empty; } },
      });
      assert.equal(reads, 1, content);
      assert.match(result.message, /Игра и творчество/u);
      assert.match(result.message, /60[\s\u00a0]000\s?₽/u);
      assert.match(result.message, /\?start=play_and_creativity/u);
      assert.doesNotMatch(result.message, /07\.02\.2027|\?start=structural_typology|45[\s\u00a0]000/u);
    }
  }
  let classified = 0;
  let calendarReads = 0;
  await orchestrateNavigatorResponse([{ role: 'user', content: 'Сколько стоит этот курс? Когда будет набор? Какие темы входят в программу?' }], {
    conversationState: withCourseBinding(createInitialConversationState(Date.now()), 'MATCHED', 'play-and-creativity'),
    dependencies: {
      classifyAct: async () => { classified++; return { state: 'OUT_OF_SCOPE' }; },
      readCalendar: async () => { calendarReads++; return empty; },
    },
  });
  assert.equal(classified, 1, 'an extra question must not be swallowed by the two-question shortcut');
  assert.equal(calendarReads, 0);
});

test('flagship checks the live sixth stream and falls back on conflicting dates', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const dates = ['2027-02-07','2027-02-14','2027-02-21','2027-02-28','2027-03-07','2027-03-14','2027-03-21','2027-03-28','2027-04-04','2027-04-11','2027-04-18','2027-04-25','2027-05-02','2027-05-08','2027-05-16','2027-05-23','2027-05-30','2027-06-06','2027-06-13','2027-06-20','2027-06-27','2027-07-04','2027-07-11','2027-07-18','2027-07-25'];
  for (const published of [dates, [...dates.slice(0, -1), '2027-07-26'], []]) {
    let reads = 0;
    const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Какие даты занятий флагманского курса?' }], {
      dependencies: { readCalendar: async () => { reads++; return { ...empty, sessions: published.map(date => ({ courseId: 'structural-typology' as const, cohortLabel: 'шестой поток', date })) }; } },
    });
    assert.equal(reads, 1);
    for (const date of dates) { const [y,m,d] = date.split('-'); assert.ok(result.message.includes(`${d}.${m}.${y}`), date); }
    assert.doesNotMatch(result.message, /26\.07\.2027/u);
  }
});

test('payment policy keeps the legacy installment flag disabled while allowing flagship payment by levels', async () => {
  const { ACADEMY_COMMERCIAL_POLICY_ADDENDUM } = await import('../../src/lib/academy/commercial-policy-addendum.ts');
  assert.equal(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.installments.offered, false);
  assert.equal(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.paymentInParts.courseId, 'structural-typology');
  assert.deepEqual(ACADEMY_COMMERCIAL_POLICY_ADDENDUM.paymentInParts.subsequentPaymentsRub, [100_000, 50_000]);
});

test('a coach asking what to choose receives the flagship recommendation', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Я коуч, хочу использовать типологию в работе с клиентами. Что выбрать?' }], {
    dependencies: { classifyAct: async () => { throw new Error('model must not be needed'); } },
  });
  assert.match(result.message, /Структурная типология/u);
  assert.match(result.message, /structural-typology/u);
  assert.doesNotMatch(result.message, /Маслоу|Нормативная ситуация/u);
});
