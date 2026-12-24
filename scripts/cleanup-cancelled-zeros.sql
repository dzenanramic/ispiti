-- Nule koje je stara verzija upisala učenicima kad je nastavnik otkazao test
-- prije početka (P1-01). Prije pokretanja napravi rezervnu kopiju baze.
--
--   psql "<url baze>" -f scripts/cleanup-cancelled-zeros.sql
--
-- Ovako skripta samo PRIKAŽE redove i sve poništi (`rollback` na kraju).
-- Kad pregledaš spisak, zamijeni `rollback` sa `commit` i pokreni ponovo.
--
-- Diraju se samo netaknute nule: bez bodova, bez ručne ocjene i bez odgovora,
-- u testu koji nikad nije pokrenut. Rezultat koji je nastavnik kasnije ručno
-- ispravio ostaje. Izuzetak: ručno upisana 0 se ne razlikuje od automatske.
\set ON_ERROR_STOP on
begin;

with removed as (
  delete from attempts a
  using sessions s
  where s.id = a.session_id
    and s.status = 'closed'
    and s.started_at is null
    and a.status = 'submitted'
    and a.submit_reason = 'closed'
    and a.score = 0
    and a.grade_override is null
    and not exists (select 1 from answers w where w.attempt_id = a.id)
  returning a.id, a.session_id, a.student_id, a.submitted_at
)
select s.code, c.name as odjeljenje, q.title as kviz, st.name as ucenik, r.submitted_at
from removed r
join sessions s on s.id = r.session_id
join classes c on c.id = s.class_id
join quizzes q on q.id = s.quiz_id
join students st on st.id = r.student_id
order by r.submitted_at, st.name;

rollback;
