import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { isUserAdminOrSupervisor } from "@/lib/accessControl";

// True when the signed-in user is an admin or holds the Supervisor work profile.
export function useSupervisorAccess() {
  const { data } = useQuery({
    queryKey: ["supervisorAccess"],
    queryFn: async () => {
      const me = await base44.auth.me();
      const profiles = await base44.entities.WorkProfile.list();
      return me?.role === "admin" || isUserAdminOrSupervisor(profiles.filter(p => (p.assigned_user_ids || []).includes(me?.id)));
    },
  });
  return !!data;
}