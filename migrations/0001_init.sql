-- Migration 0001: Initial schema for College Event & Festival Management Platform
-- D1 enforces foreign key constraints by default.
-- All timestamps are UTC ISO 8601 strings: YYYY-MM-DDTHH:MM:SS.sssZ

-- 1. Site-wide settings
CREATE TABLE settings (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  value TEXT NOT NULL CHECK (length(value) <= 2000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 2. Fests
CREATE TABLE fests (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 2 AND 80),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  tagline TEXT NOT NULL DEFAULT '' CHECK (length(tagline) <= 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  venue TEXT NOT NULL DEFAULT '' CHECK (length(venue) <= 160),
  starts_at TEXT CHECK (starts_at IS NULL OR length(starts_at) <= 32),
  ends_at TEXT CHECK (ends_at IS NULL OR length(ends_at) <= 32),
  poster_key TEXT CHECK (poster_key IS NULL OR length(poster_key) <= 255),
  poster_width INTEGER CHECK (poster_width IS NULL OR poster_width > 0),
  poster_height INTEGER CHECK (poster_height IS NULL OR poster_height > 0),
  poster_bytes INTEGER CHECK (poster_bytes IS NULL OR poster_bytes > 0),
  poster_mime TEXT CHECK (poster_mime IS NULL OR poster_mime IN ('image/webp', 'image/jpeg', 'image/png')),
  registration_status TEXT NOT NULL DEFAULT 'coming_soon'
    CHECK (registration_status IN ('open', 'coming_soon', 'closed')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (is_active = 0 OR status = 'published')
);

CREATE UNIQUE INDEX idx_fests_single_active ON fests(is_active) WHERE is_active = 1;
CREATE INDEX idx_fests_status_starts ON fests(status, starts_at DESC);
CREATE INDEX idx_fests_reg_status ON fests(registration_status);

-- 3. Events
CREATE TABLE events (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  fest_id TEXT NOT NULL REFERENCES fests(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  category TEXT NOT NULL CHECK (category IN ('cultural', 'technical', 'sports', 'workshops')),
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 300),
  rules TEXT NOT NULL DEFAULT '' CHECK (length(rules) <= 8000),
  prizes TEXT NOT NULL DEFAULT '' CHECK (length(prizes) <= 500),
  registration_mode TEXT NOT NULL DEFAULT 'none'
    CHECK (registration_mode IN ('none', 'link', 'onsite')),
  registration_url TEXT CHECK (
    registration_url IS NULL OR
    (length(registration_url) <= 500 AND registration_url LIKE 'https://%')
  ),
  capacity INTEGER CHECK (capacity IS NULL OR capacity >= 1),
  registration_deadline TEXT CHECK (registration_deadline IS NULL OR length(registration_deadline) <= 32),
  is_team_event INTEGER NOT NULL DEFAULT 0 CHECK (is_team_event IN (0, 1)),
  team_size_min INTEGER CHECK (team_size_min IS NULL OR team_size_min >= 1),
  team_size_max INTEGER CHECK (team_size_max IS NULL OR team_size_max >= 1),
  is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (registration_mode != 'link' OR registration_url IS NOT NULL)
);

CREATE INDEX idx_events_fest_pub_sort ON events(fest_id, is_published, sort_order);
CREATE INDEX idx_events_category ON events(category);
CREATE INDEX idx_events_reg_mode ON events(registration_mode);

-- 4. Event schedule slots
CREATE TABLE event_slots (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  fest_id TEXT NOT NULL REFERENCES fests(id) ON DELETE CASCADE,
  day_number INTEGER NOT NULL CHECK (day_number BETWEEN 1 AND 30),
  day_label TEXT NOT NULL DEFAULT '' CHECK (length(day_label) <= 60),
  venue TEXT NOT NULL CHECK (length(venue) BETWEEN 1 AND 160),
  starts_at TEXT NOT NULL CHECK (length(starts_at) <= 32),
  ends_at TEXT NOT NULL CHECK (length(ends_at) <= 32),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_slots_fest_starts ON event_slots(fest_id, starts_at);
CREATE INDEX idx_slots_event_starts ON event_slots(event_id, starts_at);
CREATE INDEX idx_slots_day ON event_slots(fest_id, day_number);

-- 5. Announcements
CREATE TABLE announcements (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  fest_id TEXT REFERENCES fests(id) ON DELETE SET NULL,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 2 AND 280),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'urgent')),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  starts_at TEXT NOT NULL CHECK (length(starts_at) <= 32),
  expires_at TEXT CHECK (expires_at IS NULL OR length(expires_at) <= 32),
  is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_announcements_active ON announcements(is_published, pinned DESC, starts_at DESC);
CREATE INDEX idx_announcements_expires ON announcements(expires_at);
CREATE INDEX idx_announcements_fest ON announcements(fest_id);

-- 6. Council members
CREATE TABLE council_members (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  role TEXT NOT NULL CHECK (length(role) BETWEEN 2 AND 100),
  group_type TEXT NOT NULL CHECK (group_type IN ('faculty', 'senior', 'coordinator')),
  academic_year TEXT NOT NULL CHECK (length(academic_year) BETWEEN 4 AND 20),
  batch_year TEXT NOT NULL DEFAULT '' CHECK (length(batch_year) <= 20),
  quote TEXT NOT NULL DEFAULT '' CHECK (length(quote) <= 280),
  dept_email TEXT NOT NULL DEFAULT '' CHECK (length(dept_email) <= 160),
  portrait_key TEXT CHECK (portrait_key IS NULL OR length(portrait_key) <= 255),
  portrait_thumb_key TEXT CHECK (portrait_thumb_key IS NULL OR length(portrait_thumb_key) <= 255),
  portrait_width INTEGER CHECK (portrait_width IS NULL OR portrait_width > 0),
  portrait_height INTEGER CHECK (portrait_height IS NULL OR portrait_height > 0),
  portrait_bytes INTEGER CHECK (portrait_bytes IS NULL OR portrait_bytes > 0),
  portrait_mime TEXT CHECK (portrait_mime IS NULL OR portrait_mime IN ('image/webp', 'image/jpeg', 'image/png')),
  portrait_consent INTEGER NOT NULL DEFAULT 0 CHECK (portrait_consent IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_council_list ON council_members(is_visible, academic_year DESC, group_type, sort_order);

-- 7. Archive gallery photos
CREATE TABLE gallery_photos (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  fest_id TEXT NOT NULL REFERENCES fests(id) ON DELETE CASCADE,
  image_key TEXT NOT NULL CHECK (length(image_key) BETWEEN 1 AND 255),
  thumb_key TEXT NOT NULL CHECK (length(thumb_key) BETWEEN 1 AND 255),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  mime TEXT NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png')),
  caption TEXT NOT NULL DEFAULT '' CHECK (length(caption) <= 300),
  alt_text TEXT NOT NULL CHECK (length(alt_text) BETWEEN 2 AND 300),
  is_cover INTEGER NOT NULL DEFAULT 0 CHECK (is_cover IN (0, 1)),
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_gallery_fest_cursor ON gallery_photos(fest_id, is_visible, sort_order, id);

-- 8. Rulebook PDFs & documents
CREATE TABLE documents (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  fest_id TEXT NOT NULL REFERENCES fests(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  file_key TEXT NOT NULL CHECK (length(file_key) BETWEEN 1 AND 255),
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  mime TEXT NOT NULL CHECK (mime = 'application/pdf'),
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_documents_fest ON documents(fest_id, is_visible, sort_order);

-- 9. Onsite event registrations
CREATE TABLE registrations (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 160),
  roll_number TEXT NOT NULL CHECK (length(roll_number) BETWEEN 2 AND 40),
  department TEXT NOT NULL CHECK (length(department) BETWEEN 2 AND 80),
  study_year TEXT NOT NULL CHECK (study_year IN ('1st Year', '2nd Year', '3rd Year', '4th Year', 'PG / Other')),
  team_name TEXT NOT NULL DEFAULT '' CHECK (length(team_name) <= 100),
  team_members TEXT NOT NULL DEFAULT '' CHECK (length(team_members) <= 500),
  consent_given INTEGER NOT NULL CHECK (consent_given = 1),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(event_id, email)
);

CREATE UNIQUE INDEX idx_registrations_event_roll ON registrations(event_id, roll_number);
CREATE INDEX idx_registrations_event_status ON registrations(event_id, status, created_at DESC);

-- 10. Public contact & photo-removal inquiries
CREATE TABLE inquiries (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 160),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 2 AND 140),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 5 AND 2000),
  category TEXT NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'registration', 'photo_removal', 'sponsorship')),
  consent_given INTEGER NOT NULL CHECK (consent_given = 1),
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'resolved')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_inquiries_status_created ON inquiries(status, created_at DESC);

-- 11. Admin users
CREATE TABLE admin_users (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  username TEXT NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 50),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 2 AND 100),
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'senior_editor')),
  password_hash TEXT NOT NULL CHECK (length(password_hash) BETWEEN 20 AND 300),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  token_version INTEGER NOT NULL DEFAULT 1 CHECK (token_version >= 1),
  last_login_at TEXT CHECK (last_login_at IS NULL OR length(last_login_at) <= 32),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_admin_users_role_active ON admin_users(role, is_active);

-- 12. Admin sessions
CREATE TABLE sessions (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 16 AND 128),
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL CHECK (length(ip_hash) <= 128),
  user_agent TEXT NOT NULL DEFAULT '' CHECK (length(user_agent) <= 300),
  last_seen_at TEXT NOT NULL CHECK (length(last_seen_at) <= 32),
  expires_at TEXT NOT NULL CHECK (length(expires_at) <= 32),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE INDEX idx_sessions_last_seen ON sessions(last_seen_at);

-- 13. Login brute-force & public POST rate limiting
CREATE TABLE login_attempts (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  scope TEXT NOT NULL CHECK (scope IN ('login_ip', 'login_user', 'register_ip', 'inquiry_ip')),
  attempt_key TEXT NOT NULL CHECK (length(attempt_key) BETWEEN 3 AND 160),
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  window_start TEXT NOT NULL CHECK (length(window_start) <= 32),
  locked_until TEXT CHECK (locked_until IS NULL OR length(locked_until) <= 32),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(scope, attempt_key)
);

CREATE INDEX idx_login_attempts_locked ON login_attempts(locked_until);
CREATE INDEX idx_login_attempts_window ON login_attempts(window_start);

-- 14. Admin audit log
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  actor_id TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  actor_username TEXT NOT NULL CHECK (length(actor_username) BETWEEN 1 AND 50),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 2 AND 80),
  target_type TEXT NOT NULL CHECK (length(target_type) BETWEEN 2 AND 40),
  target_id TEXT CHECK (target_id IS NULL OR length(target_id) <= 64),
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (length(details_json) <= 4000),
  ip_hash TEXT NOT NULL CHECK (length(ip_hash) <= 128),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_audit_created ON audit_log(created_at DESC);
CREATE INDEX idx_audit_actor ON audit_log(actor_id);
CREATE INDEX idx_audit_target ON audit_log(target_type, target_id);
