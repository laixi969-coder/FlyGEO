// Server-only super admin identity. Never import from client components so the
// real administrator email is never embedded into public browser bundles.
export function staffEmail(): string {
  return process.env.FLYGEO_ADMIN_EMAIL?.trim() || "66445039@qq.com";
}

export function isStaffEmail(email: string): boolean {
  return email.trim().toLowerCase() === staffEmail().toLowerCase();
}
