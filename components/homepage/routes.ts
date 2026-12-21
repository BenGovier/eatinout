// Existing destinations only; the homepage adds no new auth, claim or search flows.
export const HOME_ROUTES = {
  national: "/restaurants?tab=chains",
  local: "/restaurants?tab=members",
  howItWorks: "/#how-it-works",
  signIn: "/sign-in",
  freeSignup: "/join?plan=free",
  memberTrial: "/join?plan=premium",
} as const
