import type {
  ConversationMessage,
  ConversationProfile,
} from "../chat-contract.ts";
import {
  ACADEMY_COURSES,
  getAcademyCourse,
  type AcademyCourse,
} from "../academy/course-catalog.ts";
import { getPublicCourseOutcomes } from "../academy/public-course-outcomes.ts";
import type { ResolvedCourseEvidence } from "../knowledge/retrieval/authority-resolver.ts";
import type { CourseEvidenceSelection } from "../knowledge/retrieval/evidence-selector.ts";
import type { NavigationDecision } from "./navigation-decision.ts";

export type ComposeNavigatorAnswerOptions = {
  courseEvidence?: readonly ResolvedCourseEvidence[];
  evidenceSelection?: CourseEvidenceSelection;
  hasActiveCourseSources?: boolean;
  showEvidence?: boolean;
  profile?: ConversationProfile;
};

function russianQuestionBlock(questions: readonly string[]): string {
  if (questions.length === 1) {
    return questions[0];
  }

  return questions
    .map((question, index) => `${index + 1}. ${question}`)
    .join("\n");
}

function courseReference(course: AcademyCourse): string {
  if (!course.url) {
    throw new Error(`Routable course ${course.id} is missing a public URL.`);
  }
  return `«${course.title}» — ${course.url}`;
}

function primaryCourseSentence(course: AcademyCourse): string {
  return `Вам подойдёт курс ${courseReference(course)}.`;
}

/**
 * OWNER-DEFECT-REMEDIATION-1 (E02/F05) — true only when `content` is this
 * composer's recommendation of exactly `courseId`: it carries the primary-course
 * sentence for that course and names no other catalog course page.
 */
export function isSingleCourseRecommendation(
  content: string,
  courseId: string,
): boolean {
  const course = getAcademyCourse(courseId);
  if (!course || course.status !== "ROUTABLE" || !course.url) return false;
  if (!content.includes(primaryCourseSentence(course))) return false;
  return !ACADEMY_COURSES.some(
    (other) => other.id !== course.id && other.url !== null && content.includes(other.url),
  );
}

function outcomeSentence(course: AcademyCourse): string {
  const outcomes = getPublicCourseOutcomes(course);
  if (outcomes.length === 0) {
    return "";
  }

  return `По программе курса его учебные результаты включают: ${outcomes.join(
    "; ",
  )}.`;
}

function secondarySequence(
  primary: AcademyCourse,
  courseIds: readonly string[],
): string {
  if (courseIds.length === 0) {
    return "";
  }

  const courses = courseIds.map((courseId) => {
    const course = getAcademyCourse(courseId);
    if (!course || course.status !== "ROUTABLE") {
      throw new Error("Validated secondary course is unavailable.");
    }
    return course;
  });

  const refs = courses.map((course) => courseReference(course)).join(" → ");
  const nextDetails = courses
    .map((course) => {
      const firstOutcome = getPublicCourseOutcomes(course)[0];
      return firstOutcome
        ? `«${course.title}» (${firstOutcome})`
        : `«${course.title}»`;
    })
    .join(", затем ");

  return `Начать лучше с курса «${primary.title}» — он закрывает вашу основную задачу. Следующий шаг — ${refs}: он нужен, если захотите расширить разбор и перейти к задаче ${nextDetails}.`;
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

function evidenceSentence(
  selection: CourseEvidenceSelection | undefined,
  evidence: readonly ResolvedCourseEvidence[] | undefined,
): string {
  if (!selection || selection.status !== "SUPPORTED" || !evidence) {
    return "";
  }

  const byChunkId = new Map(evidence.map((item) => [item.chunkId, item]));

  const lines = selection.evidence.map((item) => {
    const source = byChunkId.get(item.chunkId);
    if (!source) {
      throw new Error("Selected evidence chunk is unavailable.");
    }

    return `• «${item.quote}» — ${sourceProvenance(source)}`;
  });

  return [
    "В подключённых материалах этого курса есть прямое содержательное основание для такой учебной задачи:",
    ...lines,
  ].join("\n");
}

function descriptionPrefix(
  profile: ConversationProfile | undefined,
): string {
  return profile?.addressMode === "TY"
    ? "По твоему описанию"
    : "По вашему описанию";
}

export async function composeNavigatorAnswer(
  messages: readonly ConversationMessage[],
  decision: NavigationDecision,
  options: ComposeNavigatorAnswerOptions = {},
): Promise<string> {
  if (decision.state === "ASK_MORE") {
    const query = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant")?.content ?? "";
    const replyingToQuestion = /\?\s*$/u.test(lastAssistant.trim());
    const describesSituation =
      /(?<![а-яё])(?:конфликт|спор|срыв|риск|тревог|проблем|ситуац|полномочи|ответственност|правил|регламент|процедур|марж|скидк|услови[а-яё]*\s+(?:[а-яё]+\s+){0,2}клиент|передач|смен[аеуы]|релиз|реставрац|реб[её]н|дет[ией]|мальчик|девочк|не\s+(?:сообщил|увидел|учитывает|определено|может)|вправе|обязан|управленческ[а-яё]*\s+задач|давлени)/iu.test(
        query,
      );
    if (
      decision.candidateCourseIds.length === 0 &&
      !replyingToQuestion &&
      !describesSituation &&
      query.trim().length <= 120 &&
      /с чего начать|что мне подходит|какой курс (?:мне )?(?:подойд[её]т|выбрать)|подберите курс|что имеет смысл пройти/iu.test(query)
    ) {
      if (/коуч|консультант|клиент/iu.test(query)) return "Вам подойдёт флагманский курс «Структурная типология» — он помогает глубже разобраться в структуре личности и применять типологию в работе с людьми.";
      return "Хорошая первая ступень — курс «Различные уровни сознания»: 4 онлайн-встречи по 2 часа в Zoom, 45 000 ₽, записи остаются у вас. Следующий уровень — флагманский курс «Структурная типология».";
    }
    return `Чтобы точнее подобрать курс, уточните: ${russianQuestionBlock(decision.questions.slice(0, 1))}`;
  }

  if (decision.state === "NO_CURRENT_COURSE_MATCH") {
    return `${descriptionPrefix(options.profile)} я пока не вижу подходящего курса в Академии. Могу помочь разобраться, какая программа ближе к вашей задаче.`;
  }

  const primary = getAcademyCourse(decision.primaryCourseId);
  if (!primary || primary.status !== "ROUTABLE") {
    throw new Error("Validated primary course is unavailable.");
  }

  const parts = [
    `${descriptionPrefix(options.profile)} ключевая учебная задача сейчас — ${decision.learningNeed}`,
    primaryCourseSentence(primary),
    options.showEvidence
      ? evidenceSentence(options.evidenceSelection, options.courseEvidence)
      : "",
    outcomeSentence(primary),
    secondarySequence(primary, decision.secondaryCourseIds),
  ].filter(Boolean);

  return parts.join("\n\n");
}
