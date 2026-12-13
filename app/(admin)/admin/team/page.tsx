import { TeamPage } from "@/components/admin/team/team-page"

export const metadata = {
  title: "Team & Permissions | EatinOut Admin",
  robots: { index: false, follow: false },
}

export default function AdminTeamPage() {
  return <TeamPage />
}
