/**
 * Pomoćni alati za integracijske testove. Test fajl ide u
 * `tests/integration/*.test.ts` i uvozi sve odavde:
 *
 *   beforeEach(resetDb);
 *
 *   it("...", async () => {
 *     const { teacher, cls, students, quiz } = await createClassroom();
 *     const session = await createSession(quiz, cls, "active");
 *     const { body } = await join(session.code, students[0].id);
 *     await answer(body.token!, quiz.byType.tf.id, correctAnswer(quiz.byType.tf));
 *     await asTeacher(teacher, () => closeSessionAction(session.id));
 *   });
 *
 * - `fixtures.ts`: nastavnik, admin, odjeljenje, učenici, kviz sa svim tipovima
 *   pitanja, sesija u bilo kojem stanju, pokušaj.
 * - `actors.ts`: `asTeacher`, `redirectOf`, `formData`.
 * - `routes.ts`: `callRoute` i prečice za studentske i nastavničke rute.
 * - `revalidatePath` je `vi.fn()` (za `toHaveBeenCalledWith`).
 *
 * Pokretanje: `npm run test:integration`; baza se zadaje sa
 * `TEST_DATABASE_URL` (vidi README).
 */
export * from "./actors";
export * from "./db";
export * from "./fixtures";
export * from "./routes";
export { revalidatePath } from "./next-mocks";
