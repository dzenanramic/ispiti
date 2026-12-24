import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createClassroom, createSession, join, resetDb } from "./helpers";

// Brojači limita žive u modulu do kraja fajla, pa svaki test koristi svoju adresu.
describe("limit ulaza po IP adresi", () => {
  beforeEach(resetDb);

  it("60 učenika sa iste adrese ulazi istovremeno", async () => {
    const { cls, students, quiz } = await createClassroom(60);
    const session = await createSession(quiz, cls, "lobby");

    const results = await Promise.all(
      students.map((student) => join(session.code, student.id, { ip: "203.0.113.10" })),
    );

    expect(results.map((result) => result.status)).toEqual(Array(60).fill(200));
    expect(new Set(results.map((result) => result.body.token)).size).toBe(60);
    expect(new Set(results.map((result) => result.deviceToken)).size).toBe(60);
  });

  it("201. zahtjev u istom prozoru dobija 429", async () => {
    const { cls, students, quiz } = await createClassroom(1);
    const session = await createSession(quiz, cls, "lobby");
    const ip = "203.0.113.11";
    const deviceToken = randomUUID();

    // Ponovljeni ulaz istog uređaja je dozvoljen i broji se u limit.
    for (let request = 1; request <= 200; request += 1) {
      const { status } = await join(session.code, students[0].id, { ip, deviceToken });
      expect(status, `zahtjev ${request}`).toBe(200);
    }
    const limited = await join(session.code, students[0].id, { ip, deviceToken });
    expect(limited.status).toBe(429);

    // Druga adresa nije pogođena.
    const other = await join(session.code, students[0].id, { ip: "203.0.113.12", deviceToken });
    expect(other.status).toBe(200);
  });
});
