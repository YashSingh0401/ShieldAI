export function isGuestUser(user) {
  return Boolean(user && (user.isGuest || user.id === 'guest-user'));
}

export function createGuestUser() {
  return {
    id: 'guest-user',
    name: 'Security Guest User',
    email: 'guest@shieldai.internal',
    isGuest: true,
  };
}
