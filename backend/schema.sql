CREATE TABLE beds (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  care_level TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available', 'reserved', 'occupied', 'maintenance')),
  reservation_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_beds_status ON beds(status);
CREATE INDEX idx_beds_reservation ON beds(reservation_id);

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  applicant_name TEXT NOT NULL,
  applicant_phone TEXT NOT NULL,
  elder_name TEXT NOT NULL,
  elder_age INTEGER NOT NULL,
  care_level TEXT NOT NULL,
  bed_id TEXT,
  deposit_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (
    status IN (
      'draft',
      'submitted',
      'reception_approved',
      'nurse_approved',
      'deposit_confirmed',
      'rejected',
      'withdrawn'
    )
  ),
  reject_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (bed_id) REFERENCES beds(id)
);

CREATE INDEX idx_reservations_status ON reservations(status);
CREATE INDEX idx_reservations_bed ON reservations(bed_id);

CREATE TABLE reservation_attachments (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  FOREIGN KEY (reservation_id) REFERENCES reservations(id)
);

CREATE INDEX idx_attachments_reservation ON reservation_attachments(reservation_id);

CREATE TABLE reservation_history (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (reservation_id) REFERENCES reservations(id)
);

CREATE INDEX idx_history_reservation ON reservation_history(reservation_id);
CREATE INDEX idx_history_created_at ON reservation_history(created_at);

INSERT INTO beds (id, room, code, care_level, status, reservation_id, updated_at) VALUES
('bed-101-a', '101', '101-A', 'low', 'available', NULL, '2026-06-18T08:00:00.000Z'),
('bed-101-b', '101', '101-B', 'medium', 'reserved', 'res-1001', '2026-06-18T08:20:00.000Z'),
('bed-102-a', '102', '102-A', 'medium', 'occupied', 'res-1002', '2026-06-18T08:25:00.000Z'),
('bed-201-a', '201', '201-A', 'high', 'available', NULL, '2026-06-18T08:00:00.000Z'),
('bed-201-b', '201', '201-B', 'high', 'maintenance', NULL, '2026-06-18T08:00:00.000Z');

INSERT INTO reservations (
  id, applicant_name, applicant_phone, elder_name, elder_age, care_level, bed_id,
  deposit_amount, status, reject_reason, version, created_at, updated_at
) VALUES
('res-1001', 'Zhang Mei', '13800000001', 'Li Guoqing', 78, 'medium', 'bed-101-b', 3000, 'submitted', NULL, 1, '2026-06-18T08:10:00.000Z', '2026-06-18T08:20:00.000Z'),
('res-1002', 'Wang Qiang', '13800000002', 'Wang Shuying', 83, 'medium', 'bed-102-a', 3000, 'deposit_confirmed', NULL, 3, '2026-06-17T03:20:00.000Z', '2026-06-18T08:25:00.000Z');

INSERT INTO reservation_attachments (id, reservation_id, name, kind, uploaded_at) VALUES
('att-1001-a', 'res-1001', 'id-card.jpg', 'identity', '2026-06-18T08:10:00.000Z'),
('att-1001-b', 'res-1001', 'health-report.pdf', 'health', '2026-06-18T08:11:00.000Z'),
('att-1002-a', 'res-1002', 'deposit-receipt.pdf', 'deposit', '2026-06-18T08:23:00.000Z');

INSERT INTO reservation_history (id, reservation_id, actor_role, actor_name, action, from_status, to_status, note, created_at) VALUES
('his-1001-a', 'res-1001', 'family', 'Zhang Mei', 'submit', NULL, 'submitted', '提交床位预约并预占 101-B', '2026-06-18T08:20:00.000Z'),
('his-1002-a', 'res-1002', 'reception', 'Front Desk A', 'approve', 'submitted', 'reception_approved', '资料齐全，进入护理评估', '2026-06-17T06:00:00.000Z'),
('his-1002-b', 'res-1002', 'nurse', 'Head Nurse', 'approve', 'reception_approved', 'nurse_approved', '护理等级确认为 medium', '2026-06-17T07:00:00.000Z'),
('his-1002-c', 'res-1002', 'finance', 'Finance A', 'confirm_deposit', 'nurse_approved', 'deposit_confirmed', '押金已确认，床位转为入住', '2026-06-18T08:25:00.000Z');
