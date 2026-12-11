// Existing destinations only; the homepage adds no new auth, claim or search flows.
export const HOME_ROUTES = {
  national: "/restaurants#big-brands",
  local: "/restaurants",
  howItWorks: "/#how-it-works",
  signIn: "/sign-in",
  freeSignup: "/join?plan=free",
  memberTrial: "/join?plan=premium",
} as const
