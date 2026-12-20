ALTER TABLE ONLY public.check_in_log
    DROP CONSTRAINT check_in_log_event_id_fkey;

ALTER TABLE ONLY public.check_in_log
    ADD CONSTRAINT check_in_log_event_id_fkey
    FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.registrations
    DROP CONSTRAINT registrations_event_id_fkey;

ALTER TABLE ONLY public.registrations
    ADD CONSTRAINT registrations_event_id_fkey
    FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;
