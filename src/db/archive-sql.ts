/**
 * An archived project (status "completed") is read only: nothing can be added to, changed in or removed from its tasks,
 * notes, QRT, files and so on. The lock is in the database itself, so it holds whoever asks and from wherever. The
 * project row itself stays editable: that is how it is reopened. Run once at start-up; safe to run again.
 */
export const ARCHIVE_SQL = `
CREATE OR REPLACE FUNCTION frx_block_archived() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
DECLARE pid integer;
BEGIN
  IF TG_OP = 'DELETE' THEN pid := OLD.project_id; ELSE pid := NEW.project_id; END IF;
  IF pid IS NOT NULL AND EXISTS (SELECT 1 FROM projects WHERE id = pid AND status = 'completed') THEN
    RAISE EXCEPTION 'project.archived' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$f$;
DO $f$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_tasks','project_schedules','calendar_events','documents','rfis','change_orders','daily_logs','punch_items','safety_incidents','project_reports','task_notes','task_checklist','task_dependencies','project_notes','project_qrt','project_attachments','note_comments','form_entries']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'project_id') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS frx_archived_lock ON %I', t);
      EXECUTE format('CREATE TRIGGER frx_archived_lock BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION frx_block_archived()', t);
    END IF;
  END LOOP;
END
$f$;
`;
