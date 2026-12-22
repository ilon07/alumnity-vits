CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS team_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS team_limit integer;

ALTER TABLE public.events
    DROP CONSTRAINT IF EXISTS events_team_limit_check;

ALTER TABLE public.events
    ADD CONSTRAINT events_team_limit_check
    CHECK (team_limit IS NULL OR team_limit > 0);

DROP FUNCTION IF EXISTS public.get_events_with_availability();

CREATE FUNCTION public.get_events_with_availability()
RETURNS TABLE(
    id integer,
    name text,
    venue text,
    description text,
    event_date timestamp with time zone,
    price numeric,
    capacity integer,
    team_enabled boolean,
    team_limit integer,
    banner_url text,
    status public.event_status,
    created_by uuid,
    closed_at timestamp with time zone,
    registered integer,
    available integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        e.id,
        e.name,
        e.venue,
        e.description,
        e.event_date,
        e.price,
        e.capacity,
        e.team_enabled,
        e.team_limit,
        e.banner_url,
        e.status,
        e.created_by,
        e.closed_at,
        count(r.id) FILTER (
            WHERE r.attendee_status <> 'cancelled'
        )::integer AS registered,
        CASE
            WHEN e.capacity IS NULL THEN NULL
            ELSE greatest(
                e.capacity - count(r.id) FILTER (
                    WHERE r.attendee_status <> 'cancelled'
                )::integer,
                0
            )
        END AS available
    FROM public.events e
    LEFT JOIN public.registrations r ON r.event_id = e.id
    GROUP BY e.id
    ORDER BY e.event_date ASC;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM vault.decrypted_secrets
        WHERE name = 'team_invite_key'
    ) THEN
        PERFORM vault.create_secret(
            encode(extensions.gen_random_bytes(32), 'hex'),
            'team_invite_key',
            'Encryption key for team invite codes'
        );
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.teams (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
    name text NOT NULL,
    captain_user_id uuid NOT NULL REFERENCES public.users(id),
    invite_code_hash bytea NOT NULL,
    invite_code_encrypted bytea NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT teams_name_check CHECK (length(btrim(name)) BETWEEN 2 AND 80),
    CONSTRAINT teams_id_event_uniq UNIQUE (id, event_id)
);

CREATE TABLE IF NOT EXISTS public.team_members (
    team_id integer NOT NULL,
    event_id integer NOT NULL,
    user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id),
    CONSTRAINT team_members_event_user_uniq UNIQUE (event_id, user_id),
    CONSTRAINT team_members_team_event_fk
        FOREIGN KEY (team_id, event_id)
        REFERENCES public.teams(id, event_id)
        ON DELETE CASCADE,
    CONSTRAINT team_members_event_fk
        FOREIGN KEY (event_id)
        REFERENCES public.events(id)
        ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS teams_event_name_lower_uniq
    ON public.teams(event_id, lower(name));

CREATE UNIQUE INDEX IF NOT EXISTS teams_event_invite_hash_uniq
    ON public.teams(event_id, invite_code_hash);

ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams FORCE ROW LEVEL SECURITY;
ALTER TABLE public.team_members FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.teams FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.team_members FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.teams_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.team_invite_key()
RETURNS bytea
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT decode(decrypted_secret, 'hex')
    FROM vault.decrypted_secrets
    WHERE name = 'team_invite_key'
    LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.team_normalize_code(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

CREATE OR REPLACE FUNCTION public.team_hash_code(p_code text)
RETURNS bytea
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT extensions.digest(
        convert_to(public.team_normalize_code(p_code), 'UTF8'),
        'sha256'
    )
$$;

CREATE OR REPLACE FUNCTION public.team_encrypt_code(p_code text)
RETURNS bytea
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT extensions.encrypt(
        convert_to(public.team_normalize_code(p_code), 'UTF8'),
        public.team_invite_key(),
        'aes'
    )
$$;

CREATE OR REPLACE FUNCTION public.team_decrypt_code(p_encrypted bytea)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT convert_from(
        extensions.decrypt(p_encrypted, public.team_invite_key(), 'aes'),
        'UTF8'
    )
$$;

REVOKE ALL ON FUNCTION public.team_invite_key() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.team_normalize_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.team_hash_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.team_encrypt_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.team_decrypt_code(bytea) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_team(p_event_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_team public.teams%ROWTYPE;
    v_limit integer;
    v_is_captain boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.registrations r
        WHERE r.event_id = p_event_id
          AND r.user_id = v_uid
          AND r.attendee_status <> 'cancelled'
    ) THEN
        RETURN NULL;
    END IF;

    SELECT t.*
    INTO v_team
    FROM public.teams t
    JOIN public.team_members tm
      ON tm.team_id = t.id
     AND tm.event_id = t.event_id
    WHERE t.event_id = p_event_id
      AND tm.user_id = v_uid
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT e.team_limit
    INTO v_limit
    FROM public.events e
    WHERE e.id = p_event_id;

    v_is_captain := v_team.captain_user_id = v_uid;

    RETURN jsonb_build_object(
        'id', v_team.id,
        'event_id', v_team.event_id,
        'name', v_team.name,
        'captain_user_id', v_team.captain_user_id,
        'is_captain', v_is_captain,
        'invite_code',
            CASE
                WHEN v_is_captain THEN public.team_decrypt_code(v_team.invite_code_encrypted)
                ELSE NULL
            END,
        'member_limit', v_limit,
        'members', (
            SELECT COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'user_id', u.id,
                        'first_name', u.first_name,
                        'last_name', u.last_name,
                        'is_captain', v_team.captain_user_id = u.id,
                        'joined_at', tm.joined_at
                    )
                    ORDER BY tm.joined_at, tm.user_id
                ),
                '[]'::jsonb
            )
            FROM public.team_members tm
            JOIN public.users u ON u.id = tm.user_id
            WHERE tm.team_id = v_team.id
              AND tm.event_id = p_event_id
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_team(p_event_id integer, p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_event public.events%ROWTYPE;
    v_name text;
    v_team_id integer;
    v_code text;
    v_hash bytea;
    v_encrypted bytea;
    v_attempt integer := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT v_event.team_enabled THEN
        RAISE EXCEPTION 'teams are not enabled for this event' USING ERRCODE = 'P0001';
    END IF;
    IF v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'event is closed' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.registrations r
        WHERE r.event_id = p_event_id
          AND r.user_id = v_uid
          AND r.attendee_status <> 'cancelled'
    ) THEN
        RAISE EXCEPTION 'register for the event before creating a team' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.team_members tm
        WHERE tm.event_id = p_event_id
          AND tm.user_id = v_uid
    ) THEN
        RAISE EXCEPTION 'you already belong to a team for this event' USING ERRCODE = 'P0001';
    END IF;

    v_name := btrim(p_name);
    IF length(v_name) < 2 OR length(v_name) > 80 THEN
        RAISE EXCEPTION 'team name must be between 2 and 80 characters' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.teams t
        WHERE t.event_id = p_event_id
          AND lower(t.name) = lower(v_name)
    ) THEN
        RAISE EXCEPTION 'a team with this name already exists' USING ERRCODE = 'P0001';
    END IF;

    LOOP
        v_code := upper(encode(extensions.gen_random_bytes(8), 'hex'));
        v_hash := public.team_hash_code(v_code);
        v_encrypted := public.team_encrypt_code(v_code);

        BEGIN
            INSERT INTO public.teams (
                event_id, name, captain_user_id, invite_code_hash, invite_code_encrypted
            )
            VALUES (
                p_event_id, v_name, v_uid, v_hash, v_encrypted
            )
            RETURNING id INTO v_team_id;
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            v_attempt := v_attempt + 1;
            IF v_attempt >= 5 THEN
                RAISE;
            END IF;
        END;
    END LOOP;

    INSERT INTO public.team_members (team_id, event_id, user_id)
    VALUES (v_team_id, p_event_id, v_uid);

    RETURN public.get_my_team(p_event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.join_team_by_code(p_event_id integer, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_event public.events%ROWTYPE;
    v_team public.teams%ROWTYPE;
    v_code text;
    v_count integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT v_event.team_enabled THEN
        RAISE EXCEPTION 'teams are not enabled for this event' USING ERRCODE = 'P0001';
    END IF;
    IF v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'event is closed' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.registrations r
        WHERE r.event_id = p_event_id
          AND r.user_id = v_uid
          AND r.attendee_status <> 'cancelled'
    ) THEN
        RAISE EXCEPTION 'register for the event before joining a team' USING ERRCODE = 'P0001';
    END IF;

    v_code := public.team_normalize_code(p_code);
    IF length(v_code) <> 16 THEN
        RAISE EXCEPTION 'enter a valid 16-character team code' USING ERRCODE = 'P0001';
    END IF;

    SELECT t.*
    INTO v_team
    FROM public.teams t
    WHERE t.event_id = p_event_id
      AND t.invite_code_hash = public.team_hash_code(v_code)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'team code not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.team_members tm
        WHERE tm.event_id = p_event_id
          AND tm.user_id = v_uid
    ) THEN
        RAISE EXCEPTION 'you already belong to a team for this event' USING ERRCODE = 'P0001';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.team_members tm
    WHERE tm.team_id = v_team.id;

    IF v_event.team_limit IS NOT NULL AND v_count >= v_event.team_limit THEN
        RAISE EXCEPTION 'this team is full' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.team_members (team_id, event_id, user_id)
    VALUES (v_team.id, p_event_id, v_uid);

    RETURN public.get_my_team(p_event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rotate_team_invite(p_team_id integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_team public.teams%ROWTYPE;
    v_event public.events%ROWTYPE;
    v_code text;
    v_hash bytea;
    v_encrypted bytea;
    v_attempt integer := 0;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_team
    FROM public.teams
    WHERE id = p_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'team not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_team.captain_user_id <> v_uid THEN
        RAISE EXCEPTION 'only the captain can change the team code' USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = v_team.event_id
    FOR UPDATE;

    IF NOT v_event.team_enabled OR v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'team management is closed' USING ERRCODE = 'P0001';
    END IF;

    LOOP
        v_code := upper(encode(extensions.gen_random_bytes(8), 'hex'));
        v_hash := public.team_hash_code(v_code);
        v_encrypted := public.team_encrypt_code(v_code);

        BEGIN
            UPDATE public.teams
            SET invite_code_hash = v_hash,
                invite_code_encrypted = v_encrypted,
                updated_at = now()
            WHERE id = p_team_id;
            EXIT;
        EXCEPTION WHEN unique_violation THEN
            v_attempt := v_attempt + 1;
            IF v_attempt >= 5 THEN
                RAISE;
            END IF;
        END;
    END LOOP;

    RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.rename_team(p_team_id integer, p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_team public.teams%ROWTYPE;
    v_event public.events%ROWTYPE;
    v_name text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_team
    FROM public.teams
    WHERE id = p_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'team not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_team.captain_user_id <> v_uid THEN
        RAISE EXCEPTION 'only the captain can rename the team' USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = v_team.event_id
    FOR UPDATE;

    IF NOT v_event.team_enabled OR v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'team management is closed' USING ERRCODE = 'P0001';
    END IF;

    v_name := btrim(p_name);
    IF length(v_name) < 2 OR length(v_name) > 80 THEN
        RAISE EXCEPTION 'team name must be between 2 and 80 characters' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.teams t
        WHERE t.event_id = v_team.event_id
          AND t.id <> p_team_id
          AND lower(t.name) = lower(v_name)
    ) THEN
        RAISE EXCEPTION 'a team with this name already exists' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.teams
    SET name = v_name,
        updated_at = now()
    WHERE id = p_team_id;

    RETURN public.get_my_team(v_team.event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_team_captain(
    p_team_id integer,
    p_target_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_team public.teams%ROWTYPE;
    v_event public.events%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_team
    FROM public.teams
    WHERE id = p_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'team not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_team.captain_user_id <> v_uid THEN
        RAISE EXCEPTION 'only the captain can transfer captainship' USING ERRCODE = '42501';
    END IF;
    IF p_target_user_id = v_uid THEN
        RAISE EXCEPTION 'choose another team member' USING ERRCODE = 'P0001';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = v_team.event_id
    FOR UPDATE;

    IF NOT v_event.team_enabled OR v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'team management is closed' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.team_members tm
        JOIN public.registrations r
          ON r.event_id = tm.event_id
         AND r.user_id = tm.user_id
        WHERE tm.team_id = p_team_id
          AND tm.user_id = p_target_user_id
          AND r.attendee_status <> 'cancelled'
    ) THEN
        RAISE EXCEPTION 'target user is not a registered team member' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.teams
    SET captain_user_id = p_target_user_id,
        updated_at = now()
    WHERE id = p_team_id;

    RETURN public.get_my_team(v_team.event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_team(p_team_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_team public.teams%ROWTYPE;
    v_event public.events%ROWTYPE;
    v_count integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT *
    INTO v_team
    FROM public.teams
    WHERE id = p_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'team not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.team_members tm
        WHERE tm.team_id = p_team_id
          AND tm.user_id = v_uid
    ) THEN
        RAISE EXCEPTION 'you are not a member of this team' USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_event
    FROM public.events
    WHERE id = v_team.event_id
    FOR UPDATE;

    IF NOT v_event.team_enabled OR v_event.status <> 'listed'::public.event_status THEN
        RAISE EXCEPTION 'team management is closed' USING ERRCODE = 'P0001';
    END IF;

    SELECT count(*)
    INTO v_count
    FROM public.team_members tm
    WHERE tm.team_id = p_team_id;

    IF v_team.captain_user_id = v_uid AND v_count > 1 THEN
        RAISE EXCEPTION 'transfer captainship before leaving' USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM public.team_members
    WHERE team_id = p_team_id
      AND user_id = v_uid;

    IF v_count = 1 THEN
        DELETE FROM public.teams WHERE id = p_team_id;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_registration(p_registration_id integer)
RETURNS public.registrations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_reg public.registrations%ROWTYPE;
    v_status public.event_status;
BEGIN
    SELECT *
    INTO v_reg
    FROM public.registrations
    WHERE id = p_registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'registration not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_reg.user_id <> auth.uid() AND coalesce(public.auth_role(), '') <> 'admin' THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    IF v_reg.attendee_status = 'checked_in' THEN
        RAISE EXCEPTION 'already checked in' USING ERRCODE = 'P0001';
    END IF;
    IF v_reg.attendee_status = 'cancelled' THEN
        RETURN v_reg;
    END IF;

    SELECT status
    INTO v_status
    FROM public.events
    WHERE id = v_reg.event_id;

    IF v_status = 'closed' AND coalesce(public.auth_role(), '') <> 'admin' THEN
        RAISE EXCEPTION 'event is closed' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.teams t
        WHERE t.event_id = v_reg.event_id
          AND t.captain_user_id = v_reg.user_id
    ) THEN
        RAISE EXCEPTION 'transfer captainship before cancelling registration'
            USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM public.team_members
    WHERE event_id = v_reg.event_id
      AND user_id = v_reg.user_id;

    UPDATE public.registrations
    SET attendee_status = 'cancelled'
    WHERE id = p_registration_id
    RETURNING * INTO v_reg;

    RETURN v_reg;
END;
$$;

DROP TRIGGER IF EXISTS users_prevent_self_role_change_trg ON public.users;

CREATE TRIGGER users_prevent_self_role_change_trg
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.prevent_self_role_change();

REVOKE ALL ON FUNCTION public.get_my_team(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_team(integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_team_by_code(integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rename_team(integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rotate_team_invite(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_team_captain(integer, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_team(integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_my_team(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_team(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_team_by_code(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rename_team(integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_team_invite(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_team_captain(integer, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_team(integer) TO authenticated;
