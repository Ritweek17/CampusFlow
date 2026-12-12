-- CampusFlow Seed Migration 0002 (PBKDF2-SHA256 100k iterations)
-- Credentials:
--   Admin:  admin@campus.edu  / Admin@123
--   Staff1: staff1@campus.edu / Staff@123
--   Staff2: staff2@campus.edu / Staff@123

INSERT OR IGNORE INTO users (id, name, email, password_hash, role) VALUES
  ('usr_admin_1', 'Dr. Meera Deshmukh', 'admin@campus.edu', 'a1b2c3d4e5f60718293a4b5c6d7e8f90:c04a422bf27be6a6834eb8eda159931b130515f02b82b7cbbccf935b83c713bd', 'ADMIN'),
  ('usr_staff_1', 'Rohan Kulkarni', 'staff1@campus.edu', '11223344556677889900aabbccddeeff:c56bac2ef788f4b6f51f332a9de25a74255c8a31c184fb656ace12371e75604c', 'STAFF'),
  ('usr_staff_2', 'Ananya Nair', 'staff2@campus.edu', 'ffeeddccbbaa00998877665544332211:a15a0d6677141b495589b2281ff7eb54ec790b26c9975663938641007372acdc', 'STAFF');

INSERT OR IGNORE INTO services (id, name, code_prefix, description, default_service_sec, rolling_avg_sec, opening_hours, next_open_label, is_active) VALUES
  ('svc_doc', 'Document Verification', 'DOC', 'Admission transcripts, migration certificates, and semester marksheet attestation.', 210, 195, '09:30 AM – 04:30 PM', 'Opens 09:30 AM IST', 1),
  ('svc_fee', 'Fee Payment', 'FEE', 'Tuition installment receipts, hostel fee challans, and exam form clearance.', 165, 150, '09:30 AM – 03:30 PM', 'Opens 09:30 AM IST', 1),
  ('svc_bon', 'Bonafide Certificate', 'BON', 'Official bonafide letters for bank loans, passport applications, and internships.', 150, 140, '10:00 AM – 04:00 PM', 'Resumes 02:00 PM IST', 1),
  ('svc_sch', 'Scholarship Desk', 'SCH', 'State merit scholarships, NSP renewal verification, and fee-waiver approvals.', 240, 225, '10:30 AM – 02:30 PM', 'Tomorrow 10:30 AM IST', 1);

INSERT OR IGNORE INTO counters (id, name, service_id, current_staff_id, status) VALUES
  ('cnt_1', 'Counter 1', 'svc_doc', 'usr_staff_1', 'OPEN'),
  ('cnt_2', 'Counter 2', 'svc_fee', 'usr_staff_2', 'OPEN'),
  ('cnt_3', 'Counter 3', 'svc_bon', NULL, 'PAUSED'),
  ('cnt_4', 'Counter 4', 'svc_sch', NULL, 'CLOSED');
