export const STUDENT_PROFILE_STORAGE_KEY = 'campusflow_student_profile';

export interface SavedStudentProfile {
  studentIdentifier: string;
  studentName?: string;
}

export function getSavedStudentProfile(): SavedStudentProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STUDENT_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const id = typeof obj.studentIdentifier === 'string' ? obj.studentIdentifier.trim() : '';
    if (!id) return null;
    const name = typeof obj.studentName === 'string' ? obj.studentName.trim() : '';
    return {
      studentIdentifier: id,
      studentName: name || undefined,
    };
  } catch {
    return null;
  }
}

export function saveStudentProfile(studentIdentifier: string, studentName?: string): void {
  if (typeof window === 'undefined') return;
  const cleanId = studentIdentifier.trim().toUpperCase();
  if (!cleanId) return;
  const cleanName = studentName?.trim() || undefined;
  try {
    localStorage.setItem(
      STUDENT_PROFILE_STORAGE_KEY,
      JSON.stringify({
        studentIdentifier: cleanId,
        ...(cleanName ? { studentName: cleanName } : {}),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSavedStudentProfile(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STUDENT_PROFILE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
