-- Sample seed data personalized for Elakbp — KBP College, Vashi
-- Safe to re-run due to INSERT OR IGNORE.
-- Image keys remain NULL until we wire R2 uploads in Step 12.

INSERT OR IGNORE INTO settings (id, value) VALUES
  ('site_name', 'Elakbp'),
  ('college_name', 'KBP College, Vashi'),
  ('dept_name', 'Event & Festival Management Department'),
  ('dept_email', 'fest-office@kbpcollegevashi.edu.in'),
  ('takedown_email', 'fest-privacy@kbpcollegevashi.edu.in'),
  ('timezone', 'Asia/Kolkata');

-- Sample fests across the department: 1 active upcoming fest + 1 past archived fest
INSERT OR IGNORE INTO fests (
  id, slug, title, tagline, description, venue,
  starts_at, ends_at, registration_status, status, is_active
) VALUES
  (
    'fest-2027-spring',
    'uday-2027',
    'Uday Annual Fest 2027',
    'Three days of culture, technology, sports, and campus spirit at KBP College, Vashi.',
    'Flagship inter-collegiate festival organized by the Event & Festival Management Department, KBP College, Vashi.',
    'Main Auditorium & Campus Quad, KBP College, Vashi',
    '2027-02-18T03:30:00.000Z',
    '2027-02-20T14:30:00.000Z',
    'open',
    'published',
    1
  ),
  (
    'fest-2026-autumn',
    'tech-utsav-2026',
    'Tech Utsav 2026',
    'Departmental innovation, workshops, and student showcases.',
    'Archived semester festival hosted at KBP College, Vashi.',
    'Seminar Hall & Computer Center, KBP College, Vashi',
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
    'Navi Mumbai Buildathon',
    'technical',
    'Build a working civic or campus utility prototype in 24 hours.',
    '1. Teams of 2 to 4 students with valid college ID cards.\n2. Bring your own laptops and chargers.\n3. All project code must be built during the event window.',
    '1st: ₹25,000 | 2nd: ₹15,000 | Best First-Year Team: ₹5,000',
    'onsite',
    60,
    '2027-02-15T18:29:00.000Z',
    1, 2, 4, 1, 10
  ),
  (
    'evt-battle-of-bands',
    'fest-2027-spring',
    'Swar Tarang: Band Showcase',
    'cultural',
    'Live acoustic and band performances on the main stage.',
    '1. 4 to 7 members per band.\n2. 15 minutes total stage time including soundcheck.\n3. Drum kit and stage monitors provided; carry personal instruments.',
    '1st: ₹20,000 + Trophy | 2nd: ₹10,000',
    'onsite',
    20,
    '2027-02-16T18:29:00.000Z',
    1, 4, 7, 1, 20
  ),
  (
    'evt-futsal-cup',
    'fest-2027-spring',
    'KBP Inter-Dept Futsal Cup',
    'sports',
    'Fast-paced 5-a-side knockout tournament on the turf.',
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
    '1. Open to all students (individual participation).\n2. Valid college ID required at seminar hall entry.',
    'E-Certificate of Participation',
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
    1, 'Day 1 — Opening & Tech',
    'Computer Center Lab 1',
    '2027-02-18T04:30:00.000Z',
    '2027-02-18T14:30:00.000Z'
  ),
  (
    'slot-workshop-1',
    'evt-ui-craft-workshop',
    'fest-2027-spring',
    1, 'Day 1 — Opening & Tech',
    'Seminar Hall A',
    '2027-02-18T08:30:00.000Z',
    '2027-02-18T10:30:00.000Z'
  ),
  (
    'slot-futsal-finals',
    'evt-futsal-cup',
    'fest-2027-spring',
    2, 'Day 2 — Sports & Prelims',
    'College Sports Turf',
    '2027-02-19T04:00:00.000Z',
    '2027-02-19T11:30:00.000Z'
  ),
  (
    'slot-bands-finale',
    'evt-battle-of-bands',
    'fest-2027-spring',
    3, 'Day 3 — Cultural Finale',
    'Main Auditorium Stage',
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
    'Registrations for Uday Annual Fest 2027 at KBP College, Vashi are now open.',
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

-- Sample council members across academic years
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
    'convener-fest@kbpcollegevashi.edu.in',
    10, 1
  ),
  (
    'cm-senior-1',
    'Rohan Kulkarni',
    'Department General Secretary',
    'senior',
    '2026-27',
    'Class of 2027',
    'Document every decision clearly—the junior council after you will thank you.',
    'gensec-fest@kbpcollegevashi.edu.in',
    20, 1
  ),
  (
    'cm-coord-1',
    'Meera Nair',
    'Technical Events Lead',
    'coordinator',
    '2026-27',
    'Class of 2028',
    'Great fests run on clear rules, fair judging, and teamwork.',
    'tech-fest@kbpcollegevashi.edu.in',
    30, 1
  ),
  (
    'cm-past-1',
    'Kabir Sharma',
    'Former Cultural Secretary',
    'senior',
    '2025-26',
    'Class of 2026',
    'Keep the archive alive—those memories mean everything after graduation.',
    'fest-office@kbpcollegevashi.edu.in',
    10, 1
  );
