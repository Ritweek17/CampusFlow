-- CampusFlow production seed migration 0002.
-- User accounts and demo queue activity are seeded at runtime using private bootstrap secrets.

INSERT OR IGNORE INTO services (id, name, code_prefix, description, default_service_sec, rolling_avg_sec, opening_hours, next_open_label, is_active) VALUES
  ('svc_doc', 'Document Verification', 'DOC', 'Admission transcripts, migration certificates, and semester marksheet attestation.', 210, 195, '09:30 AM – 04:30 PM', 'Opens 09:30 AM IST', 1),
  ('svc_fee', 'Fee Payment', 'FEE', 'Tuition installment receipts, hostel fee challans, and exam form clearance.', 165, 150, '09:30 AM – 03:30 PM', 'Opens 09:30 AM IST', 1),
  ('svc_bon', 'Bonafide Certificate', 'BON', 'Official bonafide letters for bank loans, passport applications, and internships.', 150, 140, '10:00 AM – 04:00 PM', 'Resumes 02:00 PM IST', 1),
  ('svc_sch', 'Scholarship Desk', 'SCH', 'State merit scholarships, NSP renewal verification, and fee-waiver approvals.', 240, 225, '10:30 AM – 02:30 PM', 'Tomorrow 10:30 AM IST', 1);
