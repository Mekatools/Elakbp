-- Sample seed data for testing (safe to re-run due to INSERT OR IGNORE).
-- Portraits and posters are NULL here so initials placeholders show until we test R2 uploads.

INSERT OR IGNORE INTO settings (id, value) VALUES
  ('college_name', 'Your College Name'),
  ('dept_name', 'Department of Events & Student Festivals'),
  ('dept_email', 'fest-office@college.edu'),
  ('takedown_email', 'fest-privacy@college.edu'),
  ('timezone', 'Asia/Kolkata');

-- 1 Active upcoming fest + 1 Past archived fest
INSERT OR IGNORE INTO fests (
  id, slug, title, tagline, description, venue,
  starts_at, ends_at, registration_status, status, is_active
) VALUES
  (
    'fest-2027-spring',
    'spring-fest-2027',
    'Annual Cultural & Tech Fest 2027',
    'Three days of music, code, craft, and campus energy.',
    'Flagship inter-college festival hosted by the Event & Festival Management Department.',
    'Main Auditorium & Central Quad',
    '2027-02-18T03:30:00.000Z',
    '2027-02-20T14:30:00.000Z',
    'open',
    'published',
    1
  ),
  (
    'fest-2026-autumn',
    'autumn-arts-2026',
    'Autumn Arts & Innovation Meet 2026',
    'Celebrating creativity across engineering, arts, and athletics.',
    'Previous semester showcase hosted across the Central Lawn.',
    'Central Lawn & Seminar Hall B',
    '2026-10-15T03:30:00.000Z',
    '2026-10-17T14:30:00.000Z',
    'closed',
    'archived',
    0
  );

-- Sample events for the active fest
INSERT OR IGNORE INTO events (
  id, fest_id, title, category, summary, rules, prizes,
  registration_mode, capacity, registration_deadline,
  is_team_event, team_size_min, team_size_max, is_published, sort_order
) VALUES
  (
    'evt-hackathon-24h',
    'fest-2027-spring',
    'Campus Buildathon 24H',
    'technical',
    'Build a working campus utility prototype in 24 hours.',
    '1. Teams of 2 to 4 students from any recognized college.\n2. Bring your own laptops and valid college ID.\n3. All code must be written during the event window; open-source libraries are allowed.',
    '1st: ₹25,000 | 2nd: ₹15,000 | Best Freshman Team: ₹5,000',
    'onsite',
    60,
    '2027-02-15T18:29:00.000Z',
    1, 2, 4, 1, 10
  ),
  (
    'evt-battle-of-bands',
    'fest-2027-spring',
    'Amplify: Battle of Bands',
    'cultural',
    'Live original and cover sets under the amphitheatre lights.',
    '1. 4 to 7 members per band.\n2. 15 minutes total stage time including soundcheck.\n3. Drum kit and stage monitors provided; bring personal instruments.',
    '1st: ₹20,000 + Studio Session | 2nd: ₹10,000',
    'onsite',
    20,
    '2027-02-16T18:29:00.000Z',
    1, 4, 7, 1, 20
  ),
  (
    'evt-futsal-cup',
    'fest-2027-spring',
    'Inter-Dept Futsal Cup',
    'sports',
    'Fast-paced 5-a-side knockout tournament.',
    '1. 5 players on court + up to 3 rolling substitutes.\n2. Non-marking sports shoes mandatory.\n3. Referee decisions are final.',
    'Winners Trophy + Medals + ₹12,000',
    'onsite',
    32,
    '2027-02-14T18:29:00.000Z',
    1, 5, 8, 1, 30
  ),
  (
    'evt-ui-craft-workshop',
    'fest-2027-spring',
    'Design Systems & Accessibility Workshop',
    'workshops',
    'Hands-on 2-hour session on accessible web typography and layout.',
    '1. Open to all students (individual participation).\n2. No prior design software required; browser-based tools only.',
    'Certificate of Completion',
    'none',
    80,
    NULL,
    0, 1, 1, 1, 40
  );

-- Sample schedule slots
INSERT OR IGNORE INTO event_slots (
  id, event_id, fest_id, day_number, day_label, venue, starts_at, ends_at
) VALUES
  (
    'slot-hack-start',
    'evt-hackathon-24h',
    'fest-2027-spring',
    1, 'Day 1 — Opening & Build',
    'Innovation Lab (Block C)',
    '2027-02-18T04:30:00.000Z',
    '2027-02-18T14:30:00.000Z'
  ),
  (
    'slot-workshop-1',
    'evt-ui-craft-workshop',
    'fest-2027-spring',
    1, 'Day 1 — Opening & Build',
    'Seminar Hall A',
    '2027-02-18T08:30:00.000Z',
    '2027-02-18T10:30:00.000Z'
  ),
  (
    'slot-futsal-finals',
    'evt-futsal-cup',
    'fest-2027-spring',
    2, 'Day 2 — Prelims & Sports',
    'Sports Complex Court 1',
    '2027-02-19T04:00:00.000Z',
    '2027-02-19T11:30:00.000Z'
  ),
  (
    'slot-bands-finale',
    'evt-battle-of-bands',
    'fest-2027-spring',
    3, 'Day 3 — Cultural Finale',
    'Open Air Amphitheatre',
    '2027-02-20T11:30:00.000Z',
    '2027-02-20T14:30:00.000Z'
  );

-- Sample announcements
INSERT OR IGNORE INTO announcements (
  id, fest_id, message, severity, pinned, starts_at, expires_at, is_published
) VALUES
  (
    'ann-reg-open',
    'fest-2027-spring',
    'Early-bird registrations for Spring Fest 2027 are now open across all 4 tracks.',
    'info',
    1,
    '2026-12-01T00:00:00.000Z',
    '2027-02-21T00:00:00.000Z',
    1
  ),
  (
    'ann-id-card',
    'fest-2027-spring',
    'Carry a valid college photo ID for entry at all Main Auditorium and Lab venues.',
    'urgent',
    0,
    '2026-12-01T00:00:00.000Z',
    '2027-02-21T00:00:00.000Z',
    1
  );

-- Sample council members (current + 1 past year so collapse behavior can be tested)
INSERT OR IGNORE INTO council_members (
  id, name, role, group_type, academic_year, batch_year, quote, dept_email, sort_order, is_visible
) VALUES
  (
    'cm-faculty-1',
    'Dr. Ananya Deshmukh',
    'Faculty Convener',
    'faculty',
    '2026-27',
    'Faculty',
    'Student-led festivals teach planning, empathy, and grace under pressure.',
    'convener-fest@college.edu',
    10, 1
  ),
  (
    'cm-senior-1',
    'Rohan Kulkarni',
    'Festival General Secretary',
    'senior',
    '2026-27',
    'Class of 2027',
    'Document every decision clearly—the team after you will thank you for it.',
    'gensec-fest@college.edu',
    20, 1
  ),
  (
    'cm-coord-1',
    'Meera Nair',
    'Technical Events Lead',
    'coordinator',
    '2026-27',
    'Class of 2028',
    'Great hackathons run on clear rules, fair judging, and good coffee.',
    'tech-fest@college.edu',
    30, 1
  ),
  (
    'cm-past-1',
    'Kabir Sharma',
    'Former Cultural Secretary',
    'senior',
    '2025-26',
    'Class of 2026',
    'Keep the archive alive—those photos mean everything after graduation.',
    'fest-office@college.edu',
    10, 1
  );
