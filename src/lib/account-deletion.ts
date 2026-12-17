export const ACCOUNT_DELETION_PATH = '/delete-account';
export const DELETION_SUBJECT = 'Ilm AI account deletion request';

export function deletionContactEmail(value?: string): string {
  const address = value?.trim();
  return address && /^[^\s<>@?&#]+@[^\s<>@?&#]+\.[^\s<>@?&#]+$/.test(address) ? address : 'contact@ilmai.online';
}

export function deletionMailto(address: string): string {
  const body = 'I request deletion of my Ilm AI account and its associated personal data.\n\nAccount email: [enter your account email]\n\nPlease let me know how to verify ownership and complete the deletion, including any effect on my linked Ilm AI Study account, shared wallet or subscription.';
  return `mailto:${deletionContactEmail(address)}?subject=${encodeURIComponent(DELETION_SUBJECT)}&body=${encodeURIComponent(body)}`;
}
