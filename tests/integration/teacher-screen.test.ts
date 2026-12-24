import { eq } from "drizzle-orm";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { extendSessionAction, setManualScoreAction } from "@/app/actions/sessions";
import SessionPage from "@/app/teacher/sessions/[id]/page";
import ResultsPage from "@/app/teacher/sessions/[id]/results/page";
import { SessionConsole } from "@/components/SessionConsole";
import { db } from "@/db";
import { attempts, sessions } from "@/db/schema";
import {
  asTeacher,
  correctAnswer,
  createAttempt,
  createClassroom,
  createSession,
  live,
  resetDb,
  wrongAnswer,
} from "./helpers";

beforeEach(resetDb);

async function endsAt(sessionId: string) {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, sessionId));
  return row.endsAt!.getTime();
}

/** Props koje stranica sesije predaje konzoli (početno stanje prije pollinga). */
function consoleProps(node: ReactNode): Parameters<typeof SessionConsole>[0] | null {
  if (Array.isArray(node)) {
    return node.map(consoleProps).find(Boolean) ?? null;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return null;
  if (node.type === SessionConsole) {
    return node.props as unknown as Parameters<typeof SessionConsole>[0];
  }
  return consoleProps(node.props.children);
}

function plusMinuteButton(html: string) {
  return html.match(/<button[^>]*>(?:(?!<\/button>).)*\+1 min<\/button>/)![0];
}

describe("broj pitanja u živom prikazu", () => {
  it("potpuno urađen test je N/N u API-ju i na stranici, iako su bodovi drugi broj", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "active");
    await createAttempt(session, students[0], {
      answered: quiz.questions.map((question) => ({ question, value: correctAnswer(question) })),
    });

    const { body } = await asTeacher(teacher, () => live(session.id));
    expect(body).toMatchObject({ session: { questionCount: 5, maxPoints: 7 } });

    const page = await asTeacher(teacher, () =>
      SessionPage({ params: Promise.resolve({ id: session.id }) }),
    );
    const props = consoleProps(page)!;
    expect(props.initial.session).toMatchObject({ questionCount: 5, maxPoints: 7 });
    expect(renderToStaticMarkup(page)).toContain(">5/5</td>");
  });
});

describe("+1 min", () => {
  it("produžava test prije isteka", async () => {
    const { teacher, cls, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "active");

    const result = await asTeacher(teacher, () => extendSessionAction(session.id, 60));

    expect(result).toEqual({ ok: true });
    expect(await endsAt(session.id)).toBe(session.endsAt!.getTime() + 60_000);
  });

  it("nakon isteka ne mijenja ništa i to javlja", async () => {
    const { teacher, cls, quiz } = await createClassroom();
    // Isteklo prije jedne sekunde: produženje od 60 s bi vratilo vrijeme.
    const session = await createSession(quiz, cls, "active", {
      endsAt: new Date(Date.now() - 1000),
    });

    const result = await asTeacher(teacher, () => extendSessionAction(session.id, 60));

    expect(result).toEqual({ ok: false });
    expect(await endsAt(session.id)).toBe(session.endsAt!.getTime());
  });

  it("dugme je onemogućeno na 0:00, a prije toga nije", async () => {
    for (const [state, disabled] of [["active", false], ["expired", true]] as const) {
      await resetDb();
      const { teacher, cls, quiz } = await createClassroom();
      const session = await createSession(quiz, cls, state);
      const page = await asTeacher(teacher, () =>
        SessionPage({ params: Promise.resolve({ id: session.id }) }),
      );
      const button = plusMinuteButton(renderToStaticMarkup(page));
      expect(button.includes('disabled=""')).toBe(disabled);
    }
  });
});

describe("ručni upis rezultata", () => {
  it("server odbija decimalan broj i ništa ne upisuje", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "closed");

    for (const score of [6.5, Number.NaN]) {
      await expect(
        asTeacher(teacher, () => setManualScoreAction(session.id, students[0].id, score)),
      ).rejects.toThrow("Rezultat mora biti cijeli broj.");
    }
    expect(await db.select().from(attempts)).toEqual([]);

    await asTeacher(teacher, () => setManualScoreAction(session.id, students[0].id, 6));
    expect(await db.select().from(attempts)).toMatchObject([{ score: 6 }]);
  });
});

describe("tačan odgovor kod povezivanja", () => {
  it("rezultati navode tačne parove, u istom obliku kao odgovor učenika", async () => {
    const { teacher, cls, students, quiz } = await createClassroom();
    const session = await createSession(quiz, cls, "closed");
    const question = quiz.byType.matching;
    await createAttempt(session, students[0], {
      status: "submitted",
      answered: [{ question, value: wrongAnswer(question) }],
    });

    const html = renderToStaticMarkup(
      await asTeacher(teacher, () =>
        ResultsPage({ params: Promise.resolve({ id: session.id }) }),
      ),
    );

    const pairs = "1. ✓ Austrija → Beč  ·  2. ✓ Italija → Rim";
    // Tekst u oblačiću (`<p>`), bez React komentara između čvorova.
    const text = html.replaceAll("<!-- -->", "");
    expect(text).toContain(`Tačan odgovor:</span> ${pairs}</p>`);
    // I u podnožju tabele, i kad niko nije odgovorio na pitanje.
    expect(html).toContain(`title="${pairs}"`);
  });
});
